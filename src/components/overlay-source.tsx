"use client";

import { useRef, useState, type CSSProperties } from "react";
import { overlayPath, OVERLAY_WIDGETS, type OverlayWidget } from "@/lib/stream-overlay-page";
import { readGameCapture } from "@/app/overlay/scorebug";
import styles from "./overlay-picker.module.css";

export type SourceOptions = Omit<NonNullable<Parameters<typeof overlayPath>[2]>, "preview">;
export const scenes = ["starting", "break", "ending", "recap"];
const corners = ["corner", "mini", "strip", "bug", "seal"];

export function OverlaySource({ matchId, widget, settings, active }: {
  matchId: string;
  widget: OverlayWidget;
  settings: SourceOptions;
  active: boolean;
}) {
  const { label, width, height } = OVERLAY_WIDGETS.find(w => w.widget === widget)!;
  const [result, setResult] = useState<{ path: string; manual?: string } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const sample = useRef<HTMLDivElement>(null);
  const [capture, setCapture] = useState(false);
  const [error, setError] = useState("");
  const [zoom, setZoom] = useState(false);

  async function loadCapture(file?: File) {
    if (!file) return;
    const image = await readGameCapture(file);
    if (typeof image === "string") {
      setError(image);
      return;
    }
    setError("");
    sample.current?.replaceChildren(image);
    setCapture(true);
    setZoom(false);
  }

  const path = overlayPath(matchId, widget, settings);
  const copied = result?.path === path && !result.manual;
  const manual = result?.path === path && result.manual;
  const changed = result && !result.manual && result.path !== path;
  const preview = overlayPath(matchId, widget, { ...settings, preview: true });
  const embedded = path + (path.includes("?") ? "&" : "?") + "embed=1";
  const game = widget === "hud" || widget === "frame";
  const scene = scenes.includes(widget);
  const corner = corners.includes(widget);

  async function copy() {
    const url = location.origin + path;
    try {
      await navigator.clipboard.writeText(url);
      setResult({ path });
    } catch {
      setResult({ path, manual: url });
    }
  }

  return (
    <div className={styles.output}>
      <div className={styles.exportRow}>
        <div>
          <strong>OBS Browser source</strong>
          <div className={styles.size}>Width <b>{width}</b> × Height <b>{height}</b></div>
        </div>
        <button type="button" className={styles.copy} onClick={copy} data-copied={!!copied}>
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            {copied ? <path d="M4 12l5 5L20 6" /> : <><rect x="8" y="8" width="13" height="13" rx="2"/><path d="M15 5v-2H3v12h2"/></>}
          </svg>
          {copied ? "Link copied" : "Copy OBS link"}
        </button>
      </div>
      <div role="status" className={styles.instructions}>
        {manual ? <label>Clipboard blocked. Select and copy this OBS link.
          <input type="text" aria-label="OBS link" value={manual} readOnly onFocus={e => e.currentTarget.select()} onClick={e => e.currentTarget.select()} />
        </label> : changed ? <strong>Your settings changed. Copy the new link and replace the URL in OBS.</strong> :
          <>{copied && <strong>Copied. </strong>}In OBS, choose <b>Sources → + → Browser</b>. Paste the link and use this size.</>}
      </div>
      <div className={styles.preview} data-widget={widget} data-zoom={zoom} data-art={game ? "game" : scene ? "scene" : "transparent"}>
        {game && <div ref={sample} className={styles.sample} />}
        {game && !capture && <div className={styles.guide} aria-hidden="true">
          <i /><span>0</span><time>0:00</time><span>0</span><i />
        </div>}
        {/* Render one real, read-only OBS view. Unmount on close so collapsed
            panels never poll. Changing the URL replaces the frame, keeping
            temporary choices out of the browser's Back history. */}
        {active && matchId !== "channel" && <iframe key={embedded} title={label + " preview"} src={embedded}
          inert tabIndex={-1} referrerPolicy="no-referrer"
          className={styles.drawing}
          style={{
            aspectRatio: width + "/" + height,
            "--size": game || scene ? "100%" : corner ? "min(80%, " + width + "px)" : "92%",
          } as CSSProperties}
        />}
        {!game && !scene && <span className={styles.hint}>Transparent background</span>}
      </div>
      <div className={styles.previewTools}>
        {game && <>
          <input hidden ref={fileInput} type="file" accept="image/png,image/jpeg,image/webp" aria-label="Game screenshot" onChange={event => {
            void loadCapture(event.target.files?.[0]);
            event.target.value = "";
          }} />
          <button type="button" onClick={() => {
            if (capture) {
              sample.current?.replaceChildren();
              setCapture(false);
              setZoom(false);
            } else fileInput.current?.click();
          }}>{capture ? "Remove screenshot" : "Try your screenshot"}</button>
          {widget === "hud" && <button type="button" aria-pressed={zoom} onClick={() => setZoom(!zoom)}>
            {zoom ? "Reset zoom" : "Zoom in"}
          </button>}
        </>}
        <a className={styles.expand} href={preview} aria-label={"Preview: " + label} target="_blank" rel="noreferrer">
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <path d="M4 10V4h6m4 0h6v6M4 14v6h6m4 0h6v-6" />
          </svg>
          Full preview
        </a>
      </div>
      {error && <p role="alert" className="text-danger-soft">{error}</p>}
    </div>
  );
}
