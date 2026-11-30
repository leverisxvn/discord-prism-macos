use serde::Serialize;
use std::collections::HashSet;
use std::sync::Mutex;
use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};

pub struct MemoryMonitorState(pub Mutex<System>);

impl Default for MemoryMonitorState {
    fn default() -> Self {
        Self(Mutex::new(System::new()))
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MemoryStats {
    pub app_ram_mb: f64,
    pub process_count: usize,
    pub system_ram_percent: f64,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrimResult {
    pub before_mb: f64,
    pub after_mb: f64,
    pub freed_mb: f64,
    pub trimmed_processes: usize,
}

fn collect_process_tree(sys: &System, root_pid: Pid) -> Vec<Pid> {
    let mut tree = HashSet::new();
    tree.insert(root_pid);

    loop {
        let mut added = false;
        for (pid, process) in sys.processes() {
            if !tree.contains(pid) {
                if let Some(parent) = process.parent() {
                    if tree.contains(&parent) {
                        tree.insert(*pid);
                        added = true;
                    }
                }
            }
        }
        if !added {
            break;
        }
    }

    tree.into_iter().collect()
}

/// Measure exact Windows 10/11 Task Manager "Memory (Active Private Working Set)"
/// via PROCESS_MEMORY_COUNTERS_EX2::PrivateWorkingSetSize.
#[cfg(target_os = "windows")]
fn process_private_ram_bytes(pid: u32, fallback_bytes: u64) -> u64 {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::ProcessStatus::GetProcessMemoryInfo;
    use windows_sys::Win32::System::Threading::{OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};

    #[repr(C)]
    struct ProcessMemoryCountersEx2 {
        cb: u32,
        page_fault_count: u32,
        peak_working_set_size: usize,
        working_set_size: usize,
        quota_peak_paged_pool_usage: usize,
        quota_paged_pool_usage: usize,
        quota_peak_non_paged_pool_usage: usize,
        quota_non_paged_pool_usage: usize,
        pagefile_usage: usize,
        peak_pagefile_usage: usize,
        private_usage: usize,
        private_working_set_size: usize,
        shared_commit_usage: u64,
    }

    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if handle.is_null() {
            return fallback_bytes;
        }
        let mut pmc: ProcessMemoryCountersEx2 = std::mem::zeroed();
        pmc.cb = std::mem::size_of::<ProcessMemoryCountersEx2>() as u32;
        let ok = GetProcessMemoryInfo(
            handle,
            &mut pmc as *mut ProcessMemoryCountersEx2 as *mut _,
            pmc.cb,
        );
        CloseHandle(handle);

        if ok != 0 && pmc.private_working_set_size > 0 {
            pmc.private_working_set_size as u64
        } else if ok != 0 {
            (pmc.working_set_size as u64).min(pmc.private_usage as u64)
        } else {
            fallback_bytes
        }
    }
}

#[cfg(not(target_os = "windows"))]
fn process_private_ram_bytes(_pid: u32, fallback_bytes: u64) -> u64 {
    fallback_bytes
}

fn refresh_and_measure(sys: &mut System) -> (Vec<Pid>, f64, f64) {
    sys.refresh_memory();
    sys.refresh_processes_specifics(
        ProcessesToUpdate::All,
        true,
        ProcessRefreshKind::nothing()
            .with_memory()
            .with_cmd(UpdateKind::Never),
    );

    let root_pid = Pid::from_u32(std::process::id());
    let pids = collect_process_tree(sys, root_pid);

    let total_bytes: u64 = pids
        .iter()
        .filter_map(|pid| sys.process(*pid).map(|p| (pid.as_u32(), p.memory())))
        .map(|(pid_u32, fallback)| process_private_ram_bytes(pid_u32, fallback))
        .sum();

    let app_ram_mb = (total_bytes as f64) / (1024.0 * 1024.0);
    let total_sys = sys.total_memory().max(1) as f64;
    let used_sys = sys.used_memory() as f64;
    let sys_pct = (used_sys / total_sys) * 100.0;

    (
        pids,
        (app_ram_mb * 10.0).round() / 10.0,
        (sys_pct * 10.0).round() / 10.0,
    )
}

pub fn get_stats(state: &MemoryMonitorState) -> MemoryStats {
    let Ok(mut sys) = state.0.lock() else {
        return MemoryStats {
            app_ram_mb: 0.0,
            process_count: 1,
            system_ram_percent: 0.0,
        };
    };
    let (pids, app_ram_mb, system_ram_percent) = refresh_and_measure(&mut sys);
    MemoryStats {
        app_ram_mb,
        process_count: pids.len(),
        system_ram_percent,
    }
}

pub fn trim_working_sets(state: &MemoryMonitorState) -> TrimResult {
    let Ok(mut sys) = state.0.lock() else {
        return TrimResult {
            before_mb: 0.0,
            after_mb: 0.0,
            freed_mb: 0.0,
            trimmed_processes: 0,
        };
    };

    let (pids, before_mb, _) = refresh_and_measure(&mut sys);
    let mut trimmed = 0usize;

    #[cfg(target_os = "windows")]
    {
        use windows_sys::Win32::Foundation::CloseHandle;
        use windows_sys::Win32::System::ProcessStatus::EmptyWorkingSet;
        use windows_sys::Win32::System::Threading::{
            OpenProcess, PROCESS_QUERY_INFORMATION, PROCESS_SET_QUOTA,
        };

        for pid in &pids {
            unsafe {
                let handle = OpenProcess(
                    PROCESS_SET_QUOTA | PROCESS_QUERY_INFORMATION,
                    0,
                    pid.as_u32(),
                );
                if !handle.is_null() {
                    if EmptyWorkingSet(handle) != 0 {
                        trimmed += 1;
                    }
                    CloseHandle(handle);
                }
            }
        }
    }

    let (_, after_mb, _) = refresh_and_measure(&mut sys);
    let freed_mb = ((before_mb - after_mb).max(0.0) * 10.0).round() / 10.0;

    TrimResult {
        before_mb,
        after_mb,
        freed_mb,
        trimmed_processes: trimmed,
    }
}
