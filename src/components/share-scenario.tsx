"use client";

import { useState } from "react";
import { buttonClasses } from "@/components/ui";

export function ShareScenario({ path, caption, label = "Copy this scenario" }: { path: string; caption: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  const [manual, setManual] = useState("");
  async function copy() {
    const url = new URL(path, window.location.origin).href;
    const text = caption.length + url.length < 1990 ? caption + "\n" + url : url;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setManual("");
    } catch {
      setManual(text);
      setCopied(false);
    }
  }
  return (
    <div className="min-w-0">
      <button type="button" aria-live="polite" onClick={copy} className={buttonClasses("secondary", "sm")}>
        {copied ? "Copied for Discord" : "Copy for Discord"}
      </button>
      {manual && <label className="mt-2 block w-full text-sm">
        {label}
        <textarea readOnly value={manual} rows={4} onFocus={(e) => e.target.select()}
          className="mt-1 block w-full rounded-lg border border-line bg-surface-2 p-2 text-base" />
      </label>}
    </div>
  );
}
