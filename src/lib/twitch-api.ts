// Twitch's HTTP API for live stream alerts: the app access token, channel
// reads, EventSub subscriptions and the Connect Twitch code exchange. Pure
// parsing lives in twitch.ts.
//
// Every call is best-effort and typed: null, [] or "failed" mean Twitch didn't
// answer usefully, which callers keep apart from "nothing there"
// (never overwrite stored data with a failed fetch). Nothing here throws.
//
// TWITCH_API_BASE and TWITCH_ID_BASE are test seams, like DISCORD_API_BASE;
// unset (always, in production) they are Twitch.

import {
  TWITCH_DOTA_GAME_ID,
  channelInfosFromHelix,
  EVENTSUB_TYPES,
  isTwitchId,
  liveStreamPageFromHelix,
  subscriptionsFromHelix,
  twitchIdentityFromUsers,
  type EventsubSubscription,
  type TwitchChannelInfo,
  type TwitchIdentity,
  type TwitchLiveStream,
} from "./twitch";
import { twitchDuration } from "./broadcast-tools";
import { twitchClipId } from "./twitch-clip";

const TIMEOUT_MS = 8_000;

function apiBase(): string {
  return process.env.TWITCH_API_BASE || "https://api.twitch.tv/helix";
}

function idBase(): string {
  return process.env.TWITCH_ID_BASE || "https://id.twitch.tv/oauth2";
}

function credentials(): { clientId: string; clientSecret: string } | null {
  const clientId = process.env.TWITCH_CLIENT_ID;
  const clientSecret = process.env.TWITCH_CLIENT_SECRET;
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

// The app access token (client credentials). A per-instance cache: each
// process may keep its own, and Twitch hands out many (Rule P allows a cache
// an instance keeps for itself).
let appToken: { token: string; expiresAtMs: number } | null = null;

async function getAppToken(signal?: AbortSignal): Promise<string | null> {
  const now = Date.now();
  if (appToken && appToken.expiresAtMs - 5 * 60_000 > now) return appToken.token;
  const creds = credentials();
  if (!creds) return null;
  try {
    const res = await fetch(`${idBase()}/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: creds.clientId,
        client_secret: creds.clientSecret,
        grant_type: "client_credentials",
      }).toString(),
      signal: signal ?? AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
    if (!res.ok) return null;
    const data = (await res.json()) as {
      access_token?: unknown;
      expires_in?: unknown;
    };
    if (typeof data.access_token !== "string" || !data.access_token) return null;
    const ttl =
      typeof data.expires_in === "number" && data.expires_in > 0
        ? data.expires_in * 1000
        : 60 * 60_000;
    appToken = { token: data.access_token, expiresAtMs: now + ttl };
    return appToken.token;
  } catch {
    return null;
  }
}

/**
 * One Helix call with the app token. A 401 means the cached token was revoked
 * or expired early: forget it and try once more with a fresh one.
 */
async function helix(
  path: string,
  init: { method?: string; body?: unknown; signal?: AbortSignal } = {},
): Promise<Response | null> {
  const creds = credentials();
  if (!creds) return null;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    if (init.signal?.aborted) return null;
    const token = await getAppToken(init.signal);
    if (!token || init.signal?.aborted) return null;
    let res: Response;
    try {
      res = await fetch(`${apiBase()}${path}`, {
        method: init.method ?? "GET",
        headers: {
          Authorization: `Bearer ${token}`,
          "Client-Id": creds.clientId,
          ...(init.body !== undefined
            ? { "Content-Type": "application/json" }
            : {}),
        },
        body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
        signal: init.signal ?? AbortSignal.timeout(TIMEOUT_MS),
        cache: "no-store",
      });
    } catch {
      return null;
    }
    if (res.status !== 401) return res;
    appToken = null;
  }
  return null;
}

/**
 * Title and category of up to 100 channels, keyed by Twitch user id. Null
 * when Twitch didn't answer; a channel Twitch left out is simply absent.
 */
export async function fetchChannelInfos(
  twitchUserIds: string[],
): Promise<Map<string, TwitchChannelInfo> | null> {
  const ids = [...new Set(twitchUserIds)].slice(0, 100);
  if (ids.length === 0) return new Map();
  const query = ids
    .map((id) => `broadcaster_id=${encodeURIComponent(id)}`)
    .join("&");
  const res = await helix(`/channels?${query}`);
  if (!res?.ok) return null;
  try {
    const infos = channelInfosFromHelix(await res.json());
    return new Map(infos.map((info) => [info.twitchUserId, info]));
  } catch {
    return null;
  }
}

/**
 * Check one batch of selected channels, including a stream already broadcasting
 * before the player linked Twitch. Use one deadline for the token, lookup and
 * any 401 retry. Never truncate the request: a missing id would look offline.
 */
export async function fetchLiveStreams(
  twitchUserIds: string[],
  signal?: AbortSignal,
): Promise<Map<string, TwitchLiveStream> | null> {
  const ids = new Set(twitchUserIds);
  if (!ids.size) return new Map();
  if (ids.size > 100) return null;
  const query = new URLSearchParams({ first: "100" });
  for (const id of ids) {
    if (!isTwitchId(id)) return null;
    query.append("user_id", id);
  }
  const deadline = AbortSignal.timeout(TIMEOUT_MS);
  const requestSignal = signal ? AbortSignal.any([deadline, signal]) : deadline;
  // Twitch can send a cursor even when all live channels fit on page one.
  // With at most 100 requested IDs, allow one continuation to confirm any
  // absences. A failed or unfinished lookup must never end a broadcast.
  let previous: Map<string, TwitchLiveStream> | undefined;
  for (let page = 0; page < 2; page++) {
    const res = await helix("/streams?" + query.toString(), { signal: requestSignal });
    if (!res?.ok) return null;
    try {
      const result = liveStreamPageFromHelix(await res.json(), ids, previous);
      if (!result || requestSignal.aborted) return null;
      if (!result.cursor || result.streams.size === ids.size) return result.streams;
      if (!result.streams.size) return null;
      previous = result.streams;
      query.set("after", result.cursor);
    } catch {
      return null;
    }
  }
  return null;
}

export type SubscribeResult = "created" | "exists" | "failed";

/**
 * Subscribe one event for one channel, delivered to our callback. 409 means
 * Twitch already has that exact subscription, which is what we wanted.
 */
export async function createEventSubscription(opts: {
  type: (typeof EVENTSUB_TYPES)[number]["type"];
  version: string;
  twitchUserId: string;
  callback: string;
  secret: string;
}): Promise<SubscribeResult> {
  const res = await helix("/eventsub/subscriptions", {
    method: "POST",
    body: {
      type: opts.type,
      version: opts.version,
      condition: { broadcaster_user_id: opts.twitchUserId },
      transport: {
        method: "webhook",
        callback: opts.callback,
        secret: opts.secret,
      },
    },
  });
  if (!res) return "failed";
  if (res.status === 202 || res.ok) return "created";
  if (res.status === 409) return "exists";
  return "failed";
}

/**
 * Every subscription this Twitch app holds, optionally for one channel. Both
 * leagues may share one app, so callers keep only those with their own
 * callback. Null when any page fails: a partial list must never read as
 * "these are missing".
 */
export async function listEventSubscriptions(
  twitchUserId?: string,
): Promise<EventsubSubscription[] | null> {
  const out: EventsubSubscription[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < 50; page += 1) {
    const params = new URLSearchParams();
    if (twitchUserId) params.set("user_id", twitchUserId);
    if (cursor) params.set("after", cursor);
    const query = params.toString();
    const res = await helix(
      `/eventsub/subscriptions${query ? `?${query}` : ""}`,
    );
    if (!res?.ok) return null;
    let parsed: ReturnType<typeof subscriptionsFromHelix>;
    try {
      parsed = subscriptionsFromHelix(await res.json());
    } catch {
      return null;
    }
    out.push(...parsed.subscriptions);
    cursor = parsed.cursor;
    if (!cursor) return out;
  }
  return null;
}

/** Delete one subscription. A 404 means it's already gone, which counts. */
export async function deleteEventSubscription(id: string): Promise<boolean> {
  const res = await helix(
    `/eventsub/subscriptions?id=${encodeURIComponent(id)}`,
    { method: "DELETE" },
  );
  return !!res && (res.ok || res.status === 404);
}

/**
 * Connect Twitch: trade the sign-in's code for a user token and ask Twitch
 * who it belongs to. The token is dropped here; the site keeps only the id,
 * login and display name.
 */
export async function exchangeTwitchCode(opts: {
  code: string;
  redirectUri: string;
}): Promise<TwitchIdentity | null> {
  const creds = credentials();
  if (!creds) return null;
  let token: string;
  try {
    const res = await fetch(`${idBase()}/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: creds.clientId,
        client_secret: creds.clientSecret,
        code: opts.code,
        grant_type: "authorization_code",
        redirect_uri: opts.redirectUri,
      }).toString(),
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { access_token?: unknown };
    if (typeof data.access_token !== "string" || !data.access_token) return null;
    token = data.access_token;
  } catch {
    return null;
  }
  try {
    const res = await fetch(`${apiBase()}/users`, {
      headers: {
        Authorization: `Bearer ${token}`,
        "Client-Id": creds.clientId,
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
      cache: "no-store",
    });
    if (!res.ok) return null;
    return twitchIdentityFromUsers(await res.json());
  } catch {
    return null;
  }
}

/** Check Twitch itself before accepting a submission. Admin review still
 * determines whether this was the chosen series and is suitable to publish. */
export async function fetchVerifiedClip(url: string) {
  const id = twitchClipId(url);
  if (!id) return null;
  const res = await helix(`/clips?id=${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!res?.ok) return null;
  try {
    const { data } = await res.json();
    if (!Array.isArray(data) || data.length !== 1) return null;
    const clip = data[0];
    if (clip?.id !== id || clip.game_id !== TWITCH_DOTA_GAME_ID ||
      typeof clip.duration !== "number" || !Number.isFinite(clip.duration) ||
      clip.duration <= 0 || clip.duration > 120 ||
      typeof clip.broadcaster_name !== "string" || !clip.broadcaster_name.trim() ||
      typeof clip.creator_name !== "string" || !clip.creator_name.trim() ||
      typeof clip.title !== "string" || !clip.title.trim()) return null;
    return {
      clipId: id, title: clip.title.trim().slice(0, 180) as string,
      ...(isTwitchId(clip.broadcaster_id) && { broadcasterId: clip.broadcaster_id }),
      broadcaster: clip.broadcaster_name.trim().slice(0, 80) as string,
      creator: clip.creator_name.trim().slice(0, 80) as string,
      duration: clip.duration as number,
    };
  } catch { return null; }
}

// A single page per check. Never store titles, thumbnails or unrelated videos.
export async function fetchArchiveVideos(userId: string) {
  if (!isTwitchId(userId)) return null;
  const res = await helix("/videos?type=archive&first=100&user_id=" + userId, {
    signal: AbortSignal.timeout(2500),
  });
  if (!res?.ok) return null;
  try {
    const { data } = await res.json();
    if (!Array.isArray(data)) return null;
    const videos = new Map<string, { videoId: string; durationSecs: number }>();
    for (const video of data) {
      if (video?.user_id !== userId || video.type !== "archive" || video.viewable !== "public" ||
        !isTwitchId(video.stream_id) || !isTwitchId(video.id)) continue;
      const durationSecs = twitchDuration(video.duration);
      if (durationSecs) videos.set(video.stream_id, { videoId: video.id, durationSecs });
    }
    return videos;
  } catch { return null; }
}
