import { sendToGame } from "../core/sendToGame";
import { hasShovel, getLiveTileObject } from "../core/farmSystems";
import { getSelectedTiles, clearSelection } from "./tileSelector";
import type { SelectedTile } from "./tileSelector";
import { showToast } from "../ui/toast";
import { isForceUpdateRequired } from "./versionCheck";

/** Paced so a large selection does not flood the room socket with removals at once. */
const DELETE_DELAY_MS = 150;
/** How often to re-check a tile while waiting for the server to confirm it was cleared. */
const CONFIRM_POLL_MS = 150;
/** A RemoveGardenObject that hasn't cleared the tile by then is treated as unconfirmed, not retried. */
const CONFIRM_TIMEOUT_MS = 4000;

let busy = false;

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

export function isDeletionRunning(): boolean {
  return busy;
}

/**
 * A tile can change between the moment it is selected and the moment the batch actually runs
 * (harvested, regrown into another species, replaced by something else). Re-reading it live
 * catches that drift instead of shovelling whatever now happens to be standing there.
 */
function tileStillMatchesSelection(tile: SelectedTile): boolean {
  const live = getLiveTileObject(tile.x, tile.y);
  if (!live) return false;
  return (live.species ?? null) === tile.species && (live.objectType ?? null) === tile.objectType;
}

/** Confirms the server actually cleared the tile, rather than assuming the send succeeded. */
async function waitForTileCleared(tile: SelectedTile, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!getLiveTileObject(tile.x, tile.y)) return true;
    await sleep(CONFIRM_POLL_MS);
  }
  return !getLiveTileObject(tile.x, tile.y);
}

export async function deleteSelectedTiles(): Promise<void> {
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
        } catch {}

        if (sent && (await waitForTileCleared(tile, CONFIRM_TIMEOUT_MS))) deleted++;
        else unconfirmed++;
      } else {
        skipped++;
      }
      done++;
      window.dispatchEvent(new CustomEvent("mgcrop:delete:progress", { detail: { done, total: tiles.length, deleted, skipped, unconfirmed } }));
      if (done < tiles.length) await sleep(DELETE_DELAY_MS);
    }

    const plural = tiles.length === 1 ? "" : "s";
    const notes: string[] = [];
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
