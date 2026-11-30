mod memory;
mod settings;
mod tray;
mod vibrancy;

use memory::{get_stats, trim_working_sets, MemoryMonitorState, MemoryStats, TrimResult};
use settings::{load_settings, save_settings_to_disk, AppSettings, SettingsState};
use std::sync::Mutex;
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindowBuilder, WindowEvent};
use vibrancy::{apply_vibrancy_mode, apply_window_chrome};

const MACOS_THEME_CSS: &str = include_str!("../assets/macos-theme.css");
const PRISM_MOTION_JS: &str = include_str!("../assets/prism/motion-engine.js");
const PRISM_SMOOTH_CARET_JS: &str = include_str!("../assets/prism/smooth-caret.js");
const PRISM_RIM_CANVAS_JS: &str = include_str!("../assets/prism/prism-rim-canvas.js");
const MACOS_INJECT_JS: &str = include_str!("../assets/macos-inject.js");

fn build_init_script(initial_settings: &AppSettings) -> String {
    let css_json = serde_json::to_string(MACOS_THEME_CSS).unwrap_or_else(|_| "\"\"".to_string());
    let settings_json =
        serde_json::to_string(initial_settings).unwrap_or_else(|_| "{}".to_string());

    format!(
        r#"
window.__DISCORD_MACOS_CSS__ = {css_json};
window.__DISCORD_MACOS_INITIAL_SETTINGS__ = {settings_json};
{PRISM_MOTION_JS}
{PRISM_SMOOTH_CARET_JS}
{PRISM_RIM_CANVAS_JS}
{MACOS_INJECT_JS}
"#
    )
}

#[cfg(target_os = "windows")]
fn set_standalone_app_id() {
    use windows_sys::Win32::UI::Shell::SetCurrentProcessExplicitAppUserModelID;
    let app_id: Vec<u16> = "com.lev.discord-macos\0".encode_utf16().collect();
    unsafe {
        let _ = SetCurrentProcessExplicitAppUserModelID(app_id.as_ptr());
    }
}

#[cfg(not(target_os = "windows"))]
fn set_standalone_app_id() {}

#[tauri::command]
fn get_settings(state: State<'_, SettingsState>) -> AppSettings {
    state
        .0
        .lock()
        .map(|s| s.clone())
        .unwrap_or_else(|_| AppSettings::default())
}

#[tauri::command]
fn save_settings(
    app: AppHandle,
    state: State<'_, SettingsState>,
    new_settings: AppSettings,
) -> Result<AppSettings, String> {
    let old_branch = {
        let mut guard = state.0.lock().map_err(|e| e.to_string())?;
        let prev = guard.branch.clone();
        *guard = new_settings.clone();
        prev
    };

    save_settings_to_disk(&app, &new_settings)?;

    if let Some(win) = app.get_webview_window("main") {
        apply_vibrancy_mode(&win, &new_settings.vibrancy);
        if old_branch != new_settings.branch {
            if let Ok(parsed) = url::Url::parse(new_settings.discord_url()) {
                let _ = win.navigate(parsed);
            }
        }
    }

    Ok(new_settings)
}

#[tauri::command]
fn get_memory_stats(state: State<'_, MemoryMonitorState>) -> MemoryStats {
    get_stats(&state)
}

#[tauri::command]
fn optimize_memory(state: State<'_, MemoryMonitorState>) -> TrimResult {
    trim_working_sets(&state)
}

#[tauri::command]
fn window_action(app: AppHandle, action: String) -> Result<(), String> {
    let Some(win) = app.get_webview_window("main") else {
        return Err("Main window not found".to_string());
    };

    match action.as_str() {
        "minimize" => win.minimize().map_err(|e| e.to_string()),
        "toggle_maximize" => {
            if win.is_maximized().unwrap_or(false) {
                win.unmaximize().map_err(|e| e.to_string())
            } else {
                win.maximize().map_err(|e| e.to_string())
            }
        }
        "close" => {
            let minimize_to_tray = app
                .state::<SettingsState>()
                .0
                .lock()
                .map(|s| s.minimize_to_tray)
                .unwrap_or(true);
            let auto_trim = app
                .state::<SettingsState>()
                .0
                .lock()
                .map(|s| s.auto_trim_on_hide)
                .unwrap_or(true);

            if minimize_to_tray {
                win.hide().map_err(|e| e.to_string())?;
                if auto_trim {
                    let mem = app.state::<MemoryMonitorState>();
                    let _ = trim_working_sets(&mem);
                }
                Ok(())
            } else {
                app.exit(0);
                Ok(())
            }
        }
        "quit" => {
            app.exit(0);
            Ok(())
        }
        "drag" => {
            if win.is_maximized().unwrap_or(false) {
                let _ = win.unmaximize();
            }
            win.start_dragging().map_err(|e| e.to_string())
        }
        "reload" => win
            .eval("window.location.reload()")
            .map_err(|e| e.to_string()),
        _ => Ok(()),
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    set_standalone_app_id();
    tauri::Builder::default()
        .manage(MemoryMonitorState::default())
        .invoke_handler(tauri::generate_handler![
            get_settings,
            save_settings,
            get_memory_stats,
            optimize_memory,
            window_action,
        ])
        .setup(|app| {
            let initial_settings = load_settings(app.handle());
            app.manage(SettingsState(Mutex::new(initial_settings.clone())));

            tray::setup_tray(app.handle())?;

            let discord_url = url::Url::parse(initial_settings.discord_url())
                .expect("valid Discord URL");

            let init_script = build_init_script(&initial_settings);
            let page_load_script = init_script.clone();

            let mut builder =
                WebviewWindowBuilder::new(app, "main", WebviewUrl::External(discord_url))
                    .title("Discord macOS")
                    .inner_size(1280.0, 820.0)
                    .min_inner_size(900.0, 600.0)
                    .center()
                    .decorations(false)
                    .transparent(true)
                    .shadow(true)
                    .initialization_script(&init_script)
                    .on_page_load(move |webview, payload| {
                        if matches!(payload.event(), tauri::webview::PageLoadEvent::Finished) {
                            let _ = webview.eval(&page_load_script);
                        }
                    });

            #[cfg(target_os = "windows")]
            {
                // Aggressive low-RAM WebView2 tuning (cuts V8 heap + GPU/media cache dramatically)
                builder = builder.additional_browser_args(
                    "--js-flags=\"--max-old-space-size=160 --optimize-for-size\" \
                     --enable-low-end-device-mode \
                     --renderer-process-limit=1 \
                     --disk-cache-size=20971520 \
                     --media-cache-size=8388608 \
                     --disable-gpu-shader-disk-cache \
                     --disable-gpu-program-cache \
                     --disable-background-networking \
                     --disable-component-update \
                     --disable-sync \
                     --disable-translate \
                     --disable-speech-api \
                     --disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,Translate,MediaRouter",
                );
            }

            let window = builder.build()?;

            apply_window_chrome(&window);
            apply_vibrancy_mode(&window, &initial_settings.vibrancy);

            // Two-stage post-startup trim (4.5s & 11s) to flush Discord's initial JS/WASM parse spike immediately
            let startup_handle = app.handle().clone();
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(4500));
                let mem = startup_handle.state::<MemoryMonitorState>();
                let _ = trim_working_sets(&mem);
                std::thread::sleep(std::time::Duration::from_millis(6500));
                let _ = trim_working_sets(&mem);
            });

            // Handle CloseRequested (minimize-to-tray) and Focused(false) auto RAM trim
            let app_handle = app.handle().clone();
            let focus_gen = std::sync::Arc::new(std::sync::atomic::AtomicU64::new(0));
            window.on_window_event(move |event| match event {
                WindowEvent::CloseRequested { api, .. } => {
                    let (minimize_to_tray, auto_trim) = app_handle
                        .state::<SettingsState>()
                        .0
                        .lock()
                        .map(|s| (s.minimize_to_tray, s.auto_trim_on_hide))
                        .unwrap_or((true, true));

                    if minimize_to_tray {
                        api.prevent_close();
                        if let Some(w) = app_handle.get_webview_window("main") {
                            let _ = w.hide();
                        }
                        if auto_trim {
                            let mem = app_handle.state::<MemoryMonitorState>();
                            let _ = trim_working_sets(&mem);
                        }
                    }
                }
                WindowEvent::Focused(is_focused) => {
                    let gen = focus_gen.fetch_add(1, std::sync::atomic::Ordering::SeqCst) + 1;
                    if !is_focused {
                        let auto_trim = app_handle
                            .state::<SettingsState>()
                            .0
                            .lock()
                            .map(|s| s.auto_trim_on_hide)
                            .unwrap_or(true);
                        if auto_trim {
                            let handle = app_handle.clone();
                            let counter = focus_gen.clone();
                            std::thread::spawn(move || {
                                std::thread::sleep(std::time::Duration::from_secs(4));
                                if counter.load(std::sync::atomic::Ordering::SeqCst) == gen {
                                    let mem = handle.state::<MemoryMonitorState>();
                                    let _ = trim_working_sets(&mem);
                                }
                            });
                        }
                    }
                }
                _ => {}
            });

            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Discord macOS");
}
