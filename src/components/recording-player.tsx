"use client";

import { createContext, useContext, useId, useState, type ReactNode } from "react";
import { useTvPlayer } from "./tv-player";

type Recording = { id: string; source: string; video: string } | null;
type Selection = [Recording, (next: Recording) => void];
const ActiveRecording = createContext<Selection | null>(null);

// Starting a clip or a replay replaces the previous recording. Browsing the
// library, changing filters or opening another angle never stops live TV.
export function RecordingGroup({ children }: { children: ReactNode }) {
  const selection = useState<Recording>(null);
  return <ActiveRecording.Provider value={selection}>{children}</ActiveRecording.Provider>;
}

export function useRecording(video: string) {
  const id = useId();
  const tv = useTvPlayer();
  const local = useState<Recording>(null);
  const group = useContext(ActiveRecording);
  const [recording, set] = group ?? local;
  const source = recording?.id === id && recording.video === video ? recording.source : undefined;
  function play(src: string) {
    // An isolated clip submission preview keeps the ongoing match.
    if (group) tv?.stop();
    set({ id, source: src, video });
  }
  return { source, play, close: () => set(null) };
}
