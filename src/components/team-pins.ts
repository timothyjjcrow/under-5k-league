"use client";

import { useCallback, useMemo, useSyncExternalStore } from "react";

// Pins are a browser preference, scoped to one league origin and season.
// A storage error must never block the directory, or drop a just-made change.
const temporary = new Map<string, string>();
const listeners = new Set<() => void>();

export function parseTeamPins(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return [];
    return Array.from(new Set(value.filter(
      (id): id is string => typeof id === "string" && id.trim().length > 0,
    )));
  } catch {
    return [];
  }
}

function read(key: string) {
  const fallback = temporary.get(key);
  if (fallback != null) return fallback;
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

const serverSnapshot = () => undefined;

export function useTeamPins(seasonId: string): {
  pinned: string[];
  togglePin: (teamId: string) => void;
} {
  return useSeasonPins(`ggd2l:team-pins:${seasonId}`);
}

export function usePlayerPins(seasonId: string) {
  return useSeasonPins(`ggd2l:player-pins:${seasonId}`);
}

// Channels can broadcast outside the season. Keep these local favorites
// independent of account follows and their notification preferences.
export function useChannelPins() {
  return useSeasonPins("ggd2l:tv-channels");
}

function useSeasonPins(key: string) {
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
  const pinned = useMemo(() => parseTeamPins(raw ?? null), [raw]);
  const togglePin = useCallback((teamId: string) => {
    // Read on click so two fast changes cannot overwrite one another.
    const current = parseTeamPins(read(key));
    const next = current.includes(teamId)
      ? current.filter((id) => id !== teamId)
      : [...current, teamId];
    const serialized = JSON.stringify(next);
    try {
      if (next.length) window.localStorage.setItem(key, serialized);
      else window.localStorage.removeItem(key);
      temporary.delete(key);
    } catch {
      temporary.set(key, serialized);
    }
    // Storage events fire only in other tabs.
    for (const notify of listeners) notify();
  }, [key]);
  return { pinned, togglePin, ready: raw !== undefined };
}
