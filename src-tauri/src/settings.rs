use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, Manager};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AppSettings {
    pub theme: String,            // "vibrancy" | "dark" | "oled"
    pub vibrancy: String,         // "mica" | "mica_alt" | "acrylic" | "none"
    pub glass_opacity: f32,       // 0.35 .. 0.95
    pub smooth_animations: bool,  // spring transitions (Obsidian Prism motion-engine)
    pub smooth_caret: bool,       // Obsidian Prism FastDOM smooth-caret.js
    pub prism_rim: bool,          // Obsidian Prism 300Hz GPU canvas prism-rim-canvas.js
    pub prism_palette: String,    // "default" | "cobalt" | "iris" | "warm" | "mono"
    pub click_splash: bool,       // tactile liquid ripple splash on clicks
    pub glass_blur: bool,         // optical frosted blur on floating panels/modals
    pub hide_clutter: bool,       // hide Nitro/Shop/Gift upsells
    pub show_stats_pill: bool,    // show live Private RAM in titlebar
    pub minimize_to_tray: bool,   // close button hides to system tray
    pub auto_trim_on_hide: bool,  // flush working set when minimized/unfocused
    pub eco_ram_mode: bool,       // auto gentle RAM trim after 45s idle
    pub branch: String,           // "stable" | "ptb" | "canary"
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            theme: "vibrancy".to_string(),
            vibrancy: "mica".to_string(),
            glass_opacity: 0.82,
            smooth_animations: true,
            smooth_caret: true,
            prism_rim: true,
            prism_palette: "default".to_string(),
            click_splash: true,
            glass_blur: true,
            hide_clutter: true,
            show_stats_pill: true,
            minimize_to_tray: true,
            auto_trim_on_hide: true,
            eco_ram_mode: true,
            branch: "stable".to_string(),
        }
    }
}

impl AppSettings {
    pub fn discord_url(&self) -> &'static str {
        match self.branch.as_str() {
            "ptb" => "https://ptb.discord.com/app",
            "canary" => "https://canary.discord.com/app",
            _ => "https://discord.com/app",
        }
    }
}

pub struct SettingsState(pub Mutex<AppSettings>);

fn settings_path(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .app_config_dir()
        .ok()
        .map(|dir| dir.join("settings.json"))
}

pub fn load_settings(app: &AppHandle) -> AppSettings {
    let Some(path) = settings_path(app) else {
        return AppSettings::default();
    };
    match fs::read_to_string(&path) {
        Ok(raw) => serde_json::from_str(&raw).unwrap_or_default(),
        Err(_) => AppSettings::default(),
    }
}

pub fn save_settings_to_disk(app: &AppHandle, settings: &AppSettings) -> Result<(), String> {
    let path = settings_path(app).ok_or_else(|| "Cannot resolve config directory".to_string())?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let json = serde_json::to_string_pretty(settings).map_err(|e| e.to_string())?;
    fs::write(&path, json).map_err(|e| e.to_string())
}
