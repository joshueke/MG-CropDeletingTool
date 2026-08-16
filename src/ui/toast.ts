import { setStyles } from "./panel/dom";

const TOAST_ID = "mg-crop-deleter-toast";
let toastTimer = 0;

function ensureToast(): HTMLDivElement {
  let toast = document.getElementById(TOAST_ID) as HTMLDivElement | null;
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
    transition: "opacity .16s ease, transform .16s ease",
  } as any);
  document.documentElement.appendChild(toast);
  return toast;
}

export type ToastTone = "normal" | "success" | "error";

export function showToast(message: string, tone: ToastTone = "normal", duration = 2200): void {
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
