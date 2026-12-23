"use client";

import type { OverlayAppearance, OverlayWidget } from "@/lib/stream-overlay-page";

const select = "mt-1 block h-11 w-full min-w-0 rounded-lg border border-line bg-bg px-2 text-base text-fg sm:text-sm";

export function OverlayAppearanceControls({ widget, value, onChange }: {
  widget: OverlayWidget;
  value: OverlayAppearance;
  onChange: (options: OverlayAppearance) => void;
}) {
  return (
    <details className="text-sm">
      <summary className="cursor-pointer py-3 font-medium text-info">Customize overlay</summary>
      {widget !== "matchup" && (
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="min-w-0">
            Players to show
            <select className={select} value={value.side ?? "both"} onChange={(event) => {
              const side = event.target.value;
              onChange({ ...value, side: side === "home" || side === "away" ? side : "both" });
            }}>
              <option value="both">Both teams</option>
              <option value="home">Home team</option>
              <option value="away">Away team</option>
            </select>
          </label>
          <label className="min-w-0">
            Time per player
            <select className={select} value={value.seconds ?? 9}
              onChange={(event) => onChange({ ...value, seconds: Number(event.target.value) })}>
              {[5, 9, 15, 30, 60].map((seconds) => (
                <option key={seconds} value={seconds}>{seconds} seconds</option>
              ))}
            </select>
          </label>
        </div>
      )}
      {widget !== "players" && (
        <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" className="size-4 accent-accent" checked={value.notes ?? true}
            onChange={(event) => onChange({ ...value, notes: event.target.checked })} />
          Show matchup ticker
        </label>
      )}
      <p className="text-xs leading-relaxed text-muted">
        Preview your changes, then copy the updated link into OBS. These settings apply to this link only.
      </p>
    </details>
  );
}
