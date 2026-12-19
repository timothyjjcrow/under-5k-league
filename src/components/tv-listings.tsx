"use client";

import { useSyncExternalStore } from "react";
import type { TvListing } from "@/lib/tv-discovery";

// The existing site heartbeat is the sole producer. A stable snapshot
// avoids rerendering every badge when only a score or the cursor changed.
let current: readonly TvListing[] | null = null;
const listeners = new Set<() => void>();
type Observer = (listings: readonly TvListing[]) => void;
const observers = new Set<(rows: readonly TvListing[], startedAt: number) => void>();

// Off-guide playback needs the next complete observation, even if all
// badges are unchanged. Ignore pings already in flight at subscription.
export function observeTvListings(observe: Observer) {
  const since = performance.now();
  const listener = (rows: readonly TvListing[], startedAt: number) => {
    if (startedAt >= since) observe(rows);
  };
  observers.add(listener);
  return () => { observers.delete(listener); };
}
function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function publishTvListings(next: readonly TvListing[], startedAt = performance.now()) {
  for (const observe of observers) observe(next, startedAt);
  if (current?.length === next.length && current.every((row, i) =>
    row.login === next[i].login && row.userId === next[i].userId && row.matchId === next[i].matchId)) return;
  current = next;
  for (const notify of listeners) notify();
}

export function useTvListings() {
  return useSyncExternalStore(subscribe, () => current, () => null);
}

// One small CSS rule instead of a client component and subscription on
// every avatar in the player directory, team rosters and match box scores.
export function LivePlayerRings({ listings }: { listings: readonly TvListing[] }) {
  const selectors = listings.flatMap(({ userId }) => {
    if (!userId || !/^[a-zA-Z0-9_-]{1,128}$/.test(userId)) return [];
    return [
      '[data-player-avatar="' + userId + '"]',
      'a[href="/players/' + userId + '"] [data-player-avatar]',
      'a[href^="/players/' + userId + '?"] [data-player-avatar]',
    ];
  });
  if (!selectors.length) return null;
  return <style>{selectors.join(",") + "{outline:2px solid var(--color-danger-soft);outline-offset:1px}"}</style>;
}
