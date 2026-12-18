import type { MatchStream, PlayerStream } from "./match-stream";
import { tvAngleRank, tvPath } from "./tv-discovery";
import { twitchPlayerUrl } from "./broadcast";

export type TvStream = (MatchStream | (PlayerStream & { match: null; kind?: never })) & { url: string; label: string };
// The array follows the viewer's order. Render in slot order and position
// with CSS: even a keyed iframe can reload if React moves its DOM node.
export type Screen = { id: string; src: string; slot: number };
export const MAX_SCREENS = 4;
export const TV_PLANS_PATH = "/watch?plans=mine#tv-schedule";

export function matchesChannel(stream: TvStream, query: string) {
  const term = query.trim().toLowerCase().replace(/^@/, "");
  return [stream.name, stream.login, stream.match?.home, stream.match?.away, stream.label]
    .some(label => label?.toLowerCase().includes(term));
}

// A caster can switch to another series or back to pubs without going
// offline. A different listing needs a new click, even on the same channel.
export function screenId(stream: MatchStream | (PlayerStream & { match: null })) {
  return stream.match
    ? `match/${stream.match.id}/${stream.login}`
    : `player/${stream.userId}/${stream.login}`;
}

export function multiviewPath(screens: readonly { id: string }[]) {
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
  const existing = add ? screens : [];
  const slot = Math.max(-1, ...existing.map(s => s.slot)) + 1;
  return [...existing, { id, src, slot }];
}

export function featuredFirst<T extends { id: string }>(screens: T[], featured: string | null) {
  const lead = screens.find(s => s.id === featured);
  return lead ? [lead, ...screens.filter(s => s !== lead)] : screens;
}

export function swapScreens(screens: Screen[], first: string, second: string) {
  const a = screens.findIndex(s => s.id === first);
  const b = screens.findIndex(s => s.id === second);
  if (a < 0 || b < 0 || a === b) return screens;
  const result = screens.slice();
  [result[a], result[b]] = [result[b], result[a]];
  return result;
}

// Replace one tile without reassigning the other iframe URLs. The viewer
// may have unmuted any of them, so a new channel always starts muted.
export function replaceScreen(screens: Screen[], previous: string, stream: TvStream, host: string): Screen[] {
  const id = screenId(stream);
  if (screens.some(s => s.id === id) || !screens.some(s => s.id === previous)) return screens;
  return screens.map(s => s.id === previous ? { ...s, id, src: twitchPlayerUrl(stream.login, host, true) } : s);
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

// Match invitations must remain on that series if the original broadcaster
// moves on. Player-stream and legacy channel-only links keep their meaning.
export function watchPath(stream: TvStream) {
  return tvPath(stream.match?.id ?? null, stream.login);
}

export function requestedSeries(value?: string | string[]) {
  if (value === undefined) return;
  return typeof value === "string" && /^[a-zA-Z0-9_-]{1,128}$/.test(value) ? value : null;
}

export type Angle = "auto" | "commentary" | "pov" | "spectator";

// Keep the match order. Within a match, an explicit channel beats a
// preference, then use commentary, spectator and player POV in that order.
export function selectAngle(streams: TvStream[], angle: Angle, requested?: string) {
  const rank = (s: TvStream) => s.login === requested ? 0 : s.kind === angle ? 1 : tvAngleRank(s.kind);
  return streams.reduce<TvStream | undefined>((best, s) => !best || rank(s) < rank(best) ? s : best, undefined);
}

export function liveGuide(streams: TvStream[], match: string | null | undefined, requested: string | undefined, angle: Angle) {
  const eligible = match === undefined ? streams : streams.filter(s => s.match && s.match.id === match);
  const groups = channelGroups(streams, eligible.find(s => s.login === requested)?.login);
  const series = groups.findIndex(group => group[0].match?.id === match && match != null);
  if (series > 0) groups.unshift(...groups.splice(series, 1));
  const spotlight = match === undefined
    ? selectAngle(groups[0] ?? [], angle, requested)
    : selectAngle(eligible, angle, requested);
  return { groups, spotlight, unavailable: !!requested && !eligible.some(s => s.login === requested) };
}

// The interactive player applies mute changes in place. Keep the URL in
// sync for the basic iframe fallback and when restoring a paused screen.
export function focusSound(screens: Screen[], selected: string | null, streams: TvStream[], host: string) {
  if (selected && !screens.some(s => s.id === selected)) return screens;
  return playingScreens(screens, streams).map(({ id, slot, stream }) => ({
    id, slot, src: twitchPlayerUrl(stream.login, host, id !== selected),
  }));
}
