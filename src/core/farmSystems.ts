import { pageWindow } from "../utils/page-context";

/**
 * Reaches into the game's own Pixi/engine systems to hit-test clicks against farm tiles and to
 * read the player's inventory, the same way garden-companion's plant-drag-move feature does.
 * Nothing here talks to the server - it only reads what the game already built.
 */

export interface FarmTileHit {
  x: number;
  y: number;
  globalIndex: number;
  userSlotIdx: number | null;
  localTileIndex: number | string;
  object: any | null;
}

type AnySystem = Record<string, any>;

const WRAPPED_FLAG = "__mgCropDeleterWrapped";
const TILE_SIZE = 256;
/** A system that never arrives must not cost the page permanently patched globals forever. */
const HOOK_RELEASE_TIMEOUT_MS = 60_000;
const ATOM_POLL_MS = 250;

const live = {
  tapToMove: null as AnySystem | null,
  tileSystem: null as AnySystem | null,
  worldTapRouter: null as AnySystem | null,
  inventoryItems: [] as any[],
  inventoryReady: false,
  ownUserSlotIdx: null as number | null,
  isInMyGarden: false,
  currentGardenTile: null as any,
};

let started = false;
const armedSystemFields = new Set<string>();
let hookReleaseTimer = 0;
let originalMapSet: typeof Map.prototype.set | undefined;
const originalDefineProperty = Object.defineProperty;

function disarmPrivateField(key: string): void {
  armedSystemFields.delete(key);
  try { delete (Object.prototype as any)[key]; } catch {}
}

function captureNamedSystem(system: AnySystem): void {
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

function capturePrivateSystem(target: any, key: string, value: any): void {
  if (key === "lastHoverGridX" && target?.name === "tapToMove") captureNamedSystem(target);
  else if (key === "tileViews" && target?.name === "tileObject" && value instanceof Map) captureNamedSystem(target);
  else if (key === "registeredClaimants" && target?.name === "worldTapRouter" && Array.isArray(value)) captureNamedSystem(target);
}

function installDefinePropertyCapture(): void {
  if ((Object.defineProperty as any)[WRAPPED_FLAG]) return;
  function watchedDefineProperty(this: any, target: any, key: any, descriptor: any) {
    const result = originalDefineProperty.call(this, target, key, descriptor);
    if (armedSystemFields.has(key)) capturePrivateSystem(target, key, descriptor?.value);
    return result;
  }
  (watchedDefineProperty as any)[WRAPPED_FLAG] = true;
  (Object as any).defineProperty = watchedDefineProperty;
}

function restoreDefinePropertyCapture(): void {
  if ((Object.defineProperty as any)?.[WRAPPED_FLAG]) (Object as any).defineProperty = originalDefineProperty;
}

function installSystemRegistryCapture(): void {
  const mapProto = Map.prototype as any;
  const originalSet = mapProto.set;
  if (typeof originalSet !== "function" || originalSet[WRAPPED_FLAG]) return;
  originalMapSet = originalSet;

  function watchedMapSet(this: any, key: any, value: any) {
    const result = originalSet.call(this, key, value);
    const system = value?.system;
    if (system?.name === key) captureNamedSystem(system);
    return result;
  }
  (watchedMapSet as any)[WRAPPED_FLAG] = true;
  mapProto.set = watchedMapSet;
}

function restoreSystemRegistryCapture(): void {
  const mapProto = Map.prototype as any;
  if (mapProto.set?.[WRAPPED_FLAG] && typeof originalMapSet === "function") mapProto.set = originalMapSet;
}

function releaseGlobalHooksIfIdle(): void {
  if (armedSystemFields.size === 0) restoreDefinePropertyCapture();
  if (live.tapToMove && live.tileSystem && live.worldTapRouter && hookReleaseTimer) {
    clearTimeout(hookReleaseTimer);
    hookReleaseTimer = 0;
  }
}

function scheduleHookRelease(): void {
  if (hookReleaseTimer) clearTimeout(hookReleaseTimer);
  hookReleaseTimer = pageWindow.setTimeout(() => {
    hookReleaseTimer = 0;
    for (const key of [...armedSystemFields]) disarmPrivateField(key);
    restoreDefinePropertyCapture();
    restoreSystemRegistryCapture();
  }, HOOK_RELEASE_TIMEOUT_MS);
}

function armPrivateSystemCapture(): void {
  installDefinePropertyCapture();
  installSystemRegistryCapture();
  scheduleHookRelease();
  for (const key of ["lastHoverGridX", "tileViews", "registeredClaimants"]) {
    if (armedSystemFields.has(key)) continue;
    armedSystemFields.add(key);
    originalDefineProperty.call(Object, Object.prototype, key, {
      configurable: true,
      get() { return undefined; },
      set(value) {
        originalDefineProperty.call(Object, this, key, {
          configurable: true, enumerable: true, writable: true, value,
        });
        capturePrivateSystem(this, key, value);
      },
    });
  }
}

function atomMap(): Map<any, any> | null {
  const cache = (pageWindow as any).jotaiAtomCache;
  if (cache instanceof Map) return cache;
  return cache?.cache ?? null;
}

function hookAtom(debugLabel: string, onValue: (value: any) => void): boolean {
  const map = atomMap();
  if (!map || typeof map.values !== "function") return false;
  for (const atom of map.values()) {
    if (atom?.debugLabel !== debugLabel || typeof atom.read !== "function") continue;
    const flag = `${WRAPPED_FLAG}:${debugLabel}`;
    if ((atom as any)[flag]) return true;

    const originalRead = atom.read;
    atom.read = function(get: any, ...args: any[]) {
      const value = originalRead.call(this, get, ...args);
      try { onValue(value); } catch {}
      return value;
    };
    (atom as any)[flag] = true;
    return true;
  }
  return false;
}

function refreshOwnUserSlot(): void {
  if (!live.isInMyGarden) return;
  const userSlotIdx = live.currentGardenTile?.userSlotIdx;
  if (userSlotIdx != null) live.ownUserSlotIdx = userSlotIdx;
}

function installAtomHooks(): boolean {
  const hooks: Array<[string, (value: any) => void]> = [
    ["myOptimisticInventoryItemsAtom", value => {
      if (Array.isArray(value)) { live.inventoryItems = value; live.inventoryReady = true; }
    }],
    ["myCurrentGardenTileAtom", value => { live.currentGardenTile = value; refreshOwnUserSlot(); }],
    ["isInMyGardenAtom", value => { live.isInMyGarden = value === true; refreshOwnUserSlot(); }],
  ];
  let installed = 0;
  for (const [label, handler] of hooks) if (hookAtom(label, handler)) installed++;
  return installed === hooks.length;
}

export function installFarmSystemsCapture(): void {
  if (started) return;
  started = true;
  armPrivateSystemCapture();
  const interval = pageWindow.setInterval(() => {
    if (installAtomHooks()) pageWindow.clearInterval(interval);
  }, ATOM_POLL_MS);
}

export function isFarmReady(): boolean {
  return !!(live.tapToMove?.renderer && live.tileSystem?.worldContainer && live.tileSystem?.map);
}

export function getOwnUserSlotIdx(): number | null {
  return live.ownUserSlotIdx;
}

export function isInventoryReady(): boolean {
  return live.inventoryReady;
}

export function hasShovel(): boolean {
  return live.inventoryItems.some(item =>
    item?.itemType === "Tool" && item?.toolId === "Shovel" && (item?.quantity ?? 1) > 0);
}

function clientToGameGlobal(clientX: number, clientY: number, canvas: Element): { x: number; y: number } | null {
  const renderer = live.worldTapRouter?.renderer ?? live.tapToMove?.renderer;
  if (!renderer || !(canvas instanceof HTMLElement)) return null;
  const rect = canvas.getBoundingClientRect();
  if (rect.width <= 0 || rect.height <= 0) return null;
  return {
    x: (clientX - rect.left) * renderer.screen.width / rect.width,
    y: (clientY - rect.top) * renderer.screen.height / rect.height,
  };
}

export function pointToFarmTile(clientX: number, clientY: number, canvas: Element): FarmTileHit | null {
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
    object: tileSystem.getTileDataAt?.({ x, y }) ?? null,
  };
}

/** Re-reads what is standing on a tile right now, so a stale selection can be caught before deleting. */
export function getLiveTileObject(x: number, y: number): any | null {
  const tileSystem = live.tileSystem;
  if (!tileSystem?.getTileDataAt) return null;
  try { return tileSystem.getTileDataAt({ x, y }) ?? null; } catch { return null; }
}

/** Our own DOM panels never draw on a canvas, but this stays defensive in case one ever does. */
export function isGameCanvas(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  return !!el && el.tagName === "CANVAS" && !el.closest?.("[data-mg-ui]");
}

export function createTileHighlightMarker(): AnySystem | null {
  const nativeMarker = live.tapToMove?.hoverMarker;
  const worldContainer = live.tileSystem?.worldContainer;
  if (!nativeMarker?.constructor || !worldContainer) return null;
  try {
    const marker = new nativeMarker.constructor();
    marker.eventMode = "none";
    marker.zIndex = 1_000_000;
    marker.roundRect(-128, -128, 256, 256, 16)
      .fill({ color: 0xef4444, alpha: 0.28 })
      .stroke({ color: 0x450a0a, width: 16, alpha: 0.55 });
    marker.roundRect(-128, -128, 256, 256, 16)
      .stroke({ color: 0xfca5a5, width: 8, alpha: 0.9 });
    worldContainer.addChild(marker);
    return marker;
  } catch {
    return null;
  }
}

export function positionTileHighlight(marker: AnySystem, x: number, y: number): void {
  marker.position.set(x * TILE_SIZE + TILE_SIZE / 2, y * TILE_SIZE + TILE_SIZE / 2);
}

export function destroyTileHighlight(marker: AnySystem | null): void {
  if (!marker) return;
  try { marker.destroy?.({ children: true }); }
  catch { try { marker.parent?.removeChild?.(marker); } catch {} }
}
