// ==UserScript==
// @name         MG Crop Deleting Tool
// @author       Joshueke
// @namespace    MC-CropDeletingToolMod
// @version      0.0.52
// @description  Select tiles in your Magic Garden and clear their crops in bulk with your Shovel
// @match        https://1227719606223765687.discordsays.com/*
// @match        https://magiccircle.gg/r/*
// @match        https://magicgarden.gg/r/*
// @match        https://starweaver.org/r/*
// @run-at       document-start
// @inject-into  page
// @grant        none
// ==/UserScript==
(() => {
  // src/utils/page-context.ts
  var sandboxWin = window;
  var pageWin = typeof unsafeWindow !== "undefined" && unsafeWindow ? unsafeWindow : sandboxWin;
  var pageWindow = pageWin;
  var isIsolatedContext = pageWin !== sandboxWin;
  function shareGlobal(name, value) {
    try {
      pageWin[name] = value;
    } catch {
    }
    if (isIsolatedContext) {
      try {
        sandboxWin[name] = value;
      } catch {
      }
    }
  }

  // src/core/state.ts
  var NativeWS = pageWindow.WebSocket;
  var NativeWorker = pageWindow.Worker;
  var sockets = [];
  var quinoaWS = null;
  function setQWS(ws, why) {
    if (!quinoaWS) {
      quinoaWS = ws;
      shareGlobal("quinoaWS", ws);
      try {
        console.log("[QuinoaWS] selected ->", why);
      } catch {
      }
    }
  }
  var Workers = typeof Set !== "undefined" ? /* @__PURE__ */ new Set() : {
    _a: [],
    add(w) {
      this._a.push(w);
    },
    delete(w) {
      const i = this._a.indexOf(w);
      if (i >= 0) this._a.splice(i, 1);
    },
    forEach(fn) {
      for (let i = 0; i < this._a.length; i++) fn(this._a[i]);
    }
  };

  // src/core/parse.ts
  async function parseWSData(d) {
    try {
      if (typeof d === "string") return JSON.parse(d);
      if (d instanceof Blob) return JSON.parse(await d.text());
      if (d instanceof ArrayBuffer) return JSON.parse(new TextDecoder().decode(d));
    } catch {
    }
    return null;
  }

  // src/hooks/wsHook.ts
  function installPageWebSocketHook() {
    if (!pageWindow || !NativeWS) return;
    function WrappedWebSocket(url, protocols) {
      const ws = protocols !== void 0 ? new NativeWS(url, protocols) : new NativeWS(url);
      sockets.push(ws);
      ws.addEventListener("open", () => {
        setTimeout(() => {
          if (ws.readyState === NativeWS.OPEN) setQWS(ws, "open-fallback");
        }, 800);
      });
      ws.addEventListener("message", async (ev) => {
        const j = await parseWSData(ev.data);
        if (!j) return;
        if (j.type === "Welcome" || j.type === "Config" || j.fullState || j.config) {
          setQWS(ws, "message:" + (j.type || "state"));
        }
      });
      return ws;
    }
    WrappedWebSocket.prototype = NativeWS.prototype;
    try {
      WrappedWebSocket.OPEN = NativeWS.OPEN;
    } catch {
    }
    try {
      WrappedWebSocket.CLOSED = NativeWS.CLOSED;
    } catch {
    }
    try {
      WrappedWebSocket.CLOSING = NativeWS.CLOSING;
    } catch {
    }
    try {
      WrappedWebSocket.CONNECTING = NativeWS.CONNECTING;
    } catch {
    }
    pageWindow.WebSocket = WrappedWebSocket;
    if (pageWindow !== window) {
      try {
        window.WebSocket = WrappedWebSocket;
      } catch {
      }
    }
    const FALLBACK_DELAY_MS = 5e3;
    const win = pageWindow || (typeof window !== "undefined" ? window : null);
    if (win) {
      win.setTimeout(() => {
        try {
          const conn = win.MagicCircle_RoomConnection;
          const ws = conn?.currentWebSocket;
          if (ws && ws.readyState === NativeWS.OPEN) {
            setQWS(ws, "room-connection-fallback");
          }
        } catch {
        }
      }, FALLBACK_DELAY_MS);
    }
  }

  // src/core/farmSystems.ts
  var WRAPPED_FLAG = "__mgCropDeleterWrapped";
  var TILE_SIZE = 256;
  var HOOK_RELEASE_TIMEOUT_MS = 6e4;
  var ATOM_POLL_MS = 250;
  var live = {
    tapToMove: null,
    tileSystem: null,
    worldTapRouter: null,
    inventoryItems: [],
    inventoryReady: false,
    ownUserSlotIdx: null,
    isInMyGarden: false,
    currentGardenTile: null
  };
  var started = false;
  var armedSystemFields = /* @__PURE__ */ new Set();
  var hookReleaseTimer = 0;
  var originalMapSet;
  var originalDefineProperty = Object.defineProperty;
  function disarmPrivateField(key2) {
    armedSystemFields.delete(key2);
    try {
      delete Object.prototype[key2];
    } catch {
    }
  }
  function captureNamedSystem(system) {
    if (system?.name === "tapToMove") {
      if (live.tapToMove === system) return;
      live.tapToMove = system;
      disarmPrivateField("lastHoverGridX");
    } else if (system?.name === "tileObject" && system.tileViews instanceof Map) {
      if (live.tileSystem === system) return;
      live.tileSystem = system;
      disarmPrivateField("tileViews");
    } else if (system?.name === "worldTapRouter" && Array.isArray(system.registeredClaimants)) {
      if (live.worldTapRouter === system) return;
      live.worldTapRouter = system;
      disarmPrivateField("registeredClaimants");
    } else {
      return;
    }
    releaseGlobalHooksIfIdle();
  }
  function capturePrivateSystem(target, key2, value) {
    if (key2 === "lastHoverGridX" && target?.name === "tapToMove") captureNamedSystem(target);
    else if (key2 === "tileViews" && target?.name === "tileObject" && value instanceof Map) captureNamedSystem(target);
    else if (key2 === "registeredClaimants" && target?.name === "worldTapRouter" && Array.isArray(value)) captureNamedSystem(target);
  }
  function installDefinePropertyCapture() {
    if (Object.defineProperty[WRAPPED_FLAG]) return;
    function watchedDefineProperty(target, key2, descriptor) {
      const result = originalDefineProperty.call(this, target, key2, descriptor);
      if (armedSystemFields.has(key2)) capturePrivateSystem(target, key2, descriptor?.value);
      return result;
    }
    watchedDefineProperty[WRAPPED_FLAG] = true;
    Object.defineProperty = watchedDefineProperty;
  }
  function restoreDefinePropertyCapture() {
    if (Object.defineProperty?.[WRAPPED_FLAG]) Object.defineProperty = originalDefineProperty;
  }
  function installSystemRegistryCapture() {
    const mapProto = Map.prototype;
    const originalSet = mapProto.set;
    if (typeof originalSet !== "function" || originalSet[WRAPPED_FLAG]) return;
    originalMapSet = originalSet;
    function watchedMapSet(key2, value) {
      const result = originalSet.call(this, key2, value);
      const system = value?.system;
      if (system?.name === key2) captureNamedSystem(system);
      return result;
    }
    watchedMapSet[WRAPPED_FLAG] = true;
    mapProto.set = watchedMapSet;
  }
  function restoreSystemRegistryCapture() {
    const mapProto = Map.prototype;
    if (mapProto.set?.[WRAPPED_FLAG] && typeof originalMapSet === "function") mapProto.set = originalMapSet;
  }
  function releaseGlobalHooksIfIdle() {
    if (armedSystemFields.size === 0) restoreDefinePropertyCapture();
    if (live.tapToMove && live.tileSystem && live.worldTapRouter && hookReleaseTimer) {
      clearTimeout(hookReleaseTimer);
      hookReleaseTimer = 0;
    }
  }
  function scheduleHookRelease() {
    if (hookReleaseTimer) clearTimeout(hookReleaseTimer);
    hookReleaseTimer = pageWindow.setTimeout(() => {
      hookReleaseTimer = 0;
      for (const key2 of [...armedSystemFields]) disarmPrivateField(key2);
      restoreDefinePropertyCapture();
      restoreSystemRegistryCapture();
    }, HOOK_RELEASE_TIMEOUT_MS);
  }
  function armPrivateSystemCapture() {
    installDefinePropertyCapture();
    installSystemRegistryCapture();
    scheduleHookRelease();
    for (const key2 of ["lastHoverGridX", "tileViews", "registeredClaimants"]) {
      if (armedSystemFields.has(key2)) continue;
      armedSystemFields.add(key2);
      originalDefineProperty.call(Object, Object.prototype, key2, {
        configurable: true,
        get() {
          return void 0;
        },
        set(value) {
          originalDefineProperty.call(Object, this, key2, {
            configurable: true,
            enumerable: true,
            writable: true,
            value
          });
          capturePrivateSystem(this, key2, value);
        }
      });
    }
  }
  function atomMap() {
    const cache = pageWindow.jotaiAtomCache;
    if (cache instanceof Map) return cache;
    return cache?.cache ?? null;
  }
  function hookAtom(debugLabel, onValue) {
    const map = atomMap();
    if (!map || typeof map.values !== "function") return false;
    for (const atom of map.values()) {
      if (atom?.debugLabel !== debugLabel || typeof atom.read !== "function") continue;
      const flag = `${WRAPPED_FLAG}:${debugLabel}`;
      if (atom[flag]) return true;
      const originalRead = atom.read;
      atom.read = function(get, ...args) {
        const value = originalRead.call(this, get, ...args);
        try {
          onValue(value);
        } catch {
        }
        return value;
      };
      atom[flag] = true;
      return true;
    }
    return false;
  }
  function refreshOwnUserSlot() {
    if (!live.isInMyGarden) return;
    const userSlotIdx = live.currentGardenTile?.userSlotIdx;
    if (userSlotIdx != null) live.ownUserSlotIdx = userSlotIdx;
  }
  function installAtomHooks() {
    const hooks = [
      ["myOptimisticInventoryItemsAtom", (value) => {
        if (Array.isArray(value)) {
          live.inventoryItems = value;
          live.inventoryReady = true;
        }
      }],
      ["myCurrentGardenTileAtom", (value) => {
        live.currentGardenTile = value;
        refreshOwnUserSlot();
      }],
      ["isInMyGardenAtom", (value) => {
        live.isInMyGarden = value === true;
        refreshOwnUserSlot();
      }]
    ];
    let installed2 = 0;
    for (const [label, handler] of hooks) if (hookAtom(label, handler)) installed2++;
    return installed2 === hooks.length;
  }
  function installFarmSystemsCapture() {
    if (started) return;
    started = true;
    armPrivateSystemCapture();
    const interval = pageWindow.setInterval(() => {
      if (installAtomHooks()) pageWindow.clearInterval(interval);
    }, ATOM_POLL_MS);
  }
  function isFarmReady() {
    return !!(live.tapToMove?.renderer && live.tileSystem?.worldContainer && live.tileSystem?.map);
  }
  function getOwnUserSlotIdx() {
    return live.ownUserSlotIdx;
  }
  function hasShovel() {
    return live.inventoryItems.some((item) => item?.itemType === "Tool" && item?.toolId === "Shovel" && (item?.quantity ?? 1) > 0);
  }
  function clientToGameGlobal(clientX, clientY, canvas) {
    const renderer = live.worldTapRouter?.renderer ?? live.tapToMove?.renderer;
    if (!renderer || !(canvas instanceof HTMLElement)) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: (clientX - rect.left) * renderer.screen.width / rect.width,
      y: (clientY - rect.top) * renderer.screen.height / rect.height
    };
  }
  function pointToFarmTile(clientX, clientY, canvas) {
    const tapToMove = live.tapToMove;
    const tileSystem = live.tileSystem;
    if (!tapToMove?.renderer || !tileSystem?.worldContainer || !tileSystem?.map) return null;
    const global = clientToGameGlobal(clientX, clientY, canvas);
    if (!global) return null;
    const world = tileSystem.worldContainer.toLocal(global);
    const x = Math.floor(world.x / TILE_SIZE);
    const y = Math.floor(world.y / TILE_SIZE);
    const map = tileSystem.map;
    if (x < 0 || y < 0 || x >= map.cols || y >= map.rows) return null;
    const globalIndex = x + y * map.cols;
    const dirt = map.globalTileIdxToDirtTile?.[globalIndex];
    if (!dirt) return null;
    return {
      x,
      y,
      globalIndex,
      userSlotIdx: dirt.userSlotIdx ?? null,
      localTileIndex: dirt.dirtTileIdx,
      object: tileSystem.getTileDataAt?.({ x, y }) ?? null
    };
  }
  function getLiveTileObject(x, y) {
    const tileSystem = live.tileSystem;
    if (!tileSystem?.getTileDataAt) return null;
    try {
      return tileSystem.getTileDataAt({ x, y }) ?? null;
    } catch {
      return null;
    }
  }
  function isGameCanvas(target) {
    const el = target;
    return !!el && el.tagName === "CANVAS" && !el.closest?.("[data-mg-ui]");
  }
  function createTileHighlightMarker() {
    const nativeMarker = live.tapToMove?.hoverMarker;
    const worldContainer = live.tileSystem?.worldContainer;
    if (!nativeMarker?.constructor || !worldContainer) return null;
    try {
      const marker = new nativeMarker.constructor();
      marker.eventMode = "none";
      marker.zIndex = 1e6;
      marker.roundRect(-128, -128, 256, 256, 16).fill({ color: 15680580, alpha: 0.28 }).stroke({ color: 4524554, width: 16, alpha: 0.55 });
      marker.roundRect(-128, -128, 256, 256, 16).stroke({ color: 16557477, width: 8, alpha: 0.9 });
      worldContainer.addChild(marker);
      return marker;
    } catch {
      return null;
    }
  }
  function positionTileHighlight(marker, x, y) {
    marker.position.set(x * TILE_SIZE + TILE_SIZE / 2, y * TILE_SIZE + TILE_SIZE / 2);
  }
  function destroyTileHighlight(marker) {
    if (!marker) return;
    try {
      marker.destroy?.({ children: true });
    } catch {
      try {
        marker.parent?.removeChild?.(marker);
      } catch {
      }
    }
  }

  // src/ui/panel/dom.ts
  function setStyles(el, styles) {
    Object.assign(el.style, styles);
    return el;
  }

  // src/ui/panel/dragPosition.ts
  var DRAG_THRESHOLD_PX = 4;
  var VIEWPORT_MARGIN_PX = 4;
  function loadPosition(key2) {
    try {
      const parsed = JSON.parse(localStorage.getItem(key2) || "null");
      if (typeof parsed?.xFrac === "number" && typeof parsed?.yFrac === "number") return parsed;
    } catch {
    }
    return null;
  }
  function savePosition(key2, pos) {
    try {
      localStorage.setItem(key2, JSON.stringify(pos));
    } catch {
    }
  }
  function fracRange(size, viewportSize) {
    return Math.max(0, viewportSize - size - 2 * VIEWPORT_MARGIN_PX);
  }
  function fracToPx(pos, width, height) {
    return {
      left: VIEWPORT_MARGIN_PX + pos.xFrac * fracRange(width, window.innerWidth),
      top: VIEWPORT_MARGIN_PX + pos.yFrac * fracRange(height, window.innerHeight)
    };
  }
  function pxToFrac(left, top, width, height) {
    const rangeX = fracRange(width, window.innerWidth);
    const rangeY = fracRange(height, window.innerHeight);
    return {
      xFrac: rangeX > 0 ? Math.min(1, Math.max(0, (left - VIEWPORT_MARGIN_PX) / rangeX)) : 0,
      yFrac: rangeY > 0 ? Math.min(1, Math.max(0, (top - VIEWPORT_MARGIN_PX) / rangeY)) : 0
    };
  }
  function placeAt(root, left, top) {
    root.style.left = `${left}px`;
    root.style.top = `${top}px`;
    root.style.right = "auto";
    root.style.bottom = "auto";
  }
  function restoreSavedPosition(root, storageKey) {
    const saved = loadPosition(storageKey);
    if (!saved) return;
    const r = root.getBoundingClientRect();
    const { left, top } = fracToPx(saved, r.width, r.height);
    placeAt(root, left, top);
  }
  function makeDraggable(root, handle, storageKey) {
    let dragging = false;
    let moved = false;
    let enabled = true;
    let ox = 0, oy = 0;
    let startX = 0, startY = 0;
    let width = 0, height = 0;
    handle.style.cursor = "grab";
    if (storageKey) {
      restoreSavedPosition(root, storageKey);
      window.addEventListener("resize", () => {
        if (enabled) restoreSavedPosition(root, storageKey);
      });
    }
    const onDown = (e) => {
      if (!enabled || e.button !== 0) return;
      dragging = true;
      moved = false;
      startX = e.clientX;
      startY = e.clientY;
      const r = root.getBoundingClientRect();
      ox = e.clientX - r.left;
      oy = e.clientY - r.top;
      width = r.width;
      height = r.height;
      document.addEventListener("mousemove", onMove);
      document.addEventListener("mouseup", onUp, { once: true });
    };
    const onMove = (e) => {
      if (!dragging) return;
      if (!moved) {
        if (Math.hypot(e.clientX - startX, e.clientY - startY) < DRAG_THRESHOLD_PX) return;
        moved = true;
        handle.style.cursor = "grabbing";
        document.body.style.userSelect = "none";
      }
      const maxX = Math.max(VIEWPORT_MARGIN_PX, window.innerWidth - width - VIEWPORT_MARGIN_PX);
      const maxY = Math.max(VIEWPORT_MARGIN_PX, window.innerHeight - height - VIEWPORT_MARGIN_PX);
      const left = Math.min(Math.max(VIEWPORT_MARGIN_PX, e.clientX - ox), maxX);
      const top = Math.min(Math.max(VIEWPORT_MARGIN_PX, e.clientY - oy), maxY);
      placeAt(root, left, top);
    };
    const onUp = () => {
      dragging = false;
      handle.style.cursor = enabled ? "grab" : "pointer";
      document.body.style.userSelect = "";
      document.removeEventListener("mousemove", onMove);
      if (moved && storageKey) {
        const r = root.getBoundingClientRect();
        savePosition(storageKey, pxToFrac(r.left, r.top, r.width, r.height));
      }
    };
    const onClickCapture = (e) => {
      if (moved) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    };
    handle.addEventListener("mousedown", onDown);
    handle.addEventListener("click", onClickCapture, true);
    return {
      setEnabled(v) {
        enabled = v;
        handle.style.cursor = v ? "grab" : "pointer";
        if (v && storageKey) restoreSavedPosition(root, storageKey);
      }
    };
  }

  // src/ui/panel/toggleButton.ts
  var TOGGLE_ID = "mgcrop-toggle";
  var TOGGLE_POSITION_KEY = "mgCropDeleter.togglePosition.v1";
  var TOGGLE_MODE_KEY = "mgCropDeleter.toggleMode.v1";
  var TOGGLE_FIXED_LEFT_PX = 130;
  var TOGGLE_FIXED_BOTTOM_PX = 10;
  function loadToggleMode() {
    try {
      const stored = localStorage.getItem(TOGGLE_MODE_KEY);
      if (stored === "draggable" || stored === "fixed") return stored;
    } catch {
    }
    return "fixed";
  }
  function saveToggleMode(mode) {
    try {
      localStorage.setItem(TOGGLE_MODE_KEY, mode);
    } catch {
    }
  }
  function createToggleButton(onToggle) {
    const btn = document.createElement("button");
    btn.id = TOGGLE_ID;
    btn.setAttribute("data-mg-ui", "");
    btn.textContent = "\u26CF\uFE0F";
    btn.title = "Crop deleter";
    setStyles(btn, {
      position: "fixed",
      right: "16px",
      bottom: "16px",
      zIndex: "999998",
      width: "32px",
      height: "32px",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      padding: "0",
      borderRadius: "8px",
      border: "1px solid #39424c",
      background: "rgba(22,27,34,0.92)",
      color: "#E7EEF7",
      fontFamily: "ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Arial",
      fontSize: "16px",
      fontWeight: "700",
      boxShadow: "0 8px 24px rgba(0,0,0,0.35)"
    });
    const dragController = makeDraggable(btn, btn, TOGGLE_POSITION_KEY);
    btn.onclick = onToggle;
    let currentMode = loadToggleMode();
    btn.onmouseenter = () => {
      if (currentMode === "fixed") {
        btn.style.borderColor = "rgba(239, 68, 68, .35)";
        btn.style.background = "linear-gradient(rgba(239, 68, 68, .16), rgba(239, 68, 68, .16)), #121219";
      } else {
        btn.style.borderColor = "#6aa1";
      }
    };
    btn.onmouseleave = () => {
      if (currentMode === "fixed") {
        btn.style.borderColor = "transparent";
        btn.style.background = "#121219";
      } else {
        btn.style.borderColor = "#39424c";
      }
    };
    const setMode = (mode) => {
      currentMode = mode;
      dragController.setEnabled(mode === "draggable");
      if (mode === "fixed") {
        setStyles(btn, {
          left: `${TOGGLE_FIXED_LEFT_PX}px`,
          bottom: `${TOGGLE_FIXED_BOTTOM_PX}px`,
          top: "auto",
          right: "auto",
          border: "1px solid transparent",
          boxShadow: "none",
          background: "#121219"
        });
      } else {
        setStyles(btn, {
          border: "1px solid #39424c",
          boxShadow: "0 8px 24px rgba(0,0,0,0.35)",
          background: "rgba(22,27,34,0.92)"
        });
        if (!loadPosition(TOGGLE_POSITION_KEY)) {
          setStyles(btn, { left: "auto", top: "auto", right: "16px", bottom: "16px" });
        }
      }
      saveToggleMode(mode);
    };
    setMode(currentMode);
    return { btn, setMode, getMode: () => currentMode };
  }

  // src/ui/toast.ts
  var TOAST_ID = "mg-crop-deleter-toast";
  var toastTimer = 0;
  function ensureToast() {
    let toast = document.getElementById(TOAST_ID);
    if (toast) return toast;
    toast = document.createElement("div");
    toast.id = TOAST_ID;
    setStyles(toast, {
      position: "fixed",
      top: "18px",
      left: "50%",
      transform: "translateX(-50%) translateY(-12px)",
      zIndex: "2147483647",
      maxWidth: "min(420px, calc(100vw - 32px))",
      padding: "9px 13px",
      border: "1px solid rgba(255,255,255,.2)",
      borderRadius: "6px",
      background: "rgba(12,18,24,.94)",
      boxShadow: "0 6px 24px rgba(0,0,0,.45)",
      color: "#f4f7f8",
      font: "600 12px/1.35 system-ui,sans-serif",
      textAlign: "center",
      opacity: "0",
      pointerEvents: "none",
      transition: "opacity .16s ease, transform .16s ease"
    });
    document.documentElement.appendChild(toast);
    return toast;
  }
  function showToast(message, tone = "normal", duration = 2200) {
    if (!document.documentElement) return;
    const toast = ensureToast();
    toast.textContent = message;
    toast.style.borderColor = tone === "error" ? "rgba(248,113,113,.65)" : tone === "success" ? "rgba(74,222,128,.55)" : "rgba(255,255,255,.2)";
    toast.style.color = tone === "error" ? "#fecaca" : tone === "success" ? "#bbf7d0" : "#f4f7f8";
    toast.style.opacity = "1";
    toast.style.transform = "translateX(-50%) translateY(0)";
    clearTimeout(toastTimer);
    if (duration > 0) {
      toastTimer = window.setTimeout(() => {
        toast.style.opacity = "0";
        toast.style.transform = "translateX(-50%) translateY(-12px)";
      }, duration);
    }
  }

  // src/services/versionCheck.ts
  var PACKAGE_JSON_URL = "https://raw.githubusercontent.com/joshueke/MG-CropDeletingTool/refs/heads/main/package.json";
  var CHECK_TIMEOUT_MS = 8e3;
  var CHECK_INTERVAL_MS = 60 * 60 * 1e3;
  var REPO_URL = "https://github.com/joshueke/MG-CropDeletingTool";
  var UPDATE_SCRIPT_URL = "https://raw.githubusercontent.com/joshueke/MG-CropDeletingTool/refs/heads/main/dist/crop-deleting-tool.min.user.js";
  function parseSemver(v) {
    const m = /^(\d+)\.(\d+)\.(\d+)/.exec((v || "").trim());
    return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
  }
  var lastResult = null;
  var checking = false;
  var listeners = /* @__PURE__ */ new Set();
  function emit(result) {
    lastResult = result;
    for (const cb of listeners) {
      try {
        cb(result);
      } catch {
      }
    }
  }
  function onVersionCheck(cb) {
    listeners.add(cb);
    if (lastResult) cb(lastResult);
    return () => listeners.delete(cb);
  }
  function isForceUpdateRequired() {
    return lastResult?.status === "update-required";
  }
  async function checkForUpdates(currentVersion) {
    if (checking) return lastResult ?? { status: "checking", current: currentVersion, latest: null };
    checking = true;
    emit({ status: "checking", current: currentVersion, latest: null });
    try {
      const controller = new pageWindow.AbortController();
      const timer = setTimeout(() => {
        try {
          controller.abort();
        } catch {
        }
      }, CHECK_TIMEOUT_MS);
      let res;
      try {
        res = await pageWindow.fetch(PACKAGE_JSON_URL, { cache: "no-store", signal: controller.signal });
      } finally {
        clearTimeout(timer);
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      const latest = typeof data?.version === "string" ? data.version.trim() : null;
      if (!latest) throw new Error("Missing version field in remote package.json");
      const cur = parseSemver(currentVersion);
      const rem = parseSemver(latest);
      let status;
      if (latest === currentVersion) status = "up-to-date";
      else if (cur && rem && rem[0] > cur[0]) status = "update-required";
      else status = "update-available";
      const result = { status, current: currentVersion, latest };
      emit(result);
      return result;
    } catch {
      const result = { status: "unknown", current: currentVersion, latest: null };
      emit(result);
      return result;
    } finally {
      checking = false;
    }
  }
  var periodicStarted = false;
  function startPeriodicVersionCheck(currentVersion) {
    if (periodicStarted) return;
    periodicStarted = true;
    void checkForUpdates(currentVersion);
    setInterval(() => {
      void checkForUpdates(currentVersion);
    }, CHECK_INTERVAL_MS);
  }

  // src/services/tileSelector.ts
  var selected = /* @__PURE__ */ new Map();
  var markers = /* @__PURE__ */ new Map();
  var listeners2 = /* @__PURE__ */ new Set();
  var selectionMode = false;
  var installed = false;
  function key(localTileIndex) {
    return String(localTileIndex);
  }
  function notify() {
    for (const listener of listeners2) {
      try {
        listener();
      } catch {
      }
    }
  }
  function onSelectionChange(listener) {
    listeners2.add(listener);
    return () => listeners2.delete(listener);
  }
  function isSelectionModeOn() {
    return selectionMode;
  }
  function setSelectionMode(enabled) {
    if (enabled && isForceUpdateRequired()) {
      showToast("A major update is required before this mod can run. Please update from GitHub.", "error");
      return;
    }
    if (selectionMode === enabled) return;
    selectionMode = enabled;
    notify();
  }
  function getSelectedTiles() {
    return Array.from(selected.values()).sort((a, b) => String(a.localTileIndex).localeCompare(String(b.localTileIndex), void 0, { numeric: true }));
  }
  function addTileMarker(tile) {
    const k = key(tile.localTileIndex);
    if (markers.has(k)) return;
    const marker = createTileHighlightMarker();
    if (!marker) return;
    positionTileHighlight(marker, tile.x, tile.y);
    markers.set(k, marker);
  }
  function removeTileMarker(localTileIndex) {
    const k = key(localTileIndex);
    const marker = markers.get(k);
    if (!marker) return;
    destroyTileHighlight(marker);
    markers.delete(k);
  }
  function removeTile(localTileIndex) {
    const k = key(localTileIndex);
    if (!selected.has(k)) return;
    selected.delete(k);
    removeTileMarker(localTileIndex);
    notify();
  }
  function clearSelection() {
    for (const marker of markers.values()) destroyTileHighlight(marker);
    markers.clear();
    if (selected.size === 0) return;
    selected.clear();
    notify();
  }
  function isEggObject(object) {
    return typeof object?.objectType === "string" && /egg/i.test(object.objectType);
  }
  function toggleTileAt(hit) {
    const ownSlot = getOwnUserSlotIdx();
    if (ownSlot == null) {
      showToast("Stand on a tile in your own garden first so the tool can verify ownership.", "error");
      return;
    }
    if (hit.userSlotIdx !== ownSlot) {
      showToast("That tile is not in your garden.", "error");
      return;
    }
    const k = key(hit.localTileIndex);
    if (selected.has(k)) {
      selected.delete(k);
      removeTileMarker(hit.localTileIndex);
      notify();
      return;
    }
    if (!hit.object) {
      showToast("That tile is empty - nothing to delete.", "normal");
      return;
    }
    if (isEggObject(hit.object)) {
      showToast("Eggs can't be removed with the Shovel - that tile can't be selected.", "error");
      return;
    }
    const tile = {
      localTileIndex: hit.localTileIndex,
      x: hit.x,
      y: hit.y,
      species: hit.object?.species ?? null,
      objectType: hit.object?.objectType ?? null
    };
    selected.set(k, tile);
    addTileMarker(tile);
    notify();
  }
  function onPointerDown(event) {
    if (!selectionMode || event.button !== 0 || !event.isPrimary || !isGameCanvas(event.target)) return;
    const hit = pointToFarmTile(event.clientX, event.clientY, event.target);
    if (!hit) return;
    event.preventDefault();
    event.stopPropagation();
    toggleTileAt(hit);
  }
  function installTileSelector() {
    if (installed) return;
    installed = true;
    pageWindow.document.addEventListener("pointerdown", onPointerDown, true);
  }

  // src/core/sendToGame.ts
  function postAllToWorkers(msg) {
    if (Workers.forEach) Workers.forEach((w) => {
      try {
        w.postMessage(msg);
      } catch {
      }
    });
    else for (const w of Workers._a) {
      try {
        w.postMessage(msg);
      } catch {
      }
    }
  }
  function getPageWS() {
    if (quinoaWS && quinoaWS.readyState === NativeWS.OPEN) return quinoaWS;
    let any = null;
    if (sockets.find) any = sockets.find((s) => s.readyState === NativeWS.OPEN) || null;
    if (!any) {
      for (let i = 0; i < sockets.length; i++) if (sockets[i].readyState === NativeWS.OPEN) {
        any = sockets[i];
        break;
      }
    }
    if (any) {
      setQWS(any, "getPageWS");
      return any;
    }
    throw new Error("No page WebSocket open");
  }
  function sendToGame(payloadObj) {
    const msg = { scopePath: ["Room", "Quinoa"], ...payloadObj };
    try {
      const ws = getPageWS();
      ws.send(JSON.stringify(msg));
      return true;
    } catch {
      postAllToWorkers({ __QWS_CMD: "send", payload: JSON.stringify(msg) });
      return true;
    }
  }

  // src/services/cropDeleter.ts
  var DELETE_DELAY_MS = 150;
  var CONFIRM_POLL_MS = 150;
  var CONFIRM_TIMEOUT_MS = 4e3;
  var busy = false;
  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
  function isDeletionRunning() {
    return busy;
  }
  function tileStillMatchesSelection(tile) {
    const live2 = getLiveTileObject(tile.x, tile.y);
    if (!live2) return false;
    return (live2.species ?? null) === tile.species && (live2.objectType ?? null) === tile.objectType;
  }
  async function waitForTileCleared(tile, timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (!getLiveTileObject(tile.x, tile.y)) return true;
      await sleep(CONFIRM_POLL_MS);
    }
    return !getLiveTileObject(tile.x, tile.y);
  }
  async function deleteSelectedTiles() {
    if (isForceUpdateRequired()) {
      showToast("A major update is required before this mod can run. Please update from GitHub.", "error");
      return;
    }
    if (busy) {
      showToast("Deletion already in progress.", "normal");
      return;
    }
    const tiles = getSelectedTiles();
    if (tiles.length === 0) {
      showToast("No tiles selected.", "normal");
      return;
    }
    if (!hasShovel()) {
      showToast("No Shovel found in your inventory.", "error");
      return;
    }
    busy = true;
    let done = 0;
    let deleted = 0;
    let skipped = 0;
    let unconfirmed = 0;
    try {
      showToast(`Deleting ${tiles.length} tile${tiles.length === 1 ? "" : "s"}...`, "normal", 0);
      window.dispatchEvent(new CustomEvent("mgcrop:delete:start", { detail: { total: tiles.length } }));
      for (const tile of tiles) {
        if (tileStillMatchesSelection(tile)) {
          let sent = false;
          try {
            sendToGame({ type: "RemoveGardenObject", slot: tile.localTileIndex, slotType: "Dirt" });
            sent = true;
          } catch {
          }
          if (sent && await waitForTileCleared(tile, CONFIRM_TIMEOUT_MS)) deleted++;
          else unconfirmed++;
        } else {
          skipped++;
        }
        done++;
        window.dispatchEvent(new CustomEvent("mgcrop:delete:progress", { detail: { done, total: tiles.length, deleted, skipped, unconfirmed } }));
        if (done < tiles.length) await sleep(DELETE_DELAY_MS);
      }
      const plural = tiles.length === 1 ? "" : "s";
      const notes = [];
      if (skipped > 0) notes.push(`${skipped} skipped - changed since selection`);
      if (unconfirmed > 0) notes.push(`${unconfirmed} not confirmed by the server`);
      const summary = `Deleted ${deleted} of ${tiles.length} tile${plural}${notes.length ? ` (${notes.join(", ")})` : ""}.`;
      showToast(summary, deleted === tiles.length ? "success" : notes.length ? "normal" : "error");
      clearSelection();
    } finally {
      busy = false;
      window.dispatchEvent(new CustomEvent("mgcrop:delete:done"));
    }
  }

  // src/utils/format.ts
  function humanize(id) {
    return id.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/_/g, " ").trim();
  }

  // src/ui/panel/panelRows.ts
  function createHint(hint) {
    if (!hint) return null;
    const el = document.createElement("div");
    el.textContent = hint;
    setStyles(el, { fontSize: "11px", fontWeight: "400", opacity: "0.6", marginTop: "2px" });
    return el;
  }
  function createRow(label, control, hint) {
    const row = setStyles(document.createElement("div"), {
      display: "grid",
      gridTemplateColumns: "minmax(0, 1fr) auto",
      alignItems: "center",
      gap: "10px",
      padding: "8px 10px",
      border: "1px solid #2b3340",
      borderRadius: "8px",
      background: "#0f1318"
    });
    const textCol = document.createElement("div");
    const text = document.createElement("div");
    text.textContent = label;
    setStyles(text, { fontSize: "12px", fontWeight: "600", opacity: "0.85" });
    textCol.appendChild(text);
    const hintEl = createHint(hint);
    if (hintEl) textCol.appendChild(hintEl);
    const controls = setStyles(document.createElement("div"), {
      display: "flex",
      alignItems: "center",
      gap: "6px",
      flexWrap: "wrap",
      justifyContent: "flex-end"
    });
    controls.appendChild(control);
    row.append(textCol, controls);
    return row;
  }
  function createVerticalRow(label, control, hint, opts) {
    const stretch = !!opts?.stretch;
    const row = setStyles(document.createElement("div"), {
      display: "flex",
      alignItems: stretch ? "stretch" : "center",
      flexDirection: "column",
      gap: "5px",
      padding: "8px 10px",
      border: "1px solid #2b3340",
      borderRadius: "8px",
      background: "#0f1318"
    });
    const text = document.createElement("div");
    text.textContent = label;
    setStyles(text, { fontSize: "12px", fontWeight: "600", opacity: "0.85", display: "flex", justifyContent: "center" });
    row.appendChild(text);
    const hintEl = createHint(hint);
    if (hintEl) {
      setStyles(hintEl, { marginTop: "-3px", textAlign: "center" });
      row.appendChild(hintEl);
    }
    const controls = setStyles(document.createElement("div"), {
      display: "flex",
      alignItems: "center",
      gap: "6px",
      flexWrap: "wrap",
      justifyContent: stretch ? "stretch" : "flex-end",
      ...stretch ? { width: "100%" } : {}
    });
    controls.appendChild(control);
    row.append(controls);
    return row;
  }
  function createSectionTitle(label) {
    const el = document.createElement("div");
    el.textContent = label;
    setStyles(el, {
      fontSize: "10px",
      fontWeight: "700",
      letterSpacing: "0.06em",
      textTransform: "uppercase",
      opacity: "0.5",
      margin: "4px 2px -2px"
    });
    return el;
  }

  // src/ui/panel/button.ts
  var BTN_STYLE_ID = "mgcrop-btn-style";
  var BTN_CLASS = "mgcrop-btn";
  function ensureButtonStylesInjected() {
    if (document.getElementById(BTN_STYLE_ID)) return;
    const style = document.createElement("style");
    style.id = BTN_STYLE_ID;
    style.textContent = `
    .${BTN_CLASS} { cursor: pointer; transition: filter 100ms ease, border-color 100ms ease, transform 80ms ease, opacity 100ms ease; }
    .${BTN_CLASS}:hover:not(:disabled) { filter: brightness(1.25); border-color: #8ac6ff; transform: translateY(-1px); }
    .${BTN_CLASS}:active:not(:disabled) { filter: brightness(0.9); transform: translateY(0); }
    .${BTN_CLASS}:disabled { opacity: 0.4; cursor: not-allowed; filter: grayscale(0.4); }
  `;
    document.head.appendChild(style);
  }
  function createButton(label, styleOverride) {
    ensureButtonStylesInjected();
    const b = document.createElement("button");
    b.textContent = label;
    b.classList.add(BTN_CLASS);
    setStyles(b, {
      padding: "4px 8px",
      borderRadius: "8px",
      border: "1px solid #4446",
      background: "#161b22",
      color: "#E7EEF7",
      fontWeight: "600",
      fontSize: "12px",
      ...styleOverride
    });
    return b;
  }

  // src/ui/panel/hotkey.ts
  var OPEN_HOTKEY_STORAGE_KEY = "mgCropDeleter.openHotkey.v1";
  var DEFAULT_OPEN_HOTKEY = "Shift+Delete";
  var MODIFIER_KEYS = /* @__PURE__ */ new Set(["Shift", "Control", "Alt", "Meta"]);
  var KEY_LABELS = {
    Delete: "Del / Canc",
    Backspace: "Backspace",
    Escape: "Esc",
    " ": "Space",
    ArrowUp: "\u2191",
    ArrowDown: "\u2193",
    ArrowLeft: "\u2190",
    ArrowRight: "\u2192"
  };
  function labelForKey(key2) {
    return KEY_LABELS[key2] ?? (key2.length === 1 ? key2.toUpperCase() : key2);
  }
  function parseHotkey(combo) {
    if (combo.startsWith("Shift+")) return { shift: true, key: combo.slice("Shift+".length) };
    return { shift: false, key: combo };
  }
  function formatHotkey(shift, key2) {
    return shift ? `Shift+${key2}` : key2;
  }
  function labelForCombo(combo) {
    const { shift, key: key2 } = parseHotkey(combo);
    const keyLabel = labelForKey(key2);
    return shift ? `Shift+${keyLabel}` : keyLabel;
  }
  function loadOpenHotkey() {
    try {
      const stored = localStorage.getItem(OPEN_HOTKEY_STORAGE_KEY);
      if (stored) return stored;
    } catch {
    }
    return DEFAULT_OPEN_HOTKEY;
  }
  function saveOpenHotkey(key2) {
    try {
      localStorage.setItem(OPEN_HOTKEY_STORAGE_KEY, key2);
    } catch {
    }
  }
  function isEditableTarget(el) {
    if (!el) return false;
    const tag = el.tagName?.toLowerCase();
    return tag === "input" || tag === "textarea" || tag === "select" || el.isContentEditable === true;
  }
  function installOpenHotkeyListener(onTrigger) {
    const handler = (e) => {
      if (isEditableTarget(document.activeElement)) return;
      const { shift, key: key2 } = parseHotkey(loadOpenHotkey());
      if (e.key !== key2 || e.shiftKey !== shift) return;
      e.preventDefault();
      onTrigger();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }
  function createHotkeyPicker() {
    const btn = createButton(labelForCombo(loadOpenHotkey()), { minWidth: "84px" });
    btn.title = "Click, then press the key (optionally with Shift) you want to use.";
    let removeCapture = null;
    const stopCapturing = () => {
      removeCapture?.();
      removeCapture = null;
      btn.textContent = labelForCombo(loadOpenHotkey());
    };
    btn.onclick = () => {
      if (removeCapture) return;
      btn.textContent = "Press a key\u2026";
      const onKeyDown = (e) => {
        if (MODIFIER_KEYS.has(e.key)) return;
        e.preventDefault();
        e.stopImmediatePropagation();
        if (e.key === "Escape" && !e.shiftKey) {
          stopCapturing();
          return;
        }
        saveOpenHotkey(formatHotkey(e.shiftKey, e.key));
        stopCapturing();
      };
      window.addEventListener("keydown", onKeyDown, { capture: true });
      removeCapture = () => window.removeEventListener("keydown", onKeyDown, { capture: true });
    };
    return btn;
  }

  // src/ui/panel/cropPanel.ts
  var PANEL_ID = "mgcrop-panel";
  var PANEL_POSITION_KEY = "mgCropDeleter.panelPosition.v1";
  var LIST_ID = "mgcrop-list";
  var KEEP_SELECTION_ON_CLOSE_KEY = "mgCropDeleter.keepSelectionOnClose.v1";
  var DELETE_CONFIRM_TIMEOUT_MS = 3e3;
  var STATUS_POLL_MS = 500;
  function loadKeepSelectionOnClose() {
    try {
      const stored = localStorage.getItem(KEEP_SELECTION_ON_CLOSE_KEY);
      if (stored !== null) return stored === "1";
    } catch {
    }
    return true;
  }
  function saveKeepSelectionOnClose(value) {
    try {
      localStorage.setItem(KEEP_SELECTION_ON_CLOSE_KEY, value ? "1" : "0");
    } catch {
    }
  }
  function renderTileRow(tile) {
    const row = setStyles(document.createElement("div"), {
      display: "grid",
      gridTemplateColumns: "1fr auto",
      alignItems: "center",
      gap: "6px",
      padding: "4px 6px",
      borderBottom: "1px dashed #2d333b"
    });
    const label = document.createElement("div");
    const name = tile.species ? humanize(tile.species) : tile.objectType ? humanize(tile.objectType) : "Unknown object";
    label.textContent = `${name} \xB7 tile ${tile.localTileIndex}`;
    setStyles(label, {
      fontSize: "12px",
      fontWeight: "600",
      overflow: "hidden",
      textOverflow: "ellipsis",
      whiteSpace: "nowrap"
    });
    const remove = createButton("Remove", { background: "transparent" });
    remove.onclick = () => removeTile(tile.localTileIndex);
    row.append(label, remove);
    return row;
  }
  function createPanel(toggleMode) {
    const panel = document.createElement("div");
    panel.id = PANEL_ID;
    panel.setAttribute("data-mg-ui", "");
    setStyles(panel, {
      position: "fixed",
      right: "16px",
      bottom: "62px",
      zIndex: "999998",
      display: "none",
      flexDirection: "column",
      gap: "8px",
      minWidth: "320px",
      maxWidth: "380px",
      padding: "10px",
      border: "1px solid #39424c",
      borderRadius: "12px",
      background: "rgba(22,27,34,0.96)",
      boxShadow: "0 10px 30px rgba(0,0,0,0.35)",
      backdropFilter: "blur(2px)",
      fontFamily: "ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Arial",
      fontSize: "12px",
      color: "#E7EEF7"
    });
    const header = setStyles(document.createElement("div"), {
      display: "flex",
      alignItems: "center",
      justifyContent: "space-between"
    });
    const titleCol = document.createElement("div");
    const title = document.createElement("div");
    title.textContent = "\u26CF\uFE0F Crop deleter";
    setStyles(title, { fontWeight: "700", fontSize: "13px" });
    const subtitle = document.createElement("div");
    subtitle.textContent = "Select tiles in your garden, then clear them with your Shovel.";
    setStyles(subtitle, { fontSize: "11px", opacity: "0.6", marginTop: "2px" });
    titleCol.append(title, subtitle);
    const btnClose = createButton("\xD7", {
      padding: "0 6px",
      lineHeight: "18px",
      fontSize: "14px",
      background: "transparent",
      border: "1px solid transparent"
    });
    btnClose.title = "Close";
    btnClose.setAttribute("aria-label", "Close panel");
    header.append(titleCol, btnClose);
    const summaryPill = setStyles(document.createElement("div"), {
      padding: "3px 8px",
      borderRadius: "999px",
      border: "1px solid #2b3340",
      background: "#141b22",
      fontSize: "11px",
      fontWeight: "600",
      color: "#dbe7ff"
    });
    summaryPill.textContent = "No tiles selected yet";
    const shovelPill = setStyles(document.createElement("div"), {
      fontSize: "11px",
      fontWeight: "600",
      opacity: "0.85"
    });
    const summaryCol = setStyles(document.createElement("div"), { display: "flex", flexDirection: "column", gap: "4px", alignItems: "center" });
    summaryCol.append(summaryPill, shovelPill);
    const summaryRow = createVerticalRow("Selection", summaryCol, "What's queued up for deletion right now.");
    const selectionActions = setStyles(document.createElement("div"), { display: "flex", gap: "6px", flexWrap: "wrap" });
    const btnSelectMode = createButton("Select tiles", { background: "#1f6feb", borderColor: "#1f6feb" });
    const btnClear = createButton("Clear selection");
    selectionActions.append(btnSelectMode, btnClear);
    const selectionActionsRow = createVerticalRow(
      "Pick tiles",
      selectionActions,
      "While selection mode is on, click planted tiles in your garden to add or remove them."
    );
    const list = setStyles(document.createElement("div"), {
      width: "100%",
      minHeight: "24px",
      maxHeight: "22vh",
      overflow: "auto",
      padding: "4px",
      border: "1px dashed #39424c",
      borderRadius: "8px",
      background: "rgba(15,19,24,0.84)"
    });
    list.id = LIST_ID;
    const listRow = createVerticalRow("Selected tiles", list, void 0, { stretch: true });
    const statusLine = setStyles(document.createElement("div"), {
      fontSize: "11px",
      fontWeight: "600",
      opacity: "0.85"
    });
    statusLine.textContent = "Idle - nothing is being deleted.";
    const statusRow = createVerticalRow("Status", statusLine, "Live status of the current deletion.");
    const btnDelete = createButton("Delete selected", { background: "#a1260d", borderColor: "#a1260d" });
    const runControlsRow = createVerticalRow("Run", btnDelete, "Sends your Shovel against every selected tile.");
    const modeCheckbox = document.createElement("input");
    modeCheckbox.type = "checkbox";
    modeCheckbox.checked = toggleMode.getMode() === "fixed";
    setStyles(modeCheckbox, { width: "16px", height: "16px", cursor: "pointer" });
    modeCheckbox.onchange = () => toggleMode.setMode(modeCheckbox.checked ? "fixed" : "draggable");
    const modeRow = createRow("Lock \u26CF\uFE0F button", modeCheckbox, "When unchecked, you can drag the button anywhere on screen.");
    const hotkeyPicker = createHotkeyPicker();
    const hotkeyRow = createRow("Open panel shortcut", hotkeyPicker, "Press this key anywhere to open or close the panel. Esc also closes it.");
    const keepSelectionCheckbox = document.createElement("input");
    keepSelectionCheckbox.type = "checkbox";
    keepSelectionCheckbox.checked = loadKeepSelectionOnClose();
    setStyles(keepSelectionCheckbox, { width: "16px", height: "16px", cursor: "pointer" });
    keepSelectionCheckbox.onchange = () => saveKeepSelectionOnClose(keepSelectionCheckbox.checked);
    const keepSelectionRow = createRow(
      "Keep tiles selected when closing",
      keepSelectionCheckbox,
      "When unchecked, closing the panel clears your current tile selection."
    );
    const versionInfo = setStyles(document.createElement("div"), {
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      gap: "4px"
    });
    const versionBadge = setStyles(document.createElement("div"), {
      fontSize: "11px",
      fontWeight: "700",
      padding: "3px 8px",
      borderRadius: "999px",
      border: "1px solid #2b3340",
      background: "#141b22",
      color: "#9aa7b4",
      cursor: "pointer"
    });
    versionBadge.textContent = `v${"0.0.52"}`;
    versionBadge.title = "Click to check for updates now";
    let hasUpdate = false;
    versionBadge.onclick = () => {
      if (hasUpdate) {
        pageWindow.open(UPDATE_SCRIPT_URL, "_blank", "noopener,noreferrer");
        return;
      }
      void checkForUpdates("0.0.52");
    };
    const githubLink = document.createElement("a");
    githubLink.href = REPO_URL;
    githubLink.target = "_blank";
    githubLink.rel = "noopener noreferrer";
    githubLink.textContent = "GitHub";
    setStyles(githubLink, {
      fontSize: "11px",
      fontWeight: "600",
      opacity: "0.7",
      textDecoration: "underline",
      color: "inherit"
    });
    versionInfo.append(versionBadge, githubLink);
    const versionRow = createRow("Version", versionInfo, "Auto-checks for updates hourly. Click the version badge to refresh now.");
    const renderVersionStatus = (result) => {
      const current = result?.current ?? "0.0.52";
      hasUpdate = result?.status === "update-available" || result?.status === "update-required";
      versionBadge.title = hasUpdate ? "Click to download the update" : "Click to check for updates now";
      if (!result || result.status === "checking") {
        versionBadge.textContent = `v${current} \xB7 Checking\u2026`;
        setStyles(versionBadge, { color: "#9aa7b4", borderColor: "#2b3340", background: "#141b22" });
        return;
      }
      if (result.status === "up-to-date") {
        versionBadge.textContent = `v${current} \xB7 Up to date`;
        setStyles(versionBadge, { color: "#3fb950", borderColor: "#2ea043", background: "#0f2417" });
      } else if (result.status === "update-available") {
        versionBadge.textContent = `v${current} \xB7 Update to v${result.latest}`;
        setStyles(versionBadge, { color: "#d29922", borderColor: "#9e6a03", background: "#2b2110" });
      } else if (result.status === "update-required") {
        versionBadge.textContent = `v${current} \xB7 Update required (v${result.latest})`;
        setStyles(versionBadge, { color: "#f85149", borderColor: "#da3633", background: "#2d1214" });
      } else {
        versionBadge.textContent = `v${current} \xB7 Check failed`;
        setStyles(versionBadge, { color: "#9aa7b4", borderColor: "#2b3340", background: "#141b22" });
      }
    };
    onVersionCheck(renderVersionStatus);
    const tabBar = setStyles(document.createElement("div"), {
      display: "flex",
      gap: "4px",
      padding: "3px",
      borderRadius: "8px",
      background: "#0f1318",
      border: "1px solid #2b3340"
    });
    const tabMainBtn = createButton("Main", { flex: "1" });
    const tabSettingsBtn = createButton("Settings", { flex: "1" });
    tabBar.append(tabMainBtn, tabSettingsBtn);
    const mainTab = setStyles(document.createElement("div"), { display: "flex", flexDirection: "column", gap: "8px" });
    mainTab.append(
      createSectionTitle("Selection"),
      summaryRow,
      selectionActionsRow,
      listRow,
      createSectionTitle("Deletion"),
      runControlsRow,
      statusRow
    );
    const settingsTab = setStyles(document.createElement("div"), { display: "none", flexDirection: "column", gap: "8px" });
    settingsTab.append(
      createSectionTitle("Settings"),
      modeRow,
      hotkeyRow,
      keepSelectionRow,
      createSectionTitle("Info"),
      versionRow
    );
    function setActiveTab(tab) {
      mainTab.style.display = tab === "main" ? "flex" : "none";
      settingsTab.style.display = tab === "settings" ? "flex" : "none";
      setStyles(tabMainBtn, { background: tab === "main" ? "#1f6feb" : "transparent", borderColor: tab === "main" ? "#1f6feb" : "#4446" });
      setStyles(tabSettingsBtn, { background: tab === "settings" ? "#1f6feb" : "transparent", borderColor: tab === "settings" ? "#1f6feb" : "#4446" });
    }
    tabMainBtn.onclick = () => setActiveTab("main");
    tabSettingsBtn.onclick = () => setActiveTab("settings");
    setActiveTab("main");
    panel.append(header, tabBar, mainTab, settingsTab);
    makeDraggable(panel, header, PANEL_POSITION_KEY);
    const setVisible = (v) => {
      panel.style.display = v ? "flex" : "none";
      if (v) restoreSavedPosition(panel, PANEL_POSITION_KEY);
      else if (!loadKeepSelectionOnClose()) clearSelection();
    };
    btnClose.onclick = () => setVisible(false);
    window.addEventListener("keydown", (e) => {
      const isCloseKey = e.key === "Escape" || e.key === "Delete" && e.shiftKey;
      if (!isCloseKey) return;
      if (panel.style.display === "none") return;
      setVisible(false);
    });
    installTileSelector();
    function refreshList() {
      list.innerHTML = "";
      const tiles = getSelectedTiles();
      if (tiles.length === 0) {
        const empty = document.createElement("div");
        empty.textContent = "No tiles selected.";
        empty.style.opacity = "0.8";
        list.appendChild(empty);
        return;
      }
      for (const tile of tiles) list.appendChild(renderTileRow(tile));
    }
    let deleteArmed = false;
    let deleteArmTimer = null;
    const defaultDeleteLabel = (count) => count > 0 ? `Delete ${count} tile${count === 1 ? "" : "s"}` : "Delete selected";
    const resetDeleteArm = () => {
      deleteArmed = false;
      if (deleteArmTimer !== null) {
        clearTimeout(deleteArmTimer);
        deleteArmTimer = null;
      }
      setStyles(btnDelete, { background: "#a1260d", borderColor: "#a1260d" });
      btnDelete.textContent = defaultDeleteLabel(getSelectedTiles().length);
    };
    function updateSummaryUI() {
      const count = getSelectedTiles().length;
      const shovel = hasShovel();
      const running = isDeletionRunning();
      summaryPill.textContent = count > 0 ? `${count} tile${count === 1 ? "" : "s"} selected` : "No tiles selected yet";
      shovelPill.textContent = shovel ? "Shovel: available" : "Shovel: not in inventory";
      shovelPill.style.color = shovel ? "#bbf7d0" : "#fecaca";
      btnDelete.disabled = count <= 0 || !shovel || running || isSelectionModeOn();
      btnClear.disabled = count <= 0 || running;
      if (running) btnDelete.textContent = "Deleting\u2026";
      else if (!deleteArmed) btnDelete.textContent = defaultDeleteLabel(count);
      btnSelectMode.disabled = running;
      btnSelectMode.textContent = isSelectionModeOn() ? "Selecting\u2026 (click to stop)" : "Select tiles";
      setStyles(btnSelectMode, isSelectionModeOn() ? { background: "#238636", borderColor: "#238636" } : { background: "#1f6feb", borderColor: "#1f6feb" });
    }
    function updateStatusUI() {
      statusLine.textContent = isDeletionRunning() ? "Deleting selected tiles\u2026" : "Idle - nothing is being deleted.";
    }
    refreshList();
    updateSummaryUI();
    updateStatusUI();
    onSelectionChange(() => {
      refreshList();
      resetDeleteArm();
      updateSummaryUI();
    });
    const statusPoll = window.setInterval(() => {
      if (panel.style.display === "none") return;
      updateSummaryUI();
    }, STATUS_POLL_MS);
    window.addEventListener("beforeunload", () => window.clearInterval(statusPoll));
    window.addEventListener("mgcrop:delete:progress", (event) => {
      const { done, total } = event.detail;
      statusLine.textContent = `Deleting ${done}/${total}\u2026`;
    });
    window.addEventListener("mgcrop:delete:done", () => {
      updateStatusUI();
      updateSummaryUI();
    });
    btnSelectMode.onclick = () => {
      if (isDeletionRunning()) return;
      if (!isFarmReady()) {
        statusLine.textContent = "Waiting for the farm to finish loading\u2026";
      }
      setSelectionMode(!isSelectionModeOn());
      updateSummaryUI();
    };
    btnClear.onclick = () => {
      clearSelection();
      resetDeleteArm();
    };
    btnDelete.onclick = async () => {
      if (!deleteArmed) {
        deleteArmed = true;
        btnDelete.textContent = "Click again to confirm";
        setStyles(btnDelete, { background: "#da3633", borderColor: "#da3633" });
        deleteArmTimer = window.setTimeout(resetDeleteArm, DELETE_CONFIRM_TIMEOUT_MS);
        return;
      }
      resetDeleteArm();
      const deletionPromise = deleteSelectedTiles();
      updateSummaryUI();
      updateStatusUI();
      await deletionPromise;
      updateSummaryUI();
      updateStatusUI();
    };
    return { panel, setVisible };
  }

  // src/ui/panel/index.ts
  var GATE_ID = "mgcrop-updategate";
  function buildUpdateGateBanner(result) {
    const banner = setStyles(document.createElement("div"), {
      position: "fixed",
      left: "50%",
      bottom: "16px",
      transform: "translateX(-50%)",
      zIndex: "999999",
      display: "flex",
      alignItems: "center",
      gap: "10px",
      padding: "10px 14px",
      border: "1px solid #da3633",
      borderRadius: "10px",
      background: "rgba(22,27,34,0.97)",
      boxShadow: "0 10px 30px rgba(0,0,0,0.45)",
      color: "#E7EEF7",
      fontFamily: "ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Arial",
      fontSize: "12px",
      maxWidth: "min(92vw, 460px)"
    });
    banner.id = GATE_ID;
    const text = document.createElement("div");
    text.textContent = `\u26A0\uFE0F Crop Deleter v${result.current} is disabled \u2014 major update to v${result.latest} required.`;
    setStyles(text, { lineHeight: "1.4" });
    const link = document.createElement("a");
    link.href = UPDATE_SCRIPT_URL;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = "Update \u2192";
    setStyles(link, {
      flexShrink: "0",
      fontWeight: "700",
      color: "#58a6ff",
      textDecoration: "underline",
      whiteSpace: "nowrap"
    });
    banner.append(text, link);
    return banner;
  }
  function mountNow() {
    if (document.getElementById(TOGGLE_ID)) return;
    let openToggle = () => {
    };
    const toggle = createToggleButton(() => openToggle());
    const { panel, setVisible } = createPanel({ setMode: toggle.setMode, getMode: toggle.getMode });
    let forceUpdateActive = false;
    openToggle = () => {
      if (forceUpdateActive) return;
      setVisible(panel.style.display === "none");
    };
    installOpenHotkeyListener(() => openToggle());
    document.body.appendChild(toggle.btn);
    document.body.appendChild(panel);
    onVersionCheck((result) => {
      forceUpdateActive = result.status === "update-required";
      toggle.btn.style.display = forceUpdateActive ? "none" : "flex";
      if (forceUpdateActive) setVisible(false);
      const existingBanner = document.getElementById(GATE_ID);
      if (forceUpdateActive) {
        if (!existingBanner) document.body.appendChild(buildUpdateGateBanner(result));
      } else {
        existingBanner?.remove();
      }
    });
  }
  function mountCropDeleterUI() {
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", mountNow, { once: true });
    } else {
      mountNow();
    }
    startPeriodicVersionCheck("0.0.52");
  }

  // src/main.ts
  (function() {
    "use strict";
    installPageWebSocketHook();
    installFarmSystemsCapture();
    mountCropDeleterUI();
  })();
})();
