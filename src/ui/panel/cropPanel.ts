import { hasShovel, isFarmReady } from "../../core/farmSystems";
import {
  getSelectedTiles,
  clearSelection,
  removeTile,
  isSelectionModeOn,
  setSelectionMode,
  onSelectionChange,
  installTileSelector,
} from "../../services/tileSelector";
import { deleteSelectedTiles, isDeletionRunning } from "../../services/cropDeleter";
import { humanize } from "../../utils/format";
import { setStyles } from "./dom";
import { makeDraggable, restoreSavedPosition } from "./dragPosition";
import { createRow, createVerticalRow, createSectionTitle } from "./panelRows";
import { createButton } from "./button";
import { createHotkeyPicker } from "./hotkey";
import type { ToggleMode } from "./toggleButton";
import type { SelectedTile } from "../../services/tileSelector";
import { checkForUpdates, onVersionCheck, REPO_URL, UPDATE_SCRIPT_URL, type VersionCheckResult } from "../../services/versionCheck";
import { pageWindow } from "../../utils/page-context";

const PANEL_ID = "mgcrop-panel";
const PANEL_POSITION_KEY = "mgCropDeleter.panelPosition.v1";
const LIST_ID = "mgcrop-list";
const KEEP_SELECTION_ON_CLOSE_KEY = "mgCropDeleter.keepSelectionOnClose.v1";

const DELETE_CONFIRM_TIMEOUT_MS = 3000;
const STATUS_POLL_MS = 500;

declare const __MG_VERSION__: string;

export interface ToggleModeControl { setMode: (mode: ToggleMode) => void; getMode: () => ToggleMode }

type PanelTab = "main" | "settings";

function loadKeepSelectionOnClose(): boolean {
  try {
    const stored = localStorage.getItem(KEEP_SELECTION_ON_CLOSE_KEY);
    if (stored !== null) return stored === "1";
  } catch {}
  return true;
}

function saveKeepSelectionOnClose(value: boolean): void {
  try { localStorage.setItem(KEEP_SELECTION_ON_CLOSE_KEY, value ? "1" : "0"); } catch {}
}

function renderTileRow(tile: SelectedTile): HTMLElement {
  const row = setStyles(document.createElement("div"), {
    display: "grid",
    gridTemplateColumns: "1fr auto",
    alignItems: "center",
    gap: "6px",
    padding: "4px 6px",
    borderBottom: "1px dashed #2d333b",
  });

  const label = document.createElement("div");
  const name = tile.species ? humanize(tile.species) : tile.objectType ? humanize(tile.objectType) : "Unknown object";
  label.textContent = `${name} · tile ${tile.localTileIndex}`;
  setStyles(label, {
    fontSize: "12px",
    fontWeight: "600",
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  });

  const remove = createButton("Remove", { background: "transparent" });
  remove.onclick = () => removeTile(tile.localTileIndex);

  row.append(label, remove);
  return row;
}

export function createPanel(toggleMode: ToggleModeControl): { panel: HTMLDivElement; setVisible: (v: boolean) => void } {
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
    color: "#E7EEF7",
  } as any);

  const header = setStyles(document.createElement("div"), {
    display: "flex", alignItems: "center", justifyContent: "space-between",
  });
  const titleCol = document.createElement("div");
  const title = document.createElement("div");
  title.textContent = "⛏️ Crop deleter";
  setStyles(title, { fontWeight: "700", fontSize: "13px" });
  const subtitle = document.createElement("div");
  subtitle.textContent = "Select tiles in your garden, then clear them with your Shovel.";
  setStyles(subtitle, { fontSize: "11px", opacity: "0.6", marginTop: "2px" });
  titleCol.append(title, subtitle);
  const btnClose = createButton("×", {
    padding: "0 6px",
    lineHeight: "18px",
    fontSize: "14px",
    background: "transparent",
    border: "1px solid transparent",
  });
  btnClose.title = "Close";
  btnClose.setAttribute("aria-label", "Close panel");
  header.append(titleCol, btnClose);

  // --- Selection ---
  const summaryPill = setStyles(document.createElement("div"), {
    padding: "3px 8px",
    borderRadius: "999px",
    border: "1px solid #2b3340",
    background: "#141b22",
    fontSize: "11px",
    fontWeight: "600",
    color: "#dbe7ff",
  });
  summaryPill.textContent = "No tiles selected yet";
  const shovelPill = setStyles(document.createElement("div"), {
    fontSize: "11px",
    fontWeight: "600",
    opacity: "0.85",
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
    "While selection mode is on, click planted tiles in your garden to add or remove them.",
  );

  const list = setStyles(document.createElement("div"), {
    width: "100%",
    minHeight: "24px",
    maxHeight: "22vh",
    overflow: "auto",
    padding: "4px",
    border: "1px dashed #39424c",
    borderRadius: "8px",
    background: "rgba(15,19,24,0.84)",
  });
  list.id = LIST_ID;
  const listRow = createVerticalRow("Selected tiles", list, undefined, { stretch: true });

  // --- Deletion ---
  const statusLine = setStyles(document.createElement("div"), {
    fontSize: "11px", fontWeight: "600", opacity: "0.85",
  });
  statusLine.textContent = "Idle - nothing is being deleted.";
  const statusRow = createVerticalRow("Status", statusLine, "Live status of the current deletion.");

  const btnDelete = createButton("Delete selected", { background: "#a1260d", borderColor: "#a1260d" });
  const runControlsRow = createVerticalRow("Run", btnDelete, "Sends your Shovel against every selected tile.");

  // --- Settings ---
  const modeCheckbox = document.createElement("input");
  modeCheckbox.type = "checkbox";
  modeCheckbox.checked = toggleMode.getMode() === "fixed";
  setStyles(modeCheckbox, { width: "16px", height: "16px", cursor: "pointer" });
  modeCheckbox.onchange = () => toggleMode.setMode(modeCheckbox.checked ? "fixed" : "draggable");
  const modeRow = createRow("Lock ⛏️ button", modeCheckbox, "When unchecked, you can drag the button anywhere on screen.");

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
    "When unchecked, closing the panel clears your current tile selection.",
  );

  // --- Info ---
  const versionInfo = setStyles(document.createElement("div"), {
    display: "flex", flexDirection: "column", alignItems: "flex-end", gap: "4px",
  });
  const versionBadge = setStyles(document.createElement("div"), {
    fontSize: "11px", fontWeight: "700", padding: "3px 8px", borderRadius: "999px",
    border: "1px solid #2b3340", background: "#141b22", color: "#9aa7b4", cursor: "pointer",
  });
  versionBadge.textContent = `v${__MG_VERSION__}`;
  versionBadge.title = "Click to check for updates now";

  let hasUpdate = false;
  versionBadge.onclick = () => {
    if (hasUpdate) {
      pageWindow.open(UPDATE_SCRIPT_URL, "_blank", "noopener,noreferrer");
      return;
    }
    void checkForUpdates(__MG_VERSION__);
  };

  const githubLink = document.createElement("a");
  githubLink.href = REPO_URL;
  githubLink.target = "_blank";
  githubLink.rel = "noopener noreferrer";
  githubLink.textContent = "GitHub";
  setStyles(githubLink, {
    fontSize: "11px", fontWeight: "600", opacity: "0.7", textDecoration: "underline", color: "inherit",
  } as any);

  versionInfo.append(versionBadge, githubLink);
  const versionRow = createRow("Version", versionInfo, "Auto-checks for updates hourly. Click the version badge to refresh now.");

  const renderVersionStatus = (result: VersionCheckResult | null) => {
    const current = result?.current ?? __MG_VERSION__;
    hasUpdate = result?.status === "update-available" || result?.status === "update-required";
    versionBadge.title = hasUpdate ? "Click to download the update" : "Click to check for updates now";

    if (!result || result.status === "checking") {
      versionBadge.textContent = `v${current} · Checking…`;
      setStyles(versionBadge, { color: "#9aa7b4", borderColor: "#2b3340", background: "#141b22" });
      return;
    }
    if (result.status === "up-to-date") {
      versionBadge.textContent = `v${current} · Up to date`;
      setStyles(versionBadge, { color: "#3fb950", borderColor: "#2ea043", background: "#0f2417" });
    } else if (result.status === "update-available") {
      versionBadge.textContent = `v${current} · Update to v${result.latest}`;
      setStyles(versionBadge, { color: "#d29922", borderColor: "#9e6a03", background: "#2b2110" });
    } else if (result.status === "update-required") {
      versionBadge.textContent = `v${current} · Update required (v${result.latest})`;
      setStyles(versionBadge, { color: "#f85149", borderColor: "#da3633", background: "#2d1214" });
    } else {
      versionBadge.textContent = `v${current} · Check failed`;
      setStyles(versionBadge, { color: "#9aa7b4", borderColor: "#2b3340", background: "#141b22" });
    }
  };
  onVersionCheck(renderVersionStatus);

  // --- Tabs ---
  const tabBar = setStyles(document.createElement("div"), {
    display: "flex", gap: "4px", padding: "3px", borderRadius: "8px",
    background: "#0f1318", border: "1px solid #2b3340",
  });
  const tabMainBtn = createButton("Main", { flex: "1" });
  const tabSettingsBtn = createButton("Settings", { flex: "1" });
  tabBar.append(tabMainBtn, tabSettingsBtn);

  const mainTab = setStyles(document.createElement("div"), { display: "flex", flexDirection: "column", gap: "8px" });
  mainTab.append(
    createSectionTitle("Selection"), summaryRow, selectionActionsRow, listRow,
    createSectionTitle("Deletion"), runControlsRow, statusRow,
  );

  const settingsTab = setStyles(document.createElement("div"), { display: "none", flexDirection: "column", gap: "8px" });
  settingsTab.append(
    createSectionTitle("Settings"), modeRow, hotkeyRow, keepSelectionRow,
    createSectionTitle("Info"), versionRow,
  );

  function setActiveTab(tab: PanelTab): void {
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

  const setVisible = (v: boolean) => {
    panel.style.display = v ? "flex" : "none";
    if (v) restoreSavedPosition(panel, PANEL_POSITION_KEY);
    else if (!loadKeepSelectionOnClose()) clearSelection();
  };
  btnClose.onclick = () => setVisible(false);

  window.addEventListener("keydown", (e) => {
    const isCloseKey = e.key === "Escape" || (e.key === "Delete" && e.shiftKey);
    if (!isCloseKey) return;
    if (panel.style.display === "none") return;
    setVisible(false);
  });

  installTileSelector();

  function refreshList(): void {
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
  let deleteArmTimer: number | null = null;
  const defaultDeleteLabel = (count: number) => (count > 0 ? `Delete ${count} tile${count === 1 ? "" : "s"}` : "Delete selected");
  const resetDeleteArm = () => {
    deleteArmed = false;
    if (deleteArmTimer !== null) { clearTimeout(deleteArmTimer); deleteArmTimer = null; }
    setStyles(btnDelete, { background: "#a1260d", borderColor: "#a1260d" });
    btnDelete.textContent = defaultDeleteLabel(getSelectedTiles().length);
  };

  function updateSummaryUI(): void {
    const count = getSelectedTiles().length;
    const shovel = hasShovel();
    const running = isDeletionRunning();

    summaryPill.textContent = count > 0 ? `${count} tile${count === 1 ? "" : "s"} selected` : "No tiles selected yet";
    shovelPill.textContent = shovel ? "Shovel: available" : "Shovel: not in inventory";
    shovelPill.style.color = shovel ? "#bbf7d0" : "#fecaca";

    btnDelete.disabled = count <= 0 || !shovel || running || isSelectionModeOn();
    btnClear.disabled = count <= 0 || running;
    if (running) btnDelete.textContent = "Deleting…";
    else if (!deleteArmed) btnDelete.textContent = defaultDeleteLabel(count);

    btnSelectMode.disabled = running;
    btnSelectMode.textContent = isSelectionModeOn() ? "Selecting… (click to stop)" : "Select tiles";
    setStyles(btnSelectMode, isSelectionModeOn()
      ? { background: "#238636", borderColor: "#238636" }
      : { background: "#1f6feb", borderColor: "#1f6feb" });
  }

  function updateStatusUI(): void {
    statusLine.textContent = isDeletionRunning() ? "Deleting selected tiles…" : "Idle - nothing is being deleted.";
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

  window.addEventListener("mgcrop:delete:progress", ((event: CustomEvent) => {
    const { done, total } = event.detail;
    statusLine.textContent = `Deleting ${done}/${total}…`;
  }) as EventListener);
  window.addEventListener("mgcrop:delete:done", () => {
    updateStatusUI();
    updateSummaryUI();
  });

  btnSelectMode.onclick = () => {
    if (isDeletionRunning()) return;
    if (!isFarmReady()) {
      statusLine.textContent = "Waiting for the farm to finish loading…";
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
