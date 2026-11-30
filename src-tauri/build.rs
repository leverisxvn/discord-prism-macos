fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(
            tauri_build::AppManifest::new().commands(&[
                "get_settings",
                "save_settings",
                "get_memory_stats",
                "optimize_memory",
                "window_action",
            ]),
        ),
    )
    .expect("failed to run tauri-build");
}
