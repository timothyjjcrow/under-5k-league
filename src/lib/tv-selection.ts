import type { MatchStream } from "./match-stream";
import { twitchPlayerUrl } from "./broadcast";

export type TvStream = MatchStream & { url: string; label: string };
export type Screen = { id: string; src: string };
export const MAX_SCREENS = 4;
export const TV_PLANS_PATH = "/watch?plans=mine#tv-schedule";

// A streamer may switch series without going offline. Never silently follow
// them onto a different match, or accept a login as authority to load a frame.
export function screenId({ login, match }: MatchStream) {
  return match.id + "/" + login;
}

export function multiviewPath(screens: Screen[]) {
  const query = new URLSearchParams();
  for (const { id } of screens.slice(0, MAX_SCREENS)) query.append("view", id);
  return "/watch?" + query;
}

// Shared screens carry a match and login, never a player URL. Resolve against
// this league's live listings again on each refresh, in the sender's order.
export function sharedView(view: string | string[] | undefined, live: TvStream[]) {
  const ids = typeof view === "string" ? [view] : view;
  if (!ids?.length || ids.length > MAX_SCREENS) return [];
  return Array.from(new Set(ids)).flatMap((id) => {
    const stream = live.find((s) => screenId(s) === id);
    return stream ? [stream] : [];
  });
}

export function playingScreens(screens: Screen[], live: TvStream[]) {
  return screens.flatMap((screen) => {
    const stream = live.find((s) => screenId(s) === screen.id);
    return stream ? [{ ...screen, stream }] : [];
  });
}

// Freeze the URL (including initial mute state) at click time. Reassigning
// it during a score update or when closing another screen reloads Twitch.
export function tune(screens: Screen[], stream: TvStream, hostname: string, add: boolean): Screen[] {
  const id = screenId(stream);
  if (add && (screens.length >= MAX_SCREENS || screens.some((s) => s.id === id))) return screens;
  const src = twitchPlayerUrl(stream.login, hostname, add && screens.length > 0);
  return [...(add ? screens : []), { id, src }];
}

// Replace one tile without reassigning the other iframe URLs. The viewer
// may have unmuted any of them, so a new channel always starts muted.
export function replaceScreen(screens: Screen[], previous: string, stream: TvStream, host: string): Screen[] {
  const id = screenId(stream);
  if (screens.some(s => s.id === id) || !screens.some(s => s.id === previous)) return screens;
  return screens.map(s => s.id === previous ? { id, src: twitchPlayerUrl(stream.login, host, true) } : s);
}

export function channelGroups(streams: TvStream[], requested?: string) {
  const ordered = streams.slice();
  const index = ordered.findIndex((s) => s.login === requested);
  if (index > 0) ordered.unshift(...ordered.splice(index, 1));
  const groups = new Map<string, TvStream[]>();
  for (const s of ordered) {
    const members = groups.get(s.match.id);
    if (members) members.push(s);
    else groups.set(s.match.id, [s]);
  }
  return Array.from(groups.values());
}
