import type { MatchStream, PlayerStream } from "./match-stream";
import { twitchPlayerUrl } from "./broadcast";

export type TvStream = (MatchStream | (PlayerStream & { match: null })) & { url: string; label: string };
export type Screen = { id: string; src: string };
export const MAX_SCREENS = 4;

// A caster can switch to another series or back to pubs without going
// offline. A different listing needs a new click, even on the same channel.
export function screenId(stream: TvStream) {
  return stream.match
    ? `match/${stream.match.id}/${stream.login}`
    : `player/${stream.userId}/${stream.login}`;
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

export function channelGroups(streams: TvStream[], requested?: string) {
  // Keep the league fixtures first unless a verified deep link takes
  // precedence. A single separate group holds all the player streams.
  const priority = (s: TvStream) => s.login === requested ? 0 : s.match ? 1 : 2;
  const ordered = streams.slice().sort((a, b) => priority(a) - priority(b));
  const groups = new Map<string | null, TvStream[]>();
  for (const s of ordered) {
    const id = s.match?.id ?? null;
    const members = groups.get(id);
    if (members) members.push(s);
    else groups.set(id, [s]);
  }
  return Array.from(groups.values());
}
