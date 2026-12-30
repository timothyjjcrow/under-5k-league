import { useSyncExternalStore } from "react";

const reduce = "(prefers-reduced-motion: reduce)";

function motionAllowed() {
  const connection = (
    navigator as Navigator & {
      connection?: { saveData?: boolean; effectiveType?: string };
    }
  ).connection;
  return (
    !window.matchMedia(reduce).matches &&
    !connection?.saveData &&
    !/(^|-)2g$/.test(connection?.effectiveType ?? "")
  );
}
function subscribe(refresh: () => void) {
  const media = window.matchMedia(reduce);
  media.addEventListener("change", refresh);
  return () => media.removeEventListener("change", refresh);
}
const still = () => false;

/** Whether page artwork may move: never on the server's first paint, for
 * someone who asked for less motion, or on a saved or very slow connection. */
export function useArtMotion() {
  return useSyncExternalStore(subscribe, motionAllowed, still);
}

/** How long a page's art has been playing, so it carries on from the same
 * moment when the player comes back in this tab. */
export type ArtClock = { time: number; light: number };
const clocks = new Map<string, ArtClock>();
const key = (place: string) => "ggd2l:scenery:" + place;

export function artClock(place: string, light = 0): ArtClock {
  const running = clocks.get(place);
  if (running) return running;
  let clock: ArtClock = { time: 0, light };
  try {
    const value = sessionStorage.getItem(key(place));
    const saved = value && JSON.parse(value);
    if (
      saved &&
      Number.isFinite(saved.time) &&
      saved.time >= 0 &&
      saved.time <= Number.MAX_SAFE_INTEGER / 1000 &&
      Number.isFinite(saved.light) &&
      saved.light >= 0 &&
      saved.light <= 1
    )
      clock = { time: saved.time, light: saved.light };
  } catch {
    // A new tab, unavailable storage or a damaged entry starts at the opening frame.
  }
  clocks.set(place, clock);
  return clock;
}

/** Saved only when leaving the art. Hidden time never advances it. */
export function rememberArtClock(place: string) {
  try {
    sessionStorage.setItem(key(place), JSON.stringify(clocks.get(place)));
  } catch {
    // In-memory clocks still work for the lifetime of this document.
  }
}
