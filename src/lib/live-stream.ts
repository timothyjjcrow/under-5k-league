// Live stream alerts: the pure rules (docs/features/discord.md#live-streams).
// When a connected player's stream gets a #live post, when it pings the Live
// Pings role, when a restart takes over the previous post, and the post's
// words. The writes are live-stream-service.ts; tests in live-stream.test.ts.

import { escapeDiscordText } from "./discord-escape";
import { streamKindLabel, type StreamKind, type StreamMatch } from "./match-stream";
import { TWITCH_DOTA_GAME_ID, twitchChannelUrl } from "./twitch";

/** A stream that comes back this soon after ending takes over its old post
 *  (a crash or a scene change), instead of posting and pinging again. */
export const LIVE_RESTART_MERGE_MS = 30 * 60_000;

/** At most one ping per streamer in this window; later posts don't ping. */
export const LIVE_PING_COOLDOWN_MS = 6 * 60 * 60_000;

/** An automatic announcement that first qualifies this late (a failed
 *  post the worker never got through, a late switch to Dota 2) gets no post:
 *  "is live" news hours late reads as noise. A fresh match selection is
 *  news even if the broadcast itself has been running for hours. */
export const LIVE_POST_WINDOW_MS = 2 * 60 * 60_000;

/** A post claim older than this with no message id was lost mid-send (the
 *  process stopped); the worker may claim it again. */
export const LIVE_POST_CLAIM_LEASE_MS = 2 * 60_000;

/** Twitch ends a broadcast at 48 hours; one still open past this missed its
 *  offline event, and the worker closes it. */
export const LIVE_STREAM_STALE_MS = 49 * 60 * 60_000;

/** Which streams get a post (Setting LIVE_GAMES). */
export const LIVE_GAMES = { DOTA: "dota", ANY: "any" } as const;
export type LiveGames = (typeof LIVE_GAMES)[keyof typeof LIVE_GAMES];

/** Anything but an explicit "any" is Dota 2 only, the default. */
export function parseLiveGames(raw: string | null | undefined): LiveGames {
  return raw === LIVE_GAMES.ANY ? LIVE_GAMES.ANY : LIVE_GAMES.DOTA;
}

/**
 * Whether a live stream should get its #live post now.
 * - `post`: yes.
 * - `unknown`: Dota 2 only, and the category couldn't be read; the worker
 *   reads it again (unknown is never "not Dota").
 * - `skip`: not now. A stream in another category is posted later only if a
 *   channel.update moves it to Dota 2 inside the window.
 */
export type LivePostVerdict = "post" | "unknown" | "skip";

export function livePostVerdict(input: {
  announce: boolean;
  webhookConfigured: boolean;
  games: LiveGames;
  gameId: string;
  startedAtMs: number;
  nowMs: number;
  existingPost?: boolean;
}): LivePostVerdict {
  if (!input.announce || !input.webhookConfigured) return "skip";
  if (!input.existingPost && input.nowMs - input.startedAtMs > LIVE_POST_WINDOW_MS) return "skip";
  if (input.games === LIVE_GAMES.ANY) return "post";
  if (!input.gameId) return "unknown";
  return input.gameId === TWITCH_DOTA_GAME_ID ? "post" : "skip";
}

/** Ping the role only when one is set and this streamer hasn't pinged it
 *  within LIVE_PING_COOLDOWN_MS. */
export function livePingVerdict(input: {
  roleId: string | null;
  pingedRecently: boolean;
}): boolean {
  return !!input.roleId && !input.pingedRecently;
}

/**
 * Whether a new stream takes over an earlier stream's post: that one had a
 * post and is still open (Twitch sent the new start before the old end) or
 * ended within LIVE_RESTART_MERGE_MS.
 */
export function restartTakesOver(
  prev: { endedAtMs: number | null; messageId: string | null },
  startedAtMs: number,
): boolean {
  if (!prev.messageId) return false;
  if (prev.endedAtMs === null) return true;
  return startedAtMs - prev.endedAtMs <= LIVE_RESTART_MERGE_MS;
}

/** "2h 13m", "45m", "under a minute". */
export function formatStreamDuration(ms: number): string {
  const minutes = Math.floor(Math.max(0, ms) / 60_000);
  if (minutes < 1) return "under a minute";
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return h > 0 ? `${h}h ${m}m` : `${m}m`;
}

export type LivePostInput = {
  /** The player's site name (their Steam persona). */
  name: string;
  /** Their team in the active season, if any. */
  teamName: string | null;
  login: string;
  title: string;
  gameName: string;
  playerTvUrl?: string;
  match?: (StreamMatch & { watchUrl: string; tvUrl: string; kind?: StreamKind }) | null;
};

// Twitch caps a title at 140 characters; the cap keeps a forged long one
// from pushing a post past Discord's 2,000.
const TITLE_MAX = 140;
const NAME_MAX = 64;

function who(m: Pick<LivePostInput, "name" | "login" | "teamName">): string {
  const name = escapeDiscordText(m.name, NAME_MAX) || escapeDiscordText(m.login);
  const team = m.teamName ? ` (${escapeDiscordText(m.teamName, NAME_MAX)})` : "";
  return `**${name}**${team}`;
}

function about(m: LivePostInput): string {
  const title = m.title.trim()
    ? `: *${escapeDiscordText(m.title, TITLE_MAX)}*`
    : "";
  const game = m.gameName.trim()
    ? ` · ${escapeDiscordText(m.gameName, NAME_MAX)}`
    : "";
  return `${title}${game}`;
}

/**
 * The #live post. The Twitch link is bare on purpose, so Discord unfurls the
 * stream's own preview with its play button (the one exception, beside news
 * media, to keeping links in angle brackets). The role mention goes last, so
 * the notification reads as the news, and only when the post may ping.
 */
export function liveStreamMessage(
  m: LivePostInput & { pingRoleId: string | null },
): string {
  const match = m.match;
  const lines = match
    ? [
        `🔴 ${who(m)} is streaming **${escapeDiscordText(match.home, NAME_MAX)}** vs **${escapeDiscordText(match.away, NAME_MAX)}**`,
        `${streamKindLabel(match.kind)} · Series score ||**${match.homeScore}–${match.awayScore}**|| · Best of ${match.bestOf}`,
        `[Watch on the match page](<${match.watchUrl}>) · [Open in TV](<${match.tvUrl}>)`,
      ]
    : [`🔴 ${who(m)} is live on Twitch${about(m)}`];
  if (!match && m.playerTvUrl) lines.push(`Player stream · [Open in TV](<${m.playerTvUrl}>)`);
  lines.push(twitchChannelUrl(m.login));
  if (m.pingRoleId) lines.push(`<@&${m.pingRoleId}>`);
  return lines.join("\n");
}

/** Removing a listing doesn't say anything about whether Twitch is live. */
export function liveStreamUnlistedMessage(
  m: Pick<LivePostInput, "name" | "login">,
): string {
  return `⚫ ${who({ ...m, teamName: null })} is no longer sharing a stream here.`;
}

/**
 * The same post once the stream ends: edited in place, so it notifies
 * nobody. The link goes back in angle brackets so the live preview card
 * drops away.
 */
export function liveStreamEndedMessage(
  m: LivePostInput & { durationMs: number },
): string {
  return [
    `⚫ ${who(m)} was live on Twitch for ${formatStreamDuration(m.durationMs)}${about(m)}`,
    `<${twitchChannelUrl(m.login)}>`,
  ].join("\n");
}
