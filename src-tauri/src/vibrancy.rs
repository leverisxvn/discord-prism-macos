use tauri::WebviewWindow;

#[cfg(target_os = "windows")]
pub fn apply_window_chrome(window: &WebviewWindow) {
    use windows_sys::Win32::Graphics::Dwm::{
        DwmSetWindowAttribute, DWMWA_USE_IMMERSIVE_DARK_MODE, DWMWA_WINDOW_CORNER_PREFERENCE,
        DWMWCP_ROUND,
    };

    if let Ok(hwnd) = window.hwnd() {
        let hwnd_ptr = hwnd.0 as *mut core::ffi::c_void;
        unsafe {
            // Enable dark mode titlebar/chrome hints
            let dark: i32 = 1;
            let _ = DwmSetWindowAttribute(
                hwnd_ptr,
                DWMWA_USE_IMMERSIVE_DARK_MODE as u32,
                &dark as *const i32 as *const core::ffi::c_void,
                std::mem::size_of::<i32>() as u32,
            );

            // Native Windows 11 smooth rounded corners (macOS-like)
            let corner_pref: u32 = DWMWCP_ROUND as u32;
            let _ = DwmSetWindowAttribute(
                hwnd_ptr,
                DWMWA_WINDOW_CORNER_PREFERENCE as u32,
                &corner_pref as *const u32 as *const core::ffi::c_void,
                std::mem::size_of::<u32>() as u32,
            );
        }
    }
}

#[cfg(not(target_os = "windows"))]
pub fn apply_window_chrome(_window: &WebviewWindow) {}

pub fn apply_vibrancy_mode(window: &WebviewWindow, mode: &str) {
    #[cfg(target_os = "windows")]
    {
        use window_vibrancy::{
            apply_acrylic, apply_mica, apply_tabbed, clear_acrylic, clear_mica, clear_tabbed,
        };

        // Reset any previous backdrop cleanly
        let _ = clear_acrylic(window);
        let _ = clear_mica(window);
        let _ = clear_tabbed(window);

        match mode {
            "acrylic" => {
                // Translucent macOS-like dark frosted glass tint
                if apply_acrylic(window, Some((18, 19, 24, 155))).is_err() {
                    let _ = apply_mica(window, Some(true));
                }
            }
            "mica" => {
                let _ = apply_mica(window, Some(true));
            }
            "mica_alt" => {
                if apply_tabbed(window, Some(true)).is_err() {
                    let _ = apply_mica(window, Some(true));
                }
            }
            _ => {
                // "none" — solid dark/OLED background handled by CSS
            }
        }
    }

    #[cfg(target_os = "macos")]
    {
        use window_vibrancy::{apply_vibrancy, NSVisualEffectMaterial};
        if mode != "none" {
            let _ = apply_vibrancy(window, NSVisualEffectMaterial::HudWindow, None, Some(12.0));
        }
    }
}
