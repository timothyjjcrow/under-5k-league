"use client";

import { useState } from "react";
import { pushToast } from "@/components/toaster";
import { buttonClasses, textLink } from "@/components/ui";
import { OVERLAY_WIDGETS, overlayPath, type OverlayWidget } from "@/lib/stream-overlay-page";

export function OverlaySource({
  matchId,
  widget,
  description,
  settings = {},
}: {
  matchId: string;
  widget: OverlayWidget;
  description: string;
  settings?: Omit<NonNullable<Parameters<typeof overlayPath>[2]>, "preview">;
}) {
  const { label, width, height } = OVERLAY_WIDGETS.find((w) => w.widget === widget)!;
  const [manualLink, setManualLink] = useState("");
  const path = overlayPath(matchId, widget, settings);
  const copy = async () => {
    const url = window.location.origin + path;
    try {
      await navigator.clipboard.writeText(url);
      setManualLink("");
      pushToast("success", `Copied the ${label.toLowerCase()} link`);
    } catch {
      setManualLink(url);
      pushToast("error", "Clipboard unavailable. Select and copy the source link below.");
    }
  };
  return (
    <li className="flex flex-col py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <span className="font-semibold text-fg">{label}</span>
        <span className="text-xs tabular-nums">{width} × {height}</span>
      </div>
      <p className="mt-1 mb-3 grow text-xs leading-relaxed">{description}</p>
      <div className="flex items-center gap-4">
        <button type="button" aria-label={`Copy link: ${label}`}
          className={buttonClasses(widget === "frame" || widget === "break" ? "accent" : "secondary", "sm")}
          onClick={copy}>
          Copy link
        </button>
        <a href={overlayPath(matchId, widget, { ...settings, preview: true })}
          target="_blank" rel="noreferrer" className={textLink("text-sm")}>
          Preview<span className="sr-only">: {label}</span>
        </a>
      </div>
      {manualLink.endsWith(path) && (
        <input aria-label={`${label} source link`} readOnly value={manualLink} onFocus={(e) => e.target.select()}
          className="mt-1.5 h-10 w-full min-w-0 rounded-md border border-line bg-surface px-2 text-sm text-fg" />
      )}
    </li>
  );
}
