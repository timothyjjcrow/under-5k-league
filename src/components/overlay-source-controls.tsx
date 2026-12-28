"use client";

import { useMemo, useState } from "react";
import { useInteractive } from "@/components/use-interactive";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { OverlayAppearanceControls } from "@/components/overlay-appearance-controls";
import { Button, textLink } from "@/components/ui";
import type { ActionResult } from "@/lib/action-result";
import type { OverlaySource } from "@/lib/overlay-source";
import { PERMANENT_OVERLAY_WIDGETS, overlayPath, type OverlayAppearance } from "@/lib/stream-overlay-page";

type FormAction = (prev: ActionResult, data: FormData) => Promise<ActionResult>;

// Only layout preferences belong on the device. Never store a capability URL.
type Layout = { layout: string; appearance: OverlayAppearance };
const layoutKey = "ggd2l:studio-layout";
function loadLayout(): Layout | null {
  try {
    const saved = JSON.parse(localStorage.getItem(layoutKey) ?? "null");
    if (!PERMANENT_OVERLAY_WIDGETS.some(w => w.widget === saved?.layout)) return null;
    const { side, seconds, notes } = saved.appearance;
    return { layout: saved.layout, appearance: {
      side: side === "home" || side === "away" ? side : "both",
      seconds: [5, 9, 15, 30, 60].includes(seconds) ? seconds : 9,
      notes: notes !== false,
    } };
  } catch { return null; }
}

/**
 * Only rendered in the owner's private Studio. Keep the capability
 * in the fragment. Never pass it through an app link, toast, form or event.
 */
export function OverlaySourceControls({
  source,
  save,
  rotate,
}: {
  source: OverlaySource;
  save: FormAction;
  rotate: FormAction;
}) {
  const ready = useInteractive();
  const saved = useMemo(() => ready ? loadLayout() : null, [ready]);
  const [edited, setEdited] = useState<Layout | null>(null);
  const { layout, appearance } = edited ?? saved ?? { layout: "both", appearance: {} };
  const [result, setResult] = useState<{ path: string; fallback?: string } | null>(null);
  function change(next: Layout) {
    setResult(null);
    setEdited(next);
    try { localStorage.setItem(layoutKey, JSON.stringify(next)); } catch { /* use this tab only */ }
  }
  const { widget, width, height } = PERMANENT_OVERLAY_WIDGETS.find((w) => w.widget === layout)!;
  const path = overlayPath("channel", widget, appearance) + "#" + source.token;
  const preview = overlayPath("channel", widget, { ...appearance, preview: true }) + "#" + source.token;
  // Don't keep showing a copied state or a manual link after a rotation.
  const current = result?.path === path ? result : null;

  async function copy() {
    const url = window.location.origin + path;
    try {
      await navigator.clipboard.writeText(url);
      setResult({ path });
    } catch {
      setResult({ path, fallback: url });
    }
  }

  return (
    <details id="studio-obs" className="scroll-mt-32 rounded-lg border border-line bg-surface-2/40 text-sm">
      <summary className="cursor-pointer rounded-lg px-3 py-3 font-semibold">
        Permanent OBS overlay
      </summary>
      <div className="space-y-3 border-t border-line-soft p-3">
        <p className="text-xs leading-relaxed text-muted">
          Add a Browser source in OBS. Paste your private link and set the width and height below.
          Keep this link off stream.
        </p>
        <label className="block space-y-1">
          <span className="block font-medium">Layout</span>
          <select
            value={layout}
            disabled={!ready}
            onChange={(event) => change({ layout: event.target.value, appearance })}
            className="h-11 w-full min-w-0 rounded-lg border border-line bg-bg px-2 text-base sm:text-sm"
          >
            {PERMANENT_OVERLAY_WIDGETS.map((w) => (
              <option key={w.widget} value={w.widget}>{w.label}</option>
            ))}
          </select>
        </label>
        <p className="text-xs tabular-nums text-muted" aria-live="polite">
          Width {width} × Height {height} px
        </p>
        <OverlayAppearanceControls widget={widget} value={appearance} onChange={(next) => change({ layout, appearance: next })} />
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button type="button" size="sm" onClick={copy}>Copy OBS link</Button>
          <a href={preview} target="_blank" rel="noreferrer" className={textLink("inline-flex min-h-11 items-center")}>
            Preview
          </a>
        </div>
        {current?.fallback ? (
          <details>
            <summary className="cursor-pointer py-2 text-sm text-info">Clipboard blocked. Reveal private link</summary>
            <label className="block space-y-1 text-xs text-muted">
              Select and copy your private link
              <input
                readOnly
                value={current.fallback}
                onFocus={(event) => event.currentTarget.select()}
                onClick={(event) => event.currentTarget.select()}
                className="block h-11 w-full min-w-0 rounded-lg border border-line bg-bg px-2 text-base text-fg"
              />
            </label>
          </details>
        ) : (
          <p role="status" className="text-xs text-success empty:hidden">{current ? "OBS link copied." : ""}</p>
        )}
        <p className="text-xs leading-relaxed text-muted">
          Choose <b>Share this match</b> under Go live. OBS checks for a new match
          every 10 seconds and clears the overlay when you stop sharing.
          To swap sides, right-click the OBS source → <b>Interact</b> → press <kbd>S</kbd>.
          A new match starts with the home team on the left.
        </p>
        <ActionForm key={source.delaySeconds} action={save} className="flex flex-wrap items-end gap-2 border-t border-line-soft pt-3">
          <label className="min-w-0 flex-1 basis-32 space-y-1">
            <span className="block text-xs font-medium">Delay in seconds</span>
            <input
              type="number" inputMode="numeric" name="delaySeconds"
              required min={0} max={600} step={1}
              defaultValue={source.delaySeconds}
              aria-describedby="obs-delay-note"
              className="block h-10 w-full rounded-lg border border-line bg-bg px-2 text-base tabular-nums sm:h-8 sm:text-sm"
            />
          </label>
          <SubmitButton size="sm" variant="secondary">Save delay</SubmitButton>
          <p id="obs-delay-note" className="basis-full text-xs leading-relaxed text-muted">
            Set 0 to 600 seconds. The overlay waits this long on first load, after a switch and
            when you change the delay. Your OBS link stays the same.
          </p>
        </ActionForm>
        <ActionForm action={rotate} className="border-t border-line-soft pt-2">
          <p className="text-xs leading-relaxed text-muted">If your link was shared, replace it and update OBS.</p>
          <SubmitButton
            size="sm" variant="ghost"
            confirm="Replace your private OBS link? Every old layout link will stop working. Copy the new link into OBS."
          >
            Replace link
          </SubmitButton>
        </ActionForm>
      </div>
    </details>
  );
}
