"use client";

import { createContext, lazy, Suspense, useCallback, useContext, useState, type ReactNode } from "react";
import { playingScreens, screenId, tune, type Screen, type TvStream } from "@/lib/tv-selection";

const Stage = lazy(() => import("./tv-stage"));

export type Viewing = {
  streams: TvStream[];
  screens: Screen[];
  serial: number;
  ended?: TvStream;
};
export type Update = (fn: (current: Viewing) => Viewing) => void;
type Viewer = {
  screens: Screen[];
  ended?: TvStream;
  watch: (stream: TvStream | TvStream[], streams: TvStream[], add?: boolean) => void;
  refresh: (streams: TvStream[]) => void;
  stop: () => void;
  dismissEnded: () => void;
};
const ViewerContext = createContext<Viewer | null>(null);

export function useTvPlayer() {
  return useContext(ViewerContext);
}

const empty: Viewing = { streams: [], screens: [], serial: 0 };

export function refreshViewing(prev: Viewing, streams: TvStream[]): Viewing {
  if ((!prev.screens.length && !prev.ended) || prev.streams === streams) return prev;
  const active = playingScreens(prev.screens, streams);
  const missing = prev.screens.find(s => !active.some(item => item.id === s.id));
  const ended = missing ? prev.streams.find(s => screenId(s) === missing.id) : prev.ended;
  return { ...prev, streams, screens: active.map(({ id, src, slot }) => ({ id, src, slot })), ended };
}

// The player lives above the changing page segment. Keyed Twitch frames
// stay mounted across soft navigations, score updates and layout changes.
// No player UI, third-party code or network timer loads on other routes.
export function TvPlayerProvider({ children }: { children: ReactNode }) {
  const [session, set] = useState<Viewing>(empty);
  const refresh = useCallback((streams: TvStream[]) => set(prev => refreshViewing(prev, streams)), []);
  function watch(selected: TvStream | TvStream[], streams: TvStream[], add = false) {
    const host = window.location.hostname;
    set(prev => ({
      streams, serial: prev.serial + 1,
      screens: Array.isArray(selected)
        ? selected.reduce<Screen[]>((screens, s) => tune(screens, s, host, true), [])
        : tune(prev.screens, selected, host, add),
    }));
  }
  const stop = useCallback(() => set(empty), []);
  const dismissEnded = () => set(prev => ({ ...prev, ended: undefined }));
  const value = { screens: session.screens, ended: session.ended, refresh, watch, stop, dismissEnded };
  return (
    <ViewerContext.Provider value={value}>
      {(session.screens.length > 0 || session.ended) && (
        <Suspense fallback={<p role="status">Opening the player…</p>}>
          <Stage session={session} update={set} stop={stop} />
        </Suspense>
      )}
      {children}
    </ViewerContext.Provider>
  );
}
