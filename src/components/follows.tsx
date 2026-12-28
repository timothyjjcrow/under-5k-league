"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from "react";
import { importFollows, quickFollow } from "@/app/actions/follows";
import { pushToast } from "@/components/toaster";
import { followedKinds, followsFromOldPins, parseFollowedIds, toggleFollowed, type FollowedIds, type FollowedKind } from "@/lib/followed-ids";

// One list per browser: the account's follows when signed in (kept here so a
// page can show them before the bell answers), this device's when signed out.
// A storage error must never block a page, or drop a just-made change.
const DEVICE = "ggd2l:follows:device";
const EMPTY = JSON.stringify(parseFollowedIds(null));
const temporary = new Map<string, string>();
const listeners = new Set<() => void>();
const Viewer = createContext<string | null>(null);
let pending = 0;
let changedAt = 0;

const storageKey = (viewerId: string | null) => viewerId ? "ggd2l:follows:" + viewerId : DEVICE;

function read(key: string): string | null {
  const kept = temporary.get(key);
  if (kept != null) return kept;
  try {
    const saved = window.localStorage.getItem(key);
    if (saved !== null || key !== DEVICE) return saved;
    // First visit since pins became follows. The old keys are left alone.
    const old = followsFromOldPins(Object.keys(window.localStorage).sort()
      .map(name => [name, window.localStorage.getItem(name)] as const));
    const next = JSON.stringify(old);
    temporary.set(key, next);
    return next;
  } catch {
    return key === DEVICE ? EMPTY : null;
  }
}

function write(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value);
    temporary.delete(key);
  } catch {
    temporary.set(key, value);
  }
  // Storage events fire only in other tabs.
  for (const notify of listeners) notify();
}

/** The account's follows as the server just read them, unless a newer tap is on its way. */
export function syncFollows(viewerId: string, followed: FollowedIds, readAt: number) {
  if (pending || readAt < changedAt) return;
  const value = JSON.stringify(followed);
  if (read(storageKey(viewerId)) !== value) write(storageKey(viewerId), value);
}

export function FollowsProvider({ viewerId, children }: { viewerId: string | null; children: ReactNode }) {
  useEffect(() => {
    if (!viewerId) return;
    // Follows made while signed out join the account once, without alerts.
    const device = parseFollowedIds(read(DEVICE));
    if (!followedKinds.some(kind => device[kind].length)) return;
    pending++;
    importFollows(viewerId, device).then(result => {
      if (!result) return;
      write(DEVICE, EMPTY);
      write(storageKey(viewerId), JSON.stringify(result));
    }, () => { /* Kept on the device; the next page load tries again. */ }).finally(() => {
      pending--;
      changedAt = Date.now();
    });
  }, [viewerId]);
  return <Viewer.Provider value={viewerId}>{children}</Viewer.Provider>;
}

const serverSnapshot = () => undefined;

/** Ids of one kind this visitor follows, and the one-tap follow for lists. */
export function useFollows(kind: FollowedKind) {
  const viewerId = useContext(Viewer);
  const key = storageKey(viewerId);
  const subscribe = useCallback((notify: () => void) => {
    const changed = (event: StorageEvent) => {
      if (event.key === key || event.key === null) {
        temporary.delete(key);
        notify();
      }
    };
    window.addEventListener("storage", changed);
    listeners.add(notify);
    return () => {
      window.removeEventListener("storage", changed);
      listeners.delete(notify);
    };
  }, [key]);
  const raw = useSyncExternalStore<string | null | undefined>(subscribe, () => read(key), serverSnapshot);
  const followed = useMemo(() => parseFollowedIds(raw)[kind], [raw, kind]);

  /** Returns whether the visitor follows it now. */
  const toggle = useCallback((id: string, name: string): boolean => {
    // Read on click so two fast changes cannot overwrite one another.
    const current = parseFollowedIds(read(key));
    const on = !current[kind].includes(id);
    if (!on && current.alerts.includes(id) &&
      !window.confirm(`Unfollow ${name}? You'll stop getting its alerts.`)) return true;
    write(key, JSON.stringify(toggleFollowed(current, kind, id)));
    if (!viewerId) return on;
    pending++;
    changedAt = Date.now();
    quickFollow({ viewerId, kind, id, on }).catch(() => ({
      ok: false as const, message: `Couldn’t confirm the change to ${name}. Refresh to check.`,
    })).then(result => {
      if (result.ok) return;
      const latest = parseFollowedIds(read(key));
      if (latest[kind].includes(id) === on) write(key, JSON.stringify(toggleFollowed(latest, kind, id)));
      pushToast("error", result.message);
    }).finally(() => {
      pending--;
      changedAt = Date.now();
    });
    return on;
  }, [key, kind, viewerId]);
  return {
    followed, toggle, signedIn: viewerId !== null,
    /** The browser has taken over the page. */
    ready: raw !== undefined,
    /** The list is loaded: an account's is, once the bell has answered on this browser. */
    known: raw !== undefined && raw !== null,
  };
}
