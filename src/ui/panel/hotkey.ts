import { createButton } from "./button";

const OPEN_HOTKEY_STORAGE_KEY = "mgCropDeleter.openHotkey.v1";
export const DEFAULT_OPEN_HOTKEY = "Shift+Delete";

const MODIFIER_KEYS = new Set(["Shift", "Control", "Alt", "Meta"]);

const KEY_LABELS: Record<string, string> = {
  Delete: "Del / Canc",
  Backspace: "Backspace",
  Escape: "Esc",
  " ": "Space",
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
};

function labelForKey(key: string): string {
  return KEY_LABELS[key] ?? (key.length === 1 ? key.toUpperCase() : key);
}

/** Hotkeys are stored as "Shift+Key" or plain "Key" - only Shift is supported as a modifier. */
function parseHotkey(combo: string): { shift: boolean; key: string } {
  if (combo.startsWith("Shift+")) return { shift: true, key: combo.slice("Shift+".length) };
  return { shift: false, key: combo };
}

function formatHotkey(shift: boolean, key: string): string {
  return shift ? `Shift+${key}` : key;
}

function labelForCombo(combo: string): string {
  const { shift, key } = parseHotkey(combo);
  const keyLabel = labelForKey(key);
  return shift ? `Shift+${keyLabel}` : keyLabel;
}

export function loadOpenHotkey(): string {
  try {
    const stored = localStorage.getItem(OPEN_HOTKEY_STORAGE_KEY);
    if (stored) return stored;
  } catch {}
  return DEFAULT_OPEN_HOTKEY;
}

function saveOpenHotkey(key: string): void {
  try { localStorage.setItem(OPEN_HOTKEY_STORAGE_KEY, key); } catch {}
}

function isEditableTarget(el: Element | null): boolean {
  if (!el) return false;
  const tag = (el as HTMLElement).tagName?.toLowerCase();
  return tag === "input" || tag === "textarea" || tag === "select" || (el as HTMLElement).isContentEditable === true;
}

export function installOpenHotkeyListener(onTrigger: () => void): () => void {
  const handler = (e: KeyboardEvent) => {
    if (isEditableTarget(document.activeElement)) return;
    const { shift, key } = parseHotkey(loadOpenHotkey());
    if (e.key !== key || e.shiftKey !== shift) return;
    e.preventDefault();
    onTrigger();
  };
  window.addEventListener("keydown", handler, { capture: true });
  return () => window.removeEventListener("keydown", handler, { capture: true } as any);
}

export function createHotkeyPicker(): HTMLButtonElement {
  const btn = createButton(labelForCombo(loadOpenHotkey()), { minWidth: "84px" });
  btn.title = "Click, then press the key (optionally with Shift) you want to use.";

  let removeCapture: (() => void) | null = null;
  const stopCapturing = () => {
    removeCapture?.();
    removeCapture = null;
    btn.textContent = labelForCombo(loadOpenHotkey());
  };

  btn.onclick = () => {
    if (removeCapture) return;
    btn.textContent = "Press a key…";

    const onKeyDown = (e: KeyboardEvent) => {
      if (MODIFIER_KEYS.has(e.key)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      // Plain Escape (no Shift) is the escape hatch that cancels rebinding; Shift+Escape binds normally.
      if (e.key === "Escape" && !e.shiftKey) { stopCapturing(); return; }
      saveOpenHotkey(formatHotkey(e.shiftKey, e.key));
      stopCapturing();
    };
    window.addEventListener("keydown", onKeyDown, { capture: true });
    removeCapture = () => window.removeEventListener("keydown", onKeyDown, { capture: true } as any);
  };

  return btn;
}
