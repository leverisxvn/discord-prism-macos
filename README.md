# Discord Prism macOS (Tauri 2 + Rust)

A lightweight, macOS-inspired Discord desktop client built with **Tauri 2**, **Rust**, and **WebView2** (~4.7 MB release binary).

Designed with Apple-style glass surfaces, fluid spring motion, ported **Obsidian Prism** optical engines, a GPU-composited **Wise Splash Screen**, and aggressive Windows RAM optimizations.

---

## Features

- **Native macOS Window Aesthetics on Windows 11**
  - Frameless window with Windows 11 DWM rounded corners (`DWMWCP_ROUND`) and native dark chrome.
  - Custom `34px` macOS titlebar with interactive **Traffic Lights** (Close/Tray, Minimize, Zoom/Maximize), native drag region, live RAM indicator, quick memory trim button, and reload button.
  - Live-switchable backdrop materials: **Mica**, **Mica Alt**, **Acrylic**, or **Off**.
  - Three visual themes: **Glass (Vibrancy)**, **macOS Dark**, and **OLED Pure Black** with adjustable glass opacity.

- **Ported Obsidian Prism Optical & Motion Suite**
  - **FastDOM Smooth Caret** (`smooth-caret.js`): Zero-reflow gliding typing caret adapted for Discord's SlateJS composer.
  - **300Hz GPU Canvas Prism Rim** (`prism-rim-canvas.js`): Reactive chromatic light rim + ghost cursor reflection around the composer, modals, embeds, and settings cards, automatically releasing canvas memory (`0x0`) after 1.8s idle.
  - **5 Live Prism Palettes**: `Prism`, `Cobalt`, `Iris`, `Warm`, and `Mono` — synced live across the rim canvas, caret, typing aura, click splash, and controls.
  - **Spring Physics Engine** (`motion-engine.js`): Analytical damped harmonic oscillator springs for drawer cards and interactive icon presses.
  - **Tactile Click Splash** & **Optical Frosted Blur** on transient floating popouts and menus.

- **GPU-Composited Wise Splash Screen**
  - 1:1 timing port (`1265ms`) of the expanding track + rising arrow launch animation running purely on the GPU compositor thread (`Web Animations API` on `transform`/`opacity`), with a replay button in Quick Settings.

- **Memory & Performance Optimizations**
  - Tiny Rust shell (~4.7 MB `.exe` with LTO + strip) using the OS WebView2 runtime.
  - Tuned WebView2 memory flags (`--max-old-space-size=160 --optimize-for-size`, `--enable-low-end-device-mode`, capped disk/media caches).
  - Exact Windows 11 `PrivateWorkingSetSize` telemetry (`PROCESS_MEMORY_COUNTERS_EX2`) matching Task Manager.
  - **Eco RAM Mode**: Auto-trims working sets (`EmptyWorkingSet`) after startup splash, when unfocused/minimized to System Tray, and after 45s of inactivity.
  - Persistent settings saved to `%APPDATA%\com.lev.discord-macos\settings.json` (plus `localStorage` fallback).

- **Quick Settings Drawer (`Alt + S`)**
  - Control Center–style slide-over drawer to toggle every visual effect, switch themes/vibrancy/palettes, switch Discord branch (`Stable` / `PTB` / `Canary`), replay the splash screen, and trim RAM on demand.

---

## Quick Start

### Run the Prebuilt Executable
Launch `Discord-macOS.exe` directly.

### Build from Source
Requirements: **Rust** (stable), **Cargo**, and **WebView2 Runtime** (pre-installed on Windows 11).

```powershell
cd src-tauri
cargo build --release
```

The optimized binary will be generated at `src-tauri\target\release\discord-macos-tauri.exe`.

### Build Installer (`.msi` / `.exe`)
```powershell
pnpm install
pnpm build
```

---

## Known Limitations
Because this client hosts Discord Web (`discord.com/app`) inside WebView2 rather than bundling Discord's proprietary Electron `discord_voice.node` binary, desktop-only features such as system-wide Push-to-Talk and native per-app hardware screen-share audio follow browser WebRTC capabilities.

---

## Credits & Acknowledgments
- Optical & motion engines ported from [RMvdesi/obsidian-prism](https://github.com/RMvdesi/obsidian-prism) (`smooth-caret.js`, `prism-rim-canvas.js`, `motion-engine.js`).
- Startup splash choreography inspired by [ksokolovskyi/wise_splash_screen](https://github.com/ksokolovskyi/wise_splash_screen).
- Built with [Tauri 2](https://v2.tauri.app/).
