import { pageWindow } from "../utils/page-context";
import {
  pointToFarmTile,
  isGameCanvas,
  getOwnUserSlotIdx,
  createTileHighlightMarker,
  positionTileHighlight,
  destroyTileHighlight,
} from "../core/farmSystems";
import type { FarmTileHit } from "../core/farmSystems";
import { showToast } from "../ui/toast";
import { isForceUpdateRequired } from "./versionCheck";

/** Tiles the player has picked to hand the Shovel, kept until deleted or cleared. */
export interface SelectedTile {
  localTileIndex: number | string;
  x: number;
  y: number;
  species: string | null;
  objectType: string | null;
}

type Listener = () => void;

const selected = new Map<string, SelectedTile>();
const markers = new Map<string, any>();
const listeners = new Set<Listener>();
let selectionMode = false;
let installed = false;

function key(localTileIndex: number | string): string {
  return String(localTileIndex);
}

function notify(): void {
  for (const listener of listeners) {
    try { listener(); } catch {}
  }
}

export function onSelectionChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function isSelectionModeOn(): boolean {
  return selectionMode;
}

export function setSelectionMode(enabled: boolean): void {
  if (enabled && isForceUpdateRequired()) {
    showToast("A major update is required before this mod can run. Please update from GitHub.", "error");
    return;
  }
  if (selectionMode === enabled) return;
  selectionMode = enabled;
  notify();
}

export function getSelectedTiles(): SelectedTile[] {
  return Array.from(selected.values()).sort((a, b) =>
    String(a.localTileIndex).localeCompare(String(b.localTileIndex), undefined, { numeric: true }));
}

export function selectionCount(): number {
  return selected.size;
}

function addTileMarker(tile: SelectedTile): void {
  const k = key(tile.localTileIndex);
  if (markers.has(k)) return;
  const marker = createTileHighlightMarker();
  if (!marker) return;
  positionTileHighlight(marker, tile.x, tile.y);
  markers.set(k, marker);
}

function removeTileMarker(localTileIndex: number | string): void {
  const k = key(localTileIndex);
  const marker = markers.get(k);
  if (!marker) return;
  destroyTileHighlight(marker);
  markers.delete(k);
}

export function removeTile(localTileIndex: number | string): void {
  const k = key(localTileIndex);
  if (!selected.has(k)) return;
  selected.delete(k);
  removeTileMarker(localTileIndex);
  notify();
}

export function clearSelection(): void {
  for (const marker of markers.values()) destroyTileHighlight(marker);
  markers.clear();
  if (selected.size === 0) return;
  selected.clear();
  notify();
}

/** The Shovel can't remove pet eggs planted on a tile - they must hatch or be picked up instead. */
function isEggObject(object: any): boolean {
  return typeof object?.objectType === "string" && /egg/i.test(object.objectType);
}

function toggleTileAt(hit: FarmTileHit): void {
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

  const tile: SelectedTile = {
    localTileIndex: hit.localTileIndex,
    x: hit.x,
    y: hit.y,
    species: hit.object?.species ?? null,
    objectType: hit.object?.objectType ?? null,
  };
  selected.set(k, tile);
  addTileMarker(tile);
  notify();
}

function onPointerDown(event: PointerEvent): void {
  if (!selectionMode || event.button !== 0 || !event.isPrimary || !isGameCanvas(event.target)) return;
  const hit = pointToFarmTile(event.clientX, event.clientY, event.target as Element);
  if (!hit) return;
  event.preventDefault();
  event.stopPropagation();
  toggleTileAt(hit);
}

export function installTileSelector(): void {
  if (installed) return;
  installed = true;
  pageWindow.document.addEventListener("pointerdown", onPointerDown, true);
}
