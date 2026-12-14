"use client";

import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";

type ToastType = "success" | "error" | "info";
type Toast = { id: number; type: ToastType; message: string };

let counter = 0;

/** Fire a toast from anywhere on the client (including ActionForm results). */
export function pushToast(type: ToastType, message: string) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(
    new CustomEvent("ld2l-toast", { detail: { type, message } }),
  );
}

export function Toaster() {
  const [toasts, setToasts] = useState<Toast[]>([]);

  useEffect(() => {
    function onToast(e: Event) {
      const { type, message } = (e as CustomEvent).detail as {
        type: ToastType;
        message: string;
      };
      const id = ++counter;
      // Repeated submissions refresh the same notice. Keep distinct errors
      // visible even if another action succeeds immediately afterwards.
      setToasts((t) => [
        ...t.filter(item => item.type !== type || item.message !== message),
        { id, type, message },
      ]);
      setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 5000);
    }
    window.addEventListener("ld2l-toast", onToast);
    return () => window.removeEventListener("ld2l-toast", onToast);
  }, []);

  function dismiss(id: number) {
    setToasts((t) => t.filter((x) => x.id !== id));
  }

  return (
    <div className="league-toasts pointer-events-none fixed right-4 z-50 flex w-[min(92vw,22rem)] flex-col gap-2">
      {toasts.map((t) => (
        <div
          key={t.id}
          role={t.type === "error" ? "alert" : "status"}
          className={cn(
            "toast-in pointer-events-auto flex items-start gap-2.5 rounded-lg border bg-surface px-3.5 py-2.5 text-sm shadow-lg",
            t.type === "success" && "max-sm:[&:has(~[role=status])]:hidden",
            t.type === "error"
              ? "border-danger/55 text-danger-soft"
              : t.type === "success"
                ? "border-success/55 text-success"
                : "border-info/55 text-info",
          )}
        >
          <ToastIcon type={t.type} />
          <span className="min-w-0 flex-1 pt-px text-fg [overflow-wrap:anywhere]">{t.message}</span>
          <button
            type="button"
            aria-label="Dismiss"
            onClick={() => dismiss(t.id)}
            className="-my-2 -mr-2 grid size-9 shrink-0 place-items-center rounded opacity-80 transition-opacity hover:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-current"
          >
            <svg width={14} height={14} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" aria-hidden>
              <path d="M6 6l12 12M18 6 6 18" />
            </svg>
          </button>
        </div>
      ))}
    </div>
  );
}

function ToastIcon({ type }: { type: ToastType }) {
  const common = {
    width: 18,
    height: 18,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 2,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    className: "mt-px shrink-0",
    "aria-hidden": true,
  };
  if (type === "success") {
    return (
      <svg {...common}>
        <circle cx={12} cy={12} r={9} />
        <path d="m8.5 12 2.5 2.5 4.5-5" />
      </svg>
    );
  }
  if (type === "error") {
    return (
      <svg {...common}>
        <circle cx={12} cy={12} r={9} />
        <path d="M12 8v5M12 16h.01" />
      </svg>
    );
  }
  return (
    <svg {...common}>
      <circle cx={12} cy={12} r={9} />
      <path d="M12 11v5M12 8h.01" />
    </svg>
  );
}
