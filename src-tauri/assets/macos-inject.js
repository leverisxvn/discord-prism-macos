(function () {
  if (window.self !== window.top) return;
  if (window.__DISCORD_MACOS_BOOTED__) return;

  const SVG_NS = "http://www.w3.org/2000/svg";

  const STORAGE_KEY = "dm_prism_settings_v1";

  const DEFAULT_SETTINGS = {
    theme: "vibrancy",
    vibrancy: "mica",
    glassOpacity: 0.82,
    smoothAnimations: true,
    smoothCaret: true,
    prismRim: true,
    prismPalette: "default",
    clickSplash: true,
    glassBlur: true,
    hideClutter: true,
    showStatsPill: true,
    minimizeToTray: true,
    autoTrimOnHide: true,
    ecoRamMode: true,
    branch: "stable",
  };

  function readLocalBackup() {
    try {
      const raw = window.localStorage?.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  let settings = Object.assign(
    {},
    DEFAULT_SETTINGS,
    readLocalBackup() || {},
    window.__DISCORD_MACOS_INITIAL_SETTINGS__ || {}
  );
  let drawerOpen = false;
  let currentRamMb = 0;
  let currentProcs = 1;
  let currentFps = 60;
  let fpsRafId = null;

  let smoothCaretCtrl = null;
  let prismRimCtrl = null;

  // 100% Trusted-Types safe DOM builders (zero innerHTML)
  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (k === "className") node.className = v;
        else if (k === "text") node.textContent = v;
        else if (k === "style" && typeof v === "object") {
          Object.assign(node.style, v);
        } else if (k.startsWith("on") && typeof v === "function") {
          node.addEventListener(k.slice(2).toLowerCase(), v);
        } else if (v !== undefined && v !== null) {
          node.setAttribute(k, String(v));
        }
      }
    }
    if (children) {
      for (const c of Array.isArray(children) ? children : [children]) {
        if (!c) continue;
        node.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
      }
    }
    return node;
  }

  function svgEl(tag, attrs, children) {
    const node = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        node.setAttribute(k, String(v));
      }
    }
    if (children) {
      for (const c of Array.isArray(children) ? children : [children]) {
        if (c) node.appendChild(c);
      }
    }
    return node;
  }

  function setAttrIfChanged(node, attr, val) {
    if (node && node.getAttribute(attr) !== val) {
      node.setAttribute(attr, val);
    }
  }

  function invokeTauri(cmd, args) {
    try {
      const core = window.__TAURI__?.core || window.__TAURI_INTERNALS__;
      if (core && typeof core.invoke === "function") {
        return core.invoke(cmd, args || {});
      }
    } catch (_) {}
    return Promise.resolve(null);
  }

  function applySettingsToDom(s) {
    const root = document.documentElement;
    if (!root) return;
    root.setAttribute("data-dm-theme", s.theme || "vibrancy");
    root.setAttribute("data-dm-anim", s.smoothAnimations ? "1" : "0");
    root.setAttribute("data-dm-blur", s.glassBlur ? "1" : "0");
    root.setAttribute("data-dm-clutter", s.hideClutter ? "1" : "0");
    root.style.setProperty("--dm-opacity", String(s.glassOpacity ?? 0.82));

    // Sync Obsidian Prism engine attributes on <html>
    root.setAttribute("data-dm-prism", s.prismPalette || "default");
    root.setAttribute("data-ag-cs-motion", s.smoothAnimations ? "ultra" : "off");
    root.setAttribute("data-ag-cs-ambient", s.prismRim ? "1" : "0");
    root.setAttribute(
      "data-ag-cs-accent",
      s.prismPalette === "default" ? "follow" : s.prismPalette || "follow"
    );
    root.setAttribute(
      "data-ag-cs-palette",
      s.prismPalette === "warm" ? "warm" : "obsidian"
    );

    if (smoothCaretCtrl) {
      if (s.smoothCaret) smoothCaretCtrl.queue(false, false, true, false);
      else smoothCaretCtrl.teardown();
    }
    if (prismRimCtrl) {
      prismRimCtrl.markDirty(false);
      prismRimCtrl.rescanNow();
    }

    const pill = document.getElementById("dm-stats-pill");
    if (pill) {
      pill.classList.toggle("dm-hidden", !s.showStatsPill);
    }
  }

  function injectStyles() {
    if (document.getElementById("dm-macos-style")) return;
    const target = document.head || document.documentElement;
    if (!target) return;
    const style = document.createElement("style");
    style.id = "dm-macos-style";
    style.textContent = window.__DISCORD_MACOS_CSS__ || "";
    target.appendChild(style);
  }

  injectStyles();
  applySettingsToDom(settings);

  let saveBadgeTimer = 0;
  function saveAndApply(patch) {
    settings = Object.assign({}, settings, patch);
    applySettingsToDom(settings);
    syncDrawerUI();
    try {
      window.localStorage?.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch (_) {}
    invokeTauri("save_settings", { newSettings: settings }).then((saved) => {
      const sub = document.getElementById("dm-drawer-sub");
      if (saved && sub) {
        sub.textContent = "Đã lưu cài đặt tự động ✓";
        clearTimeout(saveBadgeTimer);
        saveBadgeTimer = setTimeout(() => {
          sub.textContent = "Obsidian Prism Engine · Tauri 2 + Rust";
        }, 1800);
      }
    });
  }

  // ========================================================================
  // 1. PORTED OBSIDIAN PRISM — REAL FASTDOM SMOOTH CARET ENGINE
  // ========================================================================
  let typingGlowTimer = 0;

  function triggerTypingGlow() {
    document.documentElement.setAttribute("data-dm-typing", "1");
    clearTimeout(typingGlowTimer);
    typingGlowTimer = setTimeout(() => {
      document.documentElement.removeAttribute("data-dm-typing");
    }, 340);
  }

  function initPrismSmoothCaret() {
    const api = window.__agPrismSmoothCaret;
    if (!api || smoothCaretCtrl) return;

    smoothCaretCtrl = api.createSmoothCaretController({
      isDestroyed: () => false,
      isEnabled: () => Boolean(settings.smoothCaret),
      setAttrIfChanged,
      runGuardedMut: (fn) => fn(),
    });

    document.addEventListener("selectionchange", () => {
      smoothCaretCtrl.invalidateSelection();
      smoothCaretCtrl.queue(false, false, false, false);
    });
    document.addEventListener(
      "input",
      () => {
        triggerTypingGlow();
        smoothCaretCtrl.invalidateSelection();
        smoothCaretCtrl.queue(true, false, false, false);
      },
      true
    );
    document.addEventListener(
      "keydown",
      (e) => {
        if (
          e.key.length === 1 ||
          e.key === "Backspace" ||
          e.key === "Delete" ||
          e.key === "Enter"
        ) {
          triggerTypingGlow();
          smoothCaretCtrl.queue(true, false, false, false);
        } else if (
          e.key.startsWith("Arrow") ||
          e.key === "Home" ||
          e.key === "End"
        ) {
          smoothCaretCtrl.queue(false, false, false, false);
        }
      },
      true
    );
    document.addEventListener(
      "pointerup",
      () => smoothCaretCtrl.queue(false, false, false, false),
      true
    );
    document.addEventListener(
      "focusin",
      () => smoothCaretCtrl.queue(false, false, true, false),
      true
    );
    document.addEventListener(
      "focusout",
      () => smoothCaretCtrl.queue(false, false, false, false),
      true
    );
    document.addEventListener(
      "scroll",
      () => smoothCaretCtrl.queue(false, false, false, true),
      true
    );
    window.addEventListener("resize", () => {
      smoothCaretCtrl.bumpMetricsEpoch();
      smoothCaretCtrl.queue(false, false, true, false);
    });
  }

  // ========================================================================
  // 2. PORTED OBSIDIAN PRISM — REAL 300Hz GPU CANVAS PRISM RIM + REFLECTION
  // ========================================================================
  const PRISM_BOX_SEL = [
    '[class*="scrollableContainer_"]',
    '.dm-card',
    '[class*="modal_"][class*="root_"]',
    '[class*="userPopoutOuter_"]',
    '[class*="embedFull_"]',
  ].join(", ");

  function tagPrismBoxes() {
    if (!settings.prismRim) return false;
    let added = false;
    document.querySelectorAll(PRISM_BOX_SEL).forEach((node) => {
      if (node.getAttribute("data-ag-cs-prism-box") !== "1") {
        node.setAttribute("data-ag-cs-prism-box", "1");
        node.setAttribute("data-ag-cs-prism-reflect", "1");
        added = true;
      }
    });
    return added;
  }

  function initPrismRimCanvas() {
    const api = window.__agPrismRimCanvas;
    if (!api || prismRimCtrl) return;

    prismRimCtrl = api.createPrismRimCanvasController({
      isDestroyed: () => false,
      isDarkTheme: () => true,
      motionReduced: () => !settings.prismRim,
      getMinFrameGapMs: () => 14, // silky ~70Hz cap, zero wasted GPU frames
      getAmbientIntensity: () => (settings.prismRim ? 1 : 0),
      getAccentTone: () =>
        settings.prismPalette === "default" ? "follow" : settings.prismPalette,
      canMountRealCanvas: (el) => Boolean(el && el.isConnected),
      setAttrIfChanged,
      runGuardedMut: (fn) => fn(),
      getActiveCrystalTrack: () => null,
      setCrystalPointerClient: null,
      onPointerActivity: null,
      onComposerRimUpdate: null,
    });

    tagPrismBoxes();
    prismRimCtrl.rescanNow();

    // Re-tag newly mounted Discord composers/modals/embeds lazily
    let scanDebounce = 0;
    const mo = new MutationObserver(() => {
      if (document.hidden || !settings.prismRim || scanDebounce) return;
      scanDebounce = setTimeout(() => {
        scanDebounce = 0;
        if (!document.hidden && tagPrismBoxes()) {
          prismRimCtrl.mountNewBoxes();
        }
      }, 320);
    });
    if (document.body) {
      mo.observe(document.body, { childList: true, subtree: true });
    }

    window.addEventListener("blur", () => {
      document.documentElement.setAttribute("data-ag-cs-win-blur", "1");
      prismRimCtrl.pauseForOverlay();
    });
    window.addEventListener("focus", () => {
      document.documentElement.removeAttribute("data-ag-cs-win-blur");
      prismRimCtrl.rescanNow();
    });
  }

  // ========================================================================
  // 3. TACTILE CLICK SPLASH + OBSIDIAN PRISM REAL SPRING PHYSICS ON CLICK
  // ========================================================================
  const INTERACTIVE_SEL =
    'button, a, [role="button"], [role="menuitem"], [role="tab"], [role="listitem"], [class*="link_"], [class*="channel_"], [class*="listItem_"]';

  document.addEventListener(
    "pointerdown",
    (e) => {
      if (e.button !== 0 || !e.target || typeof e.target.closest !== "function") return;
      const target = e.target.closest(INTERACTIVE_SEL);
      if (!target) return;

      // Real Obsidian Prism spring micro-bounce on icon/button clicks
      if (settings.smoothAnimations && window.__agMotionEngine) {
        const icon = target.querySelector("svg");
        if (icon) {
          window.__agMotionEngine.spring(
            icon,
            [
              { transform: "scale(0.86)" },
              { transform: "scale(1.06)" },
              { transform: "scale(1)" },
            ],
            { preset: "bouncy", slot: "icon-press" }
          );
        }
      }

      if (!settings.clickSplash) return;
      const host = document.body || document.documentElement;
      if (!host) return;
      const wave = el("div", {
        className: "dm-splash-wave",
        style: {
          left: `${e.clientX}px`,
          top: `${e.clientY}px`,
        },
      });
      host.appendChild(wave);
      const cleanup = () => wave.remove();
      wave.addEventListener("animationend", cleanup, { once: true });
      setTimeout(cleanup, 520);
    },
    { passive: true, capture: true }
  );

  // ========================================================================
  // 4. WISE SPLASH SCREEN — 100% GPU COMPOSITOR THREAD (Locked 60-240 FPS)
  //    Zero JS rAF loop, zero canvas rasterization, immune to React hydration
  // ========================================================================
  function playWiseSplash(immediatePlay) {
    const existing = document.getElementById("dm-splash");
    if (existing) existing.remove();
    const host = document.body || document.documentElement;
    if (!host) return;

    const DURATION = 1265;
    const INIT_TRACK_W = 112;

    // 1. Centered 90x90 Discord squircle emblem
    const emblemSvg = svgEl("svg", { class: "dm-wise-emblem", viewBox: "0 0 90 90" }, [
      svgEl("rect", { x: "0", y: "0", width: "90", height: "90", rx: "25", fill: "#111322" }),
      svgEl("rect", { x: "20", y: "28", width: "50", height: "34", rx: "14", fill: "#ffffff" }),
      svgEl("circle", { cx: "35", cy: "45", r: "5", fill: "#5865f2" }),
      svgEl("circle", { cx: "55", cy: "45", r: "5", fill: "#5865f2" }),
    ]);

    // 2. Back dark track & Front expanding reveal track
    const backTrack = el("div", { className: "dm-wise-back-track" });
    const frontTrack = el("div", { className: "dm-wise-front-track" });

    // 3. Rising circular head + exact Wise upward arrow SVG
    const headSvg = svgEl("svg", { class: "dm-wise-head", viewBox: "0 0 132 132" }, [
      svgEl("circle", { cx: "66", cy: "66", r: "66", fill: "#5865f2" }),
      svgEl("path", {
        d: "M94.47 61.36 L66 33.39 L37.53 61.36 M66 98.61 L66 36.24",
        fill: "none",
        stroke: "#0e1024",
        "stroke-width": "6",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      }),
    ]);

    const wrap = el("div", { id: "dm-splash" }, [emblemSvg, backTrack, frontTrack, headSvg]);
    host.appendChild(wrap);

    // Pre-position offscreen at frame 0
    const H = wrap.clientHeight || window.innerHeight - 34;
    const W = wrap.clientWidth || window.innerWidth;
    const startY = H + INIT_TRACK_W / 2;
    const endY = -INIT_TRACK_W;
    const backEndY = startY + (endY - startY) * 0.31;
    const targetScaleX = Math.max(2, (W / INIT_TRACK_W) * 1.45);

    backTrack.style.transform = `translate3d(0, ${startY}px, 0)`;
    frontTrack.style.transform = `translate3d(0, ${startY}px, 0) scaleX(1)`;
    headSvg.style.transform = `translate3d(0, ${startY}px, 0) scale(0.7727)`;

    // Build exact easeInCirc linear() easing curve for GPU compositor
    const circSamples = [];
    for (let i = 0; i <= 24; i++) {
      const t = i / 24;
      circSamples.push((1 - Math.sqrt(Math.max(0, 1 - t * t))).toFixed(4));
    }
    const easeInCircCss = `linear(${circSamples.join(", ")})`;

    let started = false;
    function startReveal() {
      if (started || !wrap.isConnected) return;
      started = true;

      // All 4 animations run 100% on Chromium's GPU Compositor Thread!
      // A. Back track: 0 -> 435ms, Cubic(0, 0, 0.63, 0.83)
      backTrack.animate(
        [
          { transform: `translate3d(0, ${startY}px, 0)` },
          { transform: `translate3d(0, ${backEndY}px, 0)` },
        ],
        {
          duration: 435,
          easing: "cubic-bezier(0, 0, 0.63, 0.83)",
          fill: "forwards",
        }
      );

      // B. Front track vertical rise: 0 -> 875ms (ease-in)
      //    + horizontal expansion: 450 -> 990ms (easeInCirc)
      frontTrack.animate(
        [
          { offset: 0, transform: `translate3d(0, ${startY}px, 0) scaleX(1)`, easing: "cubic-bezier(0.42, 0, 1, 1)" },
          { offset: 450 / 990, transform: `translate3d(0, ${startY + (endY - startY) * 0.34}px, 0) scaleX(1)`, easing: easeInCircCss },
          { offset: 875 / 990, transform: `translate3d(0, ${endY}px, 0) scaleX(${(targetScaleX * 0.72).toFixed(3)})`, easing: "ease-out" },
          { offset: 1, transform: `translate3d(0, ${endY}px, 0) scaleX(${targetScaleX.toFixed(3)})` },
        ],
        {
          duration: 990,
          fill: "forwards",
        }
      );

      // C. Rising circular head + arrow: 0 -> 875ms (ease-in), diameter 102 -> 132px (475 -> 875ms)
      headSvg.animate(
        [
          { offset: 0, transform: `translate3d(0, ${startY}px, 0) scale(0.7727)`, easing: "cubic-bezier(0.42, 0, 1, 1)" },
          { offset: 475 / 875, transform: `translate3d(0, ${startY + (endY - startY) * 0.37}px, 0) scale(0.7727)`, easing: "cubic-bezier(0.42, 0, 1, 1)" },
          { offset: 1, transform: `translate3d(0, ${endY}px, 0) scale(1)` },
        ],
        {
          duration: 875,
          fill: "forwards",
        }
      );

      // D. Seamless master fade-out: 1050 -> 1265ms (ease-out)
      const fadeAnim = wrap.animate(
        [{ opacity: 1 }, { opacity: 0 }],
        {
          delay: 1050,
          duration: DURATION - 1050,
          easing: "ease-out",
          fill: "forwards",
        }
      );

      const finish = () => {
        wrap.remove();
        tagPrismBoxes();
        prismRimCtrl?.rescanNow();
        if (!immediatePlay && settings.ecoRamMode) {
          invokeTauri("optimize_memory").then((res) => {
            if (res && typeof res.afterMb === "number") {
              currentRamMb = res.afterMb;
              updateStatsDom();
            }
          });
        }
      };
      fadeAnim.onfinish = finish;
      setTimeout(finish, DURATION + 80);
    }

    if (immediatePlay) {
      requestAnimationFrame(() => requestAnimationFrame(startReveal));
      return;
    }

    // Wait briefly until Discord finishes its heaviest initial React hydration burst
    const triggerWhenCalm = () => {
      if (typeof window.requestIdleCallback === "function") {
        window.requestIdleCallback(() => startReveal(), { timeout: 420 });
      } else {
        setTimeout(startReveal, 260);
      }
    };

    const checkReady = setInterval(() => {
      const appMount = document.getElementById("app-mount");
      if (appMount && appMount.querySelector('[class*="sidebar_"], [class*="authBox_"], nav')) {
        clearInterval(checkReady);
        triggerWhenCalm();
      }
    }, 100);

    setTimeout(() => {
      clearInterval(checkReady);
      startReveal();
    }, 2200);
  }

  // ========================================================================
  // 5. ON-DEMAND FPS MONITOR (Runs ONLY while Quick Settings is open)
  // ========================================================================
  function startFpsMonitor() {
    if (fpsRafId !== null) return;
    let frames = 0;
    let last = performance.now();
    const tick = (now) => {
      if (!drawerOpen || document.hidden) {
        fpsRafId = null;
        return;
      }
      frames++;
      if (now - last >= 1000) {
        currentFps = Math.round((frames * 1000) / (now - last));
        frames = 0;
        last = now;
        updateStatsDom();
      }
      fpsRafId = requestAnimationFrame(tick);
    };
    fpsRafId = requestAnimationFrame(tick);
  }

  function stopFpsMonitor() {
    if (fpsRafId !== null) {
      cancelAnimationFrame(fpsRafId);
      fpsRafId = null;
    }
  }

  function toggleDrawer(forceState) {
    drawerOpen = typeof forceState === "boolean" ? forceState : !drawerOpen;
    const drawer = document.getElementById("dm-drawer");
    const backdrop = document.getElementById("dm-drawer-backdrop");
    const btn = document.getElementById("dm-btn-settings");
    if (drawer) {
      drawer.classList.toggle("dm-open", drawerOpen);
      if (drawerOpen && settings.smoothAnimations && window.__agMotionEngine) {
        window.__agMotionEngine.stagger(
          drawer.querySelectorAll(".dm-card"),
          [
            { opacity: 0, transform: "translateY(10px) scale(0.98)" },
            { opacity: 1, transform: "translateY(0) scale(1)" },
          ],
          { preset: "snappy", delayStep: 32, maxDelay: 160 }
        );
      }
    }
    if (backdrop) backdrop.classList.toggle("dm-open", drawerOpen);
    if (btn) btn.classList.toggle("dm-active", drawerOpen);
    if (drawerOpen) {
      pollMemoryStats();
      startFpsMonitor();
      tagPrismBoxes();
      prismRimCtrl?.rescanNow();
    } else {
      stopFpsMonitor();
    }
  }

  // ========================================================================
  // 6. macOS TITLEBAR & QUICK SETTINGS DRAWER
  // ========================================================================
  function mountTitlebar() {
    if (document.getElementById("dm-titlebar")) return;
    const host = document.body || document.documentElement;
    if (!host) return;

    const btnClose = el(
      "button",
      {
        className: "dm-tl-btn dm-tl-close",
        id: "dm-tl-close",
        title: "Đóng / Ẩn xuống khay",
        onClick: () => invokeTauri("window_action", { action: "close" }),
      },
      svgEl("svg", { viewBox: "0 0 10 10" }, [
        svgEl("path", {
          d: "M2.3 2.3L7.7 7.7M7.7 2.3L2.3 7.7",
          stroke: "#4d0000",
          "stroke-width": "1.6",
          "stroke-linecap": "round",
        }),
      ])
    );

    const btnMin = el(
      "button",
      {
        className: "dm-tl-btn dm-tl-min",
        id: "dm-tl-min",
        title: "Thu nhỏ (-)",
        onClick: () => invokeTauri("window_action", { action: "minimize" }),
      },
      svgEl("svg", { viewBox: "0 0 10 10" }, [
        svgEl("path", {
          d: "M2 5H8",
          stroke: "#5c3c00",
          "stroke-width": "1.6",
          "stroke-linecap": "round",
        }),
      ])
    );

    const btnMax = el(
      "button",
      {
        className: "dm-tl-btn dm-tl-max",
        id: "dm-tl-max",
        title: "Phóng to / Zoom",
        onClick: () => invokeTauri("window_action", { action: "toggle_maximize" }),
      },
      svgEl("svg", { viewBox: "0 0 10 10" }, [
        svgEl("path", {
          d: "M2.5 5H7.5M5 2.5V7.5",
          stroke: "#004d0c",
          "stroke-width": "1.6",
          "stroke-linecap": "round",
        }),
      ])
    );

    const left = el(
      "div",
      { id: "dm-titlebar-left" },
      el("div", { className: "dm-traffic-lights" }, [btnClose, btnMin, btnMax])
    );

    const pillText = el("span", { id: "dm-pill-text", text: "-- MB" });
    const statsPill = el(
      "div",
      {
        id: "dm-stats-pill",
        title: "Nhấn để mở Quick Settings & Tối ưu RAM",
        onClick: () => toggleDrawer(true),
      },
      [el("span", { className: "dm-dot" }), pillText]
    );

    const center = el("div", { id: "dm-titlebar-center" }, [
      el("span", { className: "dm-app-title", text: "Discord" }),
      statsPill,
    ]);

    const btnTrimQuick = el(
      "button",
      {
        className: "dm-tb-icon-btn",
        id: "dm-btn-trim-quick",
        title: "Giải phóng RAM ngay",
        onClick: async () => {
          const res = await invokeTauri("optimize_memory");
          if (res && typeof res.afterMb === "number") {
            currentRamMb = res.afterMb;
            updateStatsDom();
          }
        },
      },
      svgEl(
        "svg",
        {
          width: "14",
          height: "14",
          viewBox: "0 0 24 24",
          fill: "none",
          stroke: "currentColor",
          "stroke-width": "2",
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
        },
        [svgEl("polygon", { points: "13 2 3 14 12 14 11 22 21 10 12 10 13 2" })]
      )
    );

    const btnReload = el(
      "button",
      {
        className: "dm-tb-icon-btn",
        id: "dm-btn-reload",
        title: "Tải lại Discord",
        onClick: () => invokeTauri("window_action", { action: "reload" }),
      },
      svgEl(
        "svg",
        {
          width: "14",
          height: "14",
          viewBox: "0 0 24 24",
          fill: "none",
          stroke: "currentColor",
          "stroke-width": "2",
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
        },
        [
          svgEl("path", { d: "M21 12a9 9 0 1 1-2.64-6.36L21 8" }),
          svgEl("path", { d: "M21 3v5h-5" }),
        ]
      )
    );

    const btnSettings = el(
      "button",
      {
        className: "dm-tb-icon-btn",
        id: "dm-btn-settings",
        title: "Quick Settings (Alt+S)",
        onClick: () => toggleDrawer(),
      },
      svgEl(
        "svg",
        {
          width: "15",
          height: "15",
          viewBox: "0 0 24 24",
          fill: "none",
          stroke: "currentColor",
          "stroke-width": "2",
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
        },
        [
          svgEl("line", { x1: "4", y1: "7", x2: "20", y2: "7" }),
          svgEl("circle", { cx: "9", cy: "7", r: "2.2", fill: "currentColor" }),
          svgEl("line", { x1: "4", y1: "17", x2: "20", y2: "17" }),
          svgEl("circle", { cx: "15", cy: "17", r: "2.2", fill: "currentColor" }),
        ]
      )
    );

    const right = el("div", { id: "dm-titlebar-right" }, [
      btnTrimQuick,
      btnReload,
      btnSettings,
    ]);

    const bar = el("div", { id: "dm-titlebar", "data-tauri-drag-region": "" }, [left, center, right]);

    bar.addEventListener("mousedown", (e) => {
      if (e.button !== 0) return;
      if (e.target.closest("button") || e.target.closest("#dm-stats-pill")) return;
      if (e.detail === 2) {
        invokeTauri("window_action", { action: "toggle_maximize" });
      } else {
        invokeTauri("window_action", { action: "drag" });
      }
    });

    host.appendChild(bar);
    applySettingsToDom(settings);
  }

  function makeSegmented(groupKey, items) {
    return el(
      "div",
      { className: "dm-segmented", "data-group": groupKey },
      items.map(([val, label]) =>
        el("button", {
          className: "dm-seg-btn",
          "data-val": val,
          text: label,
          onClick: () => saveAndApply({ [groupKey]: val }),
        })
      )
    );
  }

  function makeToggle(id, key, title, desc) {
    const input = el("input", {
      type: "checkbox",
      id,
      onChange: (e) => saveAndApply({ [key]: Boolean(e.target.checked) }),
    });
    return el("div", { className: "dm-toggle-row" }, [
      el("div", null, [
        el("div", { className: "dm-toggle-text", text: title }),
        el("div", { className: "dm-toggle-desc", text: desc }),
      ]),
      el("label", { className: "dm-switch" }, [
        input,
        el("span", { className: "dm-switch-track" }),
      ]),
    ]);
  }

  function mountDrawer() {
    if (document.getElementById("dm-drawer")) return;
    const host = document.body || document.documentElement;
    if (!host) return;

    const backdrop = el("div", {
      id: "dm-drawer-backdrop",
      onClick: () => toggleDrawer(false),
    });

    const headerClose = el(
      "button",
      {
        className: "dm-tb-icon-btn",
        id: "dm-drawer-close",
        title: "Đóng",
        onClick: () => toggleDrawer(false),
      },
      svgEl(
        "svg",
        {
          width: "14",
          height: "14",
          viewBox: "0 0 24 24",
          fill: "none",
          stroke: "currentColor",
          "stroke-width": "2.2",
          "stroke-linecap": "round",
        },
        [
          svgEl("line", { x1: "18", y1: "6", x2: "6", y2: "18" }),
          svgEl("line", { x1: "6", y1: "6", x2: "18", y2: "18" }),
        ]
      )
    );

    const header = el("div", { className: "dm-drawer-header" }, [
      el("div", null, [
        el("div", { className: "dm-drawer-title", text: "Discord macOS · Prism" }),
        el("div", {
          className: "dm-drawer-sub",
          id: "dm-drawer-sub",
          text: "Obsidian Prism Engine · Tauri 2 + Rust",
        }),
      ]),
      headerClose,
    ]);

    const trimStatus = el("div", { className: "dm-trim-status", id: "dm-trim-status" });
    const trimBtn = el(
      "button",
      {
        className: "dm-btn-primary",
        id: "dm-btn-trim",
        onClick: async () => {
          trimStatus.textContent = "Đang giải phóng bộ nhớ...";
          const res = await invokeTauri("optimize_memory");
          if (res) {
            currentRamMb = res.afterMb ?? currentRamMb;
            updateStatsDom();
            trimStatus.textContent =
              res.freedMb > 0
                ? `Đã giải phóng ${res.freedMb.toFixed(1)} MB (còn ${res.afterMb.toFixed(0)} MB)`
                : `RAM đã tối ưu (${res.afterMb.toFixed(0)} MB)`;
            setTimeout(() => {
              trimStatus.textContent = "";
            }, 4000);
          }
        },
      },
      [
        svgEl(
          "svg",
          {
            width: "14",
            height: "14",
            viewBox: "0 0 24 24",
            fill: "none",
            stroke: "currentColor",
            "stroke-width": "2.2",
            "stroke-linecap": "round",
            "stroke-linejoin": "round",
          },
          [svgEl("polygon", { points: "13 2 3 14 12 14 11 22 21 10 12 10 13 2" })]
        ),
        "Tối ưu RAM ngay",
      ]
    );

    const cardMetrics = el("div", { className: "dm-card" }, [
      el("div", { className: "dm-section-label", text: "Hiệu năng & Bộ nhớ" }),
      el("div", { className: "dm-metrics-grid" }, [
        el("div", { className: "dm-metric-box" }, [
          el("div", { className: "dm-metric-val", id: "dm-val-ram", text: "-- MB" }),
          el("div", { className: "dm-metric-lbl", id: "dm-lbl-procs", text: "RAM đang dùng" }),
        ]),
        el("div", { className: "dm-metric-box" }, [
          el("div", { className: "dm-metric-val", id: "dm-val-fps", text: "60 FPS" }),
          el("div", { className: "dm-metric-lbl", text: "Độ mượt khung hình" }),
        ]),
      ]),
      trimBtn,
      trimStatus,
    ]);

    const opacityVal = el("span", { id: "dm-opacity-val", text: "82%" });
    const opacitySlider = el("input", {
      type: "range",
      className: "dm-range",
      id: "dm-opacity-slider",
      min: "35",
      max: "95",
      step: "1",
      value: "82",
      onInput: (e) => {
        const v = Number(e.target.value) / 100;
        opacityVal.textContent = `${e.target.value}%`;
        document.documentElement.style.setProperty("--dm-opacity", String(v));
      },
      onChange: (e) => saveAndApply({ glassOpacity: Number(e.target.value) / 100 }),
    });

    const cardTheme = el("div", { className: "dm-card" }, [
      el("div", { className: "dm-section-label", text: "Giao diện macOS" }),
      makeSegmented("theme", [
        ["vibrancy", "Glass"],
        ["dark", "Dark"],
        ["oled", "OLED"],
      ]),
      el("div", {
        className: "dm-section-label",
        style: { marginTop: "12px" },
        text: "Hiệu ứng kính mờ (Windows 11)",
      }),
      makeSegmented("vibrancy", [
        ["mica", "Mica"],
        ["mica_alt", "Alt"],
        ["acrylic", "Acrylic"],
        ["none", "Tắt"],
      ]),
      el("div", { className: "dm-slider-row" }, [
        el("div", { className: "dm-slider-head" }, [
          el("span", { text: "Độ đục nền kính" }),
          opacityVal,
        ]),
        opacitySlider,
      ]),
    ]);

    const cardMotion = el("div", { className: "dm-card" }, [
      el("div", { className: "dm-section-label", text: "Obsidian Prism Engine (Ported)" }),
      makeToggle(
        "dm-chk-caret",
        "smoothCaret",
        "FastDOM Smooth Caret",
        "Engine con trỏ lướt mượt gốc từ Prism"
      ),
      makeToggle(
        "dm-chk-rim",
        "prismRim",
        "300Hz GPU Prism Rim & Reflection",
        "Viền ánh sáng tán sắc + bóng con trỏ theo chuột"
      ),
      el("div", {
        className: "dm-section-label",
        style: { marginTop: "10px" },
        text: "Bảng màu ánh sáng Prism",
      }),
      makeSegmented("prismPalette", [
        ["default", "Prism"],
        ["cobalt", "Cobalt"],
        ["iris", "Iris"],
        ["warm", "Warm"],
        ["mono", "Mono"],
      ]),
      makeToggle(
        "dm-chk-splash",
        "clickSplash",
        "Tactile Click Splash",
        "Gợn sóng phản hồi tức thì khi chạm"
      ),
      makeToggle(
        "dm-chk-blur",
        "glassBlur",
        "Optical Frosted Blur",
        "Làm mờ kính cho menu, modal, popout nổi"
      ),
      makeToggle(
        "dm-chk-anim",
        "smoothAnimations",
        "Spring Physics (motion-engine)",
        "Vật lý lò xo thực (stiffness/damping)"
      ),
      el("button", {
        className: "dm-btn-primary",
        style: { marginTop: "8px", background: "linear-gradient(135deg, #5865f2, #7b61ff)" },
        text: "Xem lại Wise Splash Screen",
        onClick: () => {
          toggleDrawer(false);
          playWiseSplash(true);
        },
      }),
    ]);

    const cardSystem = el("div", { className: "dm-card" }, [
      el("div", { className: "dm-section-label", text: "Hệ thống & Tối ưu RAM" }),
      makeToggle(
        "dm-chk-eco",
        "ecoRamMode",
        "Chế độ Eco RAM tự động",
        "Tự giải phóng RAM nhẹ khi rảnh > 45 giây"
      ),
      makeToggle("dm-chk-clutter", "hideClutter", "Ẩn Nitro & Quảng cáo", "Giao diện sạch tối giản kiểu macOS"),
      makeToggle("dm-chk-pill", "showStatsPill", "Hiện thanh RAM trên tiêu đề", "Đo Private RAM chuẩn Task Manager"),
      makeToggle("dm-chk-tray", "minimizeToTray", "Ẩn xuống khay hệ thống", "Nhấn nút đỏ để thu vào System Tray"),
      makeToggle("dm-chk-autotrim", "autoTrimOnHide", "Tự giải phóng RAM khi ẩn/nền", "Gọi EmptyWorkingSet tự động"),
    ]);

    const cardBranch = el("div", { className: "dm-card" }, [
      el("div", { className: "dm-section-label", text: "Phiên bản Discord" }),
      makeSegmented("branch", [
        ["stable", "Stable"],
        ["ptb", "PTB"],
        ["canary", "Canary"],
      ]),
    ]);

    const body = el("div", { className: "dm-drawer-body" }, [
      cardMetrics,
      cardTheme,
      cardMotion,
      cardSystem,
      cardBranch,
    ]);

    const drawer = el("aside", { id: "dm-drawer" }, [header, body]);

    host.appendChild(backdrop);
    host.appendChild(drawer);
    syncDrawerUI();
  }

  function syncDrawerUI() {
    const drawer = document.getElementById("dm-drawer");
    if (!drawer) return;

    ["theme", "vibrancy", "prismPalette", "branch"].forEach((key) => {
      const group = drawer.querySelector(`.dm-segmented[data-group="${key}"]`);
      group?.querySelectorAll(".dm-seg-btn").forEach((btn) => {
        btn.classList.toggle("dm-active", btn.getAttribute("data-val") === settings[key]);
      });
    });

    const pct = Math.round((settings.glassOpacity ?? 0.82) * 100);
    const slider = document.getElementById("dm-opacity-slider");
    const lbl = document.getElementById("dm-opacity-val");
    if (slider) slider.value = String(pct);
    if (lbl) lbl.textContent = `${pct}%`;

    const setChk = (id, val) => {
      const node = document.getElementById(id);
      if (node) node.checked = Boolean(val);
    };
    setChk("dm-chk-caret", settings.smoothCaret);
    setChk("dm-chk-rim", settings.prismRim);
    setChk("dm-chk-splash", settings.clickSplash);
    setChk("dm-chk-blur", settings.glassBlur);
    setChk("dm-chk-anim", settings.smoothAnimations);
    setChk("dm-chk-eco", settings.ecoRamMode);
    setChk("dm-chk-clutter", settings.hideClutter);
    setChk("dm-chk-pill", settings.showStatsPill);
    setChk("dm-chk-tray", settings.minimizeToTray);
    setChk("dm-chk-autotrim", settings.autoTrimOnHide);
  }

  function updateStatsDom() {
    const ramStr = currentRamMb > 0 ? `${Math.round(currentRamMb)} MB` : "-- MB";
    const pillText = document.getElementById("dm-pill-text");
    if (pillText) pillText.textContent = ramStr;

    const valRam = document.getElementById("dm-val-ram");
    if (valRam) valRam.textContent = ramStr;

    const lblProcs = document.getElementById("dm-lbl-procs");
    if (lblProcs) lblProcs.textContent = `RAM (${currentProcs} tiến trình)`;

    const valFps = document.getElementById("dm-val-fps");
    if (valFps) valFps.textContent = `${currentFps} FPS`;
  }

  async function pollMemoryStats() {
    if (document.hidden) return;
    if (!settings.showStatsPill && !drawerOpen) return;
    const stats = await invokeTauri("get_memory_stats");
    if (stats && typeof stats.appRamMb === "number") {
      currentRamMb = stats.appRamMb;
      currentProcs = stats.processCount || 1;
      updateStatsDom();
    }
  }

  window.addEventListener("keydown", (e) => {
    if (e.altKey && e.key.toLowerCase() === "s") {
      e.preventDefault();
      toggleDrawer();
    } else if (e.key === "Escape" && drawerOpen) {
      toggleDrawer(false);
    }
  });

  function ensureMounted() {
    injectStyles();
    if (document.body) {
      if (!document.getElementById("dm-titlebar")) mountTitlebar();
      if (!document.getElementById("dm-drawer")) mountDrawer();
    }
  }

  function bootstrap() {
    if (window.__DISCORD_MACOS_BOOTED__) return;
    if (!document.body) {
      setTimeout(bootstrap, 30);
      return;
    }
    window.__DISCORD_MACOS_BOOTED__ = true;
    ensureMounted();
    playWiseSplash(false);
    applySettingsToDom(settings);

    // Boot the real ported Obsidian Prism engines
    initPrismSmoothCaret();
    initPrismRimCanvas();

    const observer = new MutationObserver(() => {
      if (document.body && !document.getElementById("dm-titlebar")) {
        ensureMounted();
      }
    });
    observer.observe(document.documentElement, { childList: true, subtree: false });

    invokeTauri("get_settings").then((remote) => {
      if (remote && typeof remote === "object") {
        settings = Object.assign({}, settings, remote);
        try {
          window.localStorage?.setItem(STORAGE_KEY, JSON.stringify(settings));
        } catch (_) {}
        applySettingsToDom(settings);
        syncDrawerUI();
      }
    });

    // Eco RAM idle monitor (zero overhead: trims gently once after 45s idle)
    let lastActivityAt = Date.now();
    let trimmedWhileIdle = false;
    const markActive = () => {
      const now = Date.now();
      if (now - lastActivityAt > 1000) {
        lastActivityAt = now;
        trimmedWhileIdle = false;
      }
    };
    window.addEventListener("pointerdown", markActive, { passive: true, capture: true });
    window.addEventListener("keydown", markActive, { passive: true, capture: true });

    setInterval(() => {
      if (!settings.ecoRamMode || trimmedWhileIdle) return;
      if (Date.now() - lastActivityAt >= 45000) {
        trimmedWhileIdle = true;
        invokeTauri("optimize_memory").then((res) => {
          if (res && typeof res.afterMb === "number") {
            currentRamMb = res.afterMb;
            updateStatsDom();
          }
        });
      }
    }, 15000);

    pollMemoryStats();
    setInterval(pollMemoryStats, 5000);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", bootstrap, { once: true });
  } else {
    bootstrap();
  }
})();
