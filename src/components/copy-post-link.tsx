"use client";

import { useState } from "react";
import { textLink } from "@/components/ui";

export function CopyPostLink({ path, title, label = "Copy link" }: { path: string; title: string; label?: string }) {
  const [fallback, setFallback] = useState("");
  const [copied, setCopied] = useState(false);
  async function copy() {
    const url = new URL(path, window.location.origin).href;
    try {
      await navigator.clipboard.writeText(url);
      setFallback("");
      setCopied(true);
    } catch {
      setFallback(url);
      setCopied(false);
    }
  }
  return (
    <div className="min-w-0 text-sm">
      <button type="button" className={textLink("min-h-11")} aria-label={`Copy link to “${title}”`} onClick={copy}>
        <span role="status">{copied ? "Link copied" : label}</span>
      </button>
      {fallback ? (
        <label className="block space-y-1 text-sm text-muted">
          Select and copy this link
          <input readOnly onFocus={(e) => e.target.select()} className="block min-h-11 w-full rounded-md border border-line bg-bg px-2" value={fallback} />
        </label>
      ) : null}
    </div>
  );
}
