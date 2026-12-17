"use client";

import { useEffect, useRef, useState } from "react";
import { Card, buttonClasses } from "@/components/ui";

type PreviewProps = { src: string; filename: string; alt: string; path: string; caption: string };

/** The browser and Discord request the very same PNG. A native download
 * keeps it usable without JS and avoids rendering a second image. */
export function CareerCardPreview({ src, filename, alt, path, caption }: PreviewProps) {
  const ref = useRef<HTMLImageElement>(null);
  const [broken, setBroken] = useState(false);
  const [manual, setManual] = useState("");
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    const img = ref.current;
    if (img?.complete && !img.naturalWidth) img.decode().catch(() => setBroken(true));
  }, []);

  async function copy() {
    const text = caption + "\n" + new URL(path, window.location.origin).href;
    try {
      await navigator.clipboard.writeText(text);
      setManual("");
      setCopied(true);
    } catch {
      setCopied(false);
      setManual(text);
    }
  }

  return (
    <Card id="career-card" className="min-w-0 scroll-mt-28 overflow-hidden self-start">
      {broken ? (
        <div className="space-y-2 p-4 text-sm [overflow-wrap:anywhere]" role="status">
          <p className="font-medium">{alt}</p>
          <p className="text-muted">The image couldn’t load. You can still share the link.</p>
        </div>
      ) : (
        <a href={src} target="_blank" rel="noopener noreferrer" title="Open full-size card"
          className="block cursor-zoom-in focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent">
          <span className="sr-only">Open full-size card in a new tab. </span>
          {/* eslint-disable-next-line @next/next/no-img-element -- preview the actual full-resolution download */}
          <img src={src} ref={ref} data-career-preview alt={alt} loading="lazy" width={1200} height={630}
            onError={() => setBroken(true)} className="block h-auto w-full bg-surface-2" />
        </a>
      )}
      <div className="flex flex-wrap gap-2 border-t border-line-soft p-3">
        {broken
          ? <button type="button" onClick={() => setBroken(false)} className={buttonClasses("secondary")}>Retry image</button>
          : <a href={src} data-career-download download={filename}
              className={buttonClasses("secondary", "md", "grow")}>Download PNG</a>}
        <button type="button" data-career-copy aria-live="polite" onClick={copy}
          className={buttonClasses("accent", "md", "grow")}>{copied ? "Copied for Discord" : "Copy for Discord"}</button>
        {manual && <label className="w-full text-sm">Copy this for Discord
          <textarea readOnly rows={4} value={manual} onFocus={e => e.target.select()}
            className="mt-1 block w-full rounded-lg border border-line bg-surface-2 p-2 text-base" />
        </label>}
      </div>
    </Card>
  );
}
