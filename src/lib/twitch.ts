// Twitch, for live stream alerts (docs/features/discord.md#live-streams).
//
// Two jobs, both pure here and unit-tested in twitch.test.ts:
//   1. Connect Twitch on /me: an OAuth sign-in that proves the channel is the
//      player's (state-bound like the Discord link; no scopes, and the user
//      token is dropped once it has told us who they are).
//   2. EventSub webhooks: Twitch calls POST /api/twitch/eventsub when a
//      watched channel goes live, goes offline or changes its category. Every
//      delivery is HMAC-signed with TWITCH_EVENTSUB_SECRET, which we generate.
//
// The client secret and the EventSub secret are credentials under the
// webhook-URL rule: server-only, never rendered, logged or returned.
// The HTTP calls live in twitch-api.ts.

import { createHmac, timingSafeEqual } from "node:crypto";
import { canonicalOrigin } from "./public-origin";

type Env = Record<string, string | undefined>;

/** Twitch's category id for Dota 2. */
export const TWITCH_DOTA_GAME_ID = "29595";

/** Both halves of the Twitch app: enough to connect channels. */
export function twitchConfigured(env: Env = process.env): boolean {
  return !!env.TWITCH_CLIENT_ID && !!env.TWITCH_CLIENT_SECRET;
}

/** Twitch's own rule for a webhook secret: 10 to 100 ASCII characters. */
export function isEventsubSecret(value: string | undefined): value is string {
  return !!value && /^[\x21-\x7e]{10,100}$/.test(value);
}

/**
 * Where Twitch delivers events for this league, or null when it can't: no
 * public https origin (local development, the tests). Twitch only calls
 * https on port 443.
 */
export function eventsubCallbackUrl(env: Env = process.env): string | null {
  let base: string | null;
  try {
    base = canonicalOrigin(env) ?? env.APP_URL ?? null;
  } catch {
    return null;
  }
  if (!base) return null;
  try {
    const url = new URL(base);
    if (url.protocol !== "https:" || url.port !== "") return null;
    return `${url.origin}/api/twitch/eventsub`;
  } catch {
    return null;
  }
}

/**
 * Whether the site can watch channels: the app, a valid EventSub secret and a
 * public https callback. Connecting works without it; nothing gets watched.
 */
export function twitchWatchConfigured(env: Env = process.env): boolean {
  return (
    twitchConfigured(env) &&
    isEventsubSecret(env.TWITCH_EVENTSUB_SECRET) &&
    eventsubCallbackUrl(env) !== null
  );
}

/** A Twitch login: what twitch.tv/<login> takes. Lowercase by Twitch's rule. */
export function isTwitchLogin(value: string): boolean {
  return /^[a-z0-9_]{1,25}$/.test(value);
}

export function twitchChannelUrl(login: string): string {
  return `https://twitch.tv/${login}`;
}

const AUTHORIZE_URL = "https://id.twitch.tv/oauth2/authorize";

/**
 * The Connect Twitch redirect. No scopes: the sign-in only has to prove who
 * the player is. `force_verify` shows Twitch's consent screen every time, so a
 * browser signed in to someone else's Twitch can't connect it by accident.
 */
export function buildTwitchAuthUrl(opts: {
  clientId: string;
  redirectUri: string;
  state: string;
}): string {
  const params = new URLSearchParams({
    client_id: opts.clientId,
    redirect_uri: opts.redirectUri,
    response_type: "code",
    scope: "",
    state: opts.state,
    force_verify: "true",
  });
  return `${AUTHORIZE_URL}?${params.toString()}`;
}

export type TwitchIdentity = {
  /** Twitch's user id: the stable identity (logins change). */
  twitchUserId: string;
  login: string;
  displayName: string;
};

export function isTwitchId(value: unknown): value is string {
  return typeof value === "string" && /^\d{1,20}$/.test(value);
}

function displayNameOf(value: unknown, login: string): string {
  const raw = typeof value === "string" ? value.trim() : "";
  return raw && raw.length <= 50 ? raw : login;
}

/**
 * The one user in a Helix `GET /users` answer, or null on any shape we didn't
 * expect: never store something Twitch didn't clearly assert.
 */
export function twitchIdentityFromUsers(json: unknown): TwitchIdentity | null {
  const data = (json as { data?: unknown } | null)?.data;
  if (!Array.isArray(data) || data.length !== 1) return null;
  const user = data[0] as Record<string, unknown> | null;
  if (!user || typeof user !== "object") return null;
  const login = typeof user.login === "string" ? user.login : "";
  if (!isTwitchId(user.id) || !isTwitchLogin(login)) return null;
  return {
    twitchUserId: user.id,
    login,
    displayName: displayNameOf(user.display_name, login),
  };
}

export type TwitchChannelInfo = {
  twitchUserId: string;
  login: string;
  displayName: string;
  title: string;
  gameId: string;
  gameName: string;
};

export type TwitchLiveStream = TwitchChannelInfo & {
  streamId: string;
  startedAtMs: number;
};

/**
 * One complete Get Streams response, indexed by broadcaster. Missing channels
 * will be treated as offline, so a partial or malformed page is an unknown
 * result for the entire batch. No game filter here: a player already live in
 * another category needs different guidance from one who has yet to start.
 */
export function liveStreamsFromHelix(
  json: unknown,
  requested: ReadonlySet<string>,
): Map<string, TwitchLiveStream> | null {
  const page = json as { data?: unknown; pagination?: { cursor?: unknown } } | null;
  if (!Array.isArray(page?.data)) return null;
  const { pagination } = page;
  if (pagination !== undefined &&
      (!pagination || typeof pagination !== "object" || Array.isArray(pagination))) return null;
  const cursor = pagination?.cursor;
  if (cursor !== undefined && (typeof cursor !== "string" || !cursor.trim())) return null;
  const streams = new Map<string, TwitchLiveStream>();
  const seen = new Set<string>();
  for (const row of page.data) {
    if (!row || typeof row !== "object") return null;
    const s = row as Record<string, unknown>;
    const startedAtMs = parseTwitchTime(s.started_at);
    if (
      s.type !== "live" ||
      !isTwitchId(s.user_id) || !requested.has(s.user_id) || streams.has(s.user_id) ||
      typeof s.id !== "string" || !/^\d{1,30}$/.test(s.id) || seen.has(s.id) ||
      typeof s.user_login !== "string" || !isTwitchLogin(s.user_login) ||
      (s.game_id !== "" && !isTwitchId(s.game_id)) || !Number.isFinite(startedAtMs)
    ) return null;
    seen.add(s.id);
    streams.set(s.user_id, {
      twitchUserId: s.user_id,
      login: s.user_login,
      displayName: displayNameOf(s.user_name, s.user_login),
      streamId: s.id,
      startedAtMs,
      gameId: s.game_id,
      gameName: typeof s.game_name === "string" ? s.game_name : "",
      title: typeof s.title === "string" ? s.title : "",
    });
  }
  // Twitch sometimes sends a cursor even when every requested user is live.
  // Each row above matches a distinct requested user, so only a missing ID
  // could still be on another page. Never infer offline from a partial page.
  if (cursor !== undefined && streams.size !== requested.size) return null;
  return streams;
}

/** Each channel in a Helix `GET /channels` answer that has the fields we use. */
export function channelInfosFromHelix(json: unknown): TwitchChannelInfo[] {
  const data = (json as { data?: unknown } | null)?.data;
  if (!Array.isArray(data)) return [];
  const out: TwitchChannelInfo[] = [];
  for (const raw of data) {
    if (!raw || typeof raw !== "object") continue;
    const c = raw as Record<string, unknown>;
    const login =
      typeof c.broadcaster_login === "string" ? c.broadcaster_login : "";
    if (!isTwitchId(c.broadcaster_id) || !isTwitchLogin(login)) continue;
    out.push({
      twitchUserId: c.broadcaster_id,
      login,
      displayName: displayNameOf(c.broadcaster_name, login),
      title: typeof c.title === "string" ? c.title : "",
      gameId: typeof c.game_id === "string" ? c.game_id : "",
      gameName: typeof c.game_name === "string" ? c.game_name : "",
    });
  }
  return out;
}

// ---------------------------------------------------------------- EventSub

/** The events the site subscribes to for every connected channel. */
export const EVENTSUB_TYPES = [
  { type: "stream.online", version: "1" },
  { type: "stream.offline", version: "1" },
  // A stream that starts in another category and moves to Dota 2.
  { type: "channel.update", version: "2" },
] as const;

/** Twitch's replay window: older deliveries are refused. */
export const EVENTSUB_MAX_AGE_MS = 10 * 60_000;

/** Largest delivery body the route reads; real ones are around 1 KB. */
export const EVENTSUB_MAX_BODY_BYTES = 64 * 1024;

/**
 * Check a delivery's `Twitch-Eventsub-Message-Signature`: HMAC-SHA256 over the
 * message id, the timestamp and the raw body, keyed with our secret, compared
 * in constant time. False on anything malformed.
 */
export function verifyEventsubSignature(opts: {
  secret: string;
  messageId: string | null;
  timestamp: string | null;
  body: string;
  signature: string | null;
}): boolean {
  const { secret, messageId, timestamp, body, signature } = opts;
  if (!secret || !messageId || !timestamp || !signature) return false;
  const match = /^sha256=([0-9a-f]{64})$/.exec(signature);
  if (!match) return false;
  const expected = createHmac("sha256", secret)
    .update(messageId + timestamp + body)
    .digest();
  const given = Buffer.from(match[1], "hex");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/**
 * Twitch's timestamps carry nanoseconds ("…:51.634234626Z"); keep
 * milliseconds so every engine parses them. NaN when it isn't one.
 */
export function parseTwitchTime(value: unknown): number {
  if (typeof value !== "string") return Number.NaN;
  const trimmed = value.replace(/(\.\d{3})\d+/, "$1");
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(trimmed)) {
    return Number.NaN;
  }
  return Date.parse(trimmed);
}

/** A delivery within the replay window (and not from the future). */
export function eventsubTimestampFresh(
  timestamp: string | null,
  nowMs: number,
): boolean {
  const at = parseTwitchTime(timestamp);
  if (!Number.isFinite(at)) return false;
  return at <= nowMs + 60_000 && nowMs - at <= EVENTSUB_MAX_AGE_MS;
}

export type EventsubEvent =
  | {
      kind: "online";
      twitchUserId: string;
      login: string;
      displayName: string;
      streamId: string;
      startedAtMs: number;
    }
  | { kind: "offline"; twitchUserId: string }
  | {
      kind: "update";
      twitchUserId: string;
      login: string;
      displayName: string;
      title: string;
      gameId: string;
      gameName: string;
    };

/**
 * A notification's event, or null for anything the site doesn't act on: an
 * unknown type, a malformed body, or a stream that isn't a live broadcast
 * (a rerun, a premiere or a watch party never announces).
 */
export function parseEventsubNotification(json: unknown): EventsubEvent | null {
  if (!json || typeof json !== "object") return null;
  const o = json as { subscription?: unknown; event?: unknown };
  const sub = o.subscription as { type?: unknown } | undefined;
  const ev = o.event as Record<string, unknown> | undefined;
  if (!sub || !ev || typeof ev !== "object") return null;
  if (!isTwitchId(ev.broadcaster_user_id)) return null;
  const twitchUserId = ev.broadcaster_user_id;
  const login =
    typeof ev.broadcaster_user_login === "string" ? ev.broadcaster_user_login : "";
  switch (sub.type) {
    case "stream.online": {
      if (ev.type !== "live") return null;
      if (!isTwitchLogin(login)) return null;
      if (typeof ev.id !== "string" || !/^\d{1,30}$/.test(ev.id)) return null;
      const startedAtMs = parseTwitchTime(ev.started_at);
      if (!Number.isFinite(startedAtMs)) return null;
      return {
        kind: "online",
        twitchUserId,
        login,
        displayName: displayNameOf(ev.broadcaster_user_name, login),
        streamId: ev.id,
        startedAtMs,
      };
    }
    case "stream.offline":
      return { kind: "offline", twitchUserId };
    case "channel.update": {
      if (!isTwitchLogin(login)) return null;
      return {
        kind: "update",
        twitchUserId,
        login,
        displayName: displayNameOf(ev.broadcaster_user_name, login),
        title: typeof ev.title === "string" ? ev.title : "",
        gameId: typeof ev.category_id === "string" ? ev.category_id : "",
        gameName: typeof ev.category_name === "string" ? ev.category_name : "",
      };
    }
    default:
      return null;
  }
}

/** The challenge a `webhook_callback_verification` delivery asks us to echo. */
export function eventsubChallenge(json: unknown): string | null {
  const challenge = (json as { challenge?: unknown } | null)?.challenge;
  return typeof challenge === "string" &&
    challenge.length > 0 &&
    challenge.length <= 1024
    ? challenge
    : null;
}

/** The channel a revocation is about, or null. */
export function revokedTwitchUserId(json: unknown): string | null {
  const sub = (json as { subscription?: unknown } | null)?.subscription as
    | { condition?: { broadcaster_user_id?: unknown } }
    | undefined;
  const id = sub?.condition?.broadcaster_user_id;
  return isTwitchId(id) ? id : null;
}

export type EventsubSubscription = {
  id: string;
  type: string;
  status: string;
  twitchUserId: string | null;
  callback: string | null;
};

/** Each subscription in a Helix `GET /eventsub/subscriptions` page. */
export function subscriptionsFromHelix(json: unknown): {
  subscriptions: EventsubSubscription[];
  cursor: string | null;
} {
  const o = json as
    | { data?: unknown; pagination?: { cursor?: unknown } }
    | null;
  const data = Array.isArray(o?.data) ? o.data : [];
  const subscriptions: EventsubSubscription[] = [];
  for (const raw of data) {
    if (!raw || typeof raw !== "object") continue;
    const s = raw as Record<string, unknown>;
    if (typeof s.id !== "string" || typeof s.type !== "string") continue;
    const condition = s.condition as { broadcaster_user_id?: unknown } | null;
    const transport = s.transport as { callback?: unknown } | null;
    subscriptions.push({
      id: s.id,
      type: s.type,
      status: typeof s.status === "string" ? s.status : "",
      twitchUserId: isTwitchId(condition?.broadcaster_user_id)
        ? condition.broadcaster_user_id
        : null,
      callback:
        typeof transport?.callback === "string" ? transport.callback : null,
    });
  }
  const cursor = o?.pagination?.cursor;
  return {
    subscriptions,
    cursor: typeof cursor === "string" && cursor ? cursor : null,
  };
}

/**
 * Subscriptions Twitch still counts as watching: enabled, or waiting for our
 * route to answer its challenge. Anything else (revoked, failed) is redone.
 */
export function subscriptionLive(status: string): boolean {
  return status === "enabled" || status === "webhook_callback_verification_pending";
}
