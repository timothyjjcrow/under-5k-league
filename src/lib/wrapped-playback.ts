import { escapeDiscordText } from "./discord-escape";
import { wrappedPath, type WrappedStory } from "./wrapped";

export const WRAPPED_DWELL_MS = 10_000;

export type Playback = { index: number; mode: "auto" | "play" | "pause" };
export type PlaybackAction =
  | { type: "jump"; to: number }
  | { type: "tick"; from: number }
  | { type: "toggle"; reduced: boolean }
  | { type: "pause" };

/** An unfurled moment stays put until the viewer chooses to move on. */
export function startPlayback(index: number, count: number, pinned = false): Playback {
  const at = Number.isInteger(index) && index >= 0 && index < count ? index : 0;
  return { index: at, mode: at || pinned ? "pause" : "auto" };
}

export function wantsPlayback(state: Playback, count: number, reduced: boolean) {
  return state.index < count - 1 && (state.mode === "play" || (state.mode === "auto" && !reduced));
}

/** Manual exploration pauses autoplay. Never let an old timer advance a
 * new selection, and stop on the last slide until an explicit replay. */
export function controlPlayback(state: Playback, action: PlaybackAction, count: number): Playback {
  switch (action.type) {
    case "jump":
      return { index: Math.max(0, Math.min(count - 1, action.to)), mode: "pause" };
    case "pause":
      return state.mode === "pause" ? state : { ...state, mode: "pause" };
    case "toggle":
      if (state.index >= count - 1) return { index: 0, mode: "play" };
      return { ...state, mode: wantsPlayback(state, count, action.reduced) ? "pause" : "play" };
    case "tick":
      if (action.from !== state.index || state.mode === "pause" || state.index >= count - 1) return state;
      return { ...state, index: state.index + 1 };
  }
}

/** Keep vertical scrolling and small taps out of the player controls. */
export function swipeStep(dx: number, dy: number): number {
  if (Math.abs(dx) < 44 || Math.abs(dx) < Math.abs(dy) * 1.5) return 0;
  return dx < 0 ? 1 : -1;
}

export function wrappedCopy(story: WrappedStory, index: number, id: string, season: string, origin: string) {
  const slide = story.slides[index];
  const title = "**" + escapeDiscordText(story.player, 72) + "** · " +
    escapeDiscordText(story.season, 80) + (story.finished ? " Wrapped" : " so far");
  const context = slide.kind === "pubs" || slide.kind === "inhouse"
    ? escapeDiscordText(slide.eyebrow, 60) + " · " : "";
  const caption = context + escapeDiscordText(slide.headline, 100) + " · " +
    escapeDiscordText(slide.stat, 60) + " " + escapeDiscordText(slide.unit, 60);
  const url = new URL(wrappedPath(id, season, slide.slug), origin).href;
  return [title, caption, url].join("\n");
}
