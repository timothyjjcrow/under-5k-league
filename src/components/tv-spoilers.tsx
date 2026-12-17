"use client";

import { useSyncExternalStore, type ReactNode } from "react";
import { Button } from "@/components/ui";

const HIDE = "league.tv.hideScores";
function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  return () => window.removeEventListener("storage", onChange);
}
let temporary: boolean | undefined;
function scoresHidden() {
  if (temporary !== undefined) return temporary;
  try { return localStorage.getItem(HIDE) === "1"; } catch { return false; }
}

// Return a spoiler-safe snapshot on the server, including deep links.
export function useSpoilers() {
  const hidden = useSyncExternalStore(subscribe, scoresHidden, () => true);
  function toggle() {
    try {
      localStorage.setItem(HIDE, hidden ? "0" : "1");
      temporary = undefined;
    } catch { temporary = !hidden; }
    window.dispatchEvent(new Event("storage"));
  }
  return { hidden, toggle };
}

export function SpoilerToggle() {
  const { hidden, toggle } = useSpoilers();
  return (
    <Button variant="secondary" size="sm" className="min-h-11" aria-pressed={hidden} onClick={toggle}>
      {hidden ? "Show scores" : "Hide scores"}
    </Button>
  );
}

export function SpoilerGuard({ fallback = null, children }: { fallback?: ReactNode; children: ReactNode }) {
  return useSpoilers().hidden ? fallback : children;
}
