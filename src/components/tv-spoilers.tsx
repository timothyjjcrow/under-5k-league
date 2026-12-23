"use client";

import { createContext, useContext, useSyncExternalStore, type ReactNode } from "react";
import { Button } from "@/components/ui";

// Both choices are local to this browser and never weaken follow preferences.
// Share one listener per preference across the cards in a long schedule.
function preference(key: string) {
  const listeners = new Set<() => void>();
  let temporary: boolean | undefined;
  let current: boolean;
  function read() {
    if (temporary !== undefined) return temporary;
    try { return localStorage.getItem(key) === "1"; } catch { return false; }
  }
  function refresh() {
    current = read();
    listeners.forEach(listener => listener());
  }
  function storage(event: StorageEvent) {
    if (!event.key || event.key === key) refresh();
  }
  function subscribe(listener: () => void) {
    if (!listeners.size) {
      current = read();
      window.addEventListener("storage", storage);
    }
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
      if (!listeners.size) window.removeEventListener("storage", storage);
    };
  }
  function set(hidden: boolean) {
    try {
      localStorage.setItem(key, hidden ? "1" : "0");
      temporary = undefined;
    } catch { temporary = hidden; }
    refresh();
  }
  return { subscribe, set, snapshot: () => listeners.size ? current : read() };
}

const site = preference("league.hideResults");
const tv = preference("league.tv.hideScores");
const HideUntilHydrated = createContext(false);

// The site layout opts into masking direct links before the preference is
// known. Keep this policy constant. Each streamed Suspense boundary needs
// its own server snapshot, even after the header has hydrated.
export function SiteResultsProvider({ children }: { children: ReactNode }) {
  return <HideUntilHydrated.Provider value>{children}</HideUntilHydrated.Provider>;
}

export function useHideResults() {
  const initial = useContext(HideUntilHydrated);
  return useSyncExternalStore(site.subscribe, site.snapshot, () => initial);
}

type GuardProps = { fallback?: ReactNode; children: ReactNode };

export function SiteResult({ fallback = null, children }: GuardProps) {
  return useHideResults() ? fallback : children;
}

export function SiteSpoilerToggle() {
  const hidden = useHideResults();
  return (
    <Button variant="secondary" size="sm" className="min-h-11" aria-pressed={hidden}
      onClick={() => site.set(!hidden)}>
      {hidden ? "Show results sitewide" : "Hide results sitewide"}
    </Button>
  );
}

export function SiteResultsNotice() {
  // Don't advertise a preference before the browser has confirmed it.
  const hidden = useSyncExternalStore(site.subscribe, site.snapshot, () => false);
  if (!hidden) return null;
  return (
    <aside aria-label="Spoiler protection"
      className="flex flex-wrap items-center justify-center gap-x-3 border-b border-accent/20 bg-accent/5 px-3 text-sm">
      <span>Match results hidden</span>
      <button type="button" className="min-h-11 font-semibold text-accent hover:underline focus-visible:outline-accent"
        onClick={() => site.set(false)}>Reveal results</button>
    </aside>
  );
}

export function useSpoilers() {
  const sitewide = useHideResults();
  const hidden = useSyncExternalStore(tv.subscribe, tv.snapshot, () => true);
  function toggle() {
    if (sitewide) site.set(false);
    tv.set(sitewide ? false : !hidden);
  }
  return { hidden: sitewide || hidden, sitewide, toggle };
}

export function SpoilerToggle() {
  const { hidden, sitewide, toggle } = useSpoilers();
  if (sitewide) return null;
  return (
    <Button variant="secondary" size="sm" className="min-h-11" aria-pressed={hidden} onClick={toggle}>
      {hidden ? "Show scores" : "Hide scores"}
    </Button>
  );
}

export function SpoilerGuard({ fallback = null, children }: GuardProps) {
  return useSpoilers().hidden ? fallback : children;
}
