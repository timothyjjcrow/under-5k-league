// Live stream alerts: the writes (docs/features/discord.md#live-streams).
//
// A player connects Twitch on /me (StreamChannel). The site subscribes to
// Twitch EventSub for that channel; Twitch calls POST /api/twitch/eventsub,
// which records each broadcast (LiveStream) and, after the response, posts it
// in the league's #live channel, edits the post when the stream ends, and
// lets a quick restart take the old post over instead of pinging again.
//
// Guards (CLAUDE.md, the two rules): a post is claimed before it is sent
// (postClaimedAt) so two deliveries of one event post once; a stream is ended
// by a claim on `endedAt: null`; a restart moves the old post only if it still
// owns it. Twitch and Discord calls never run inside a transaction. The pure
// rules are live-stream.ts.

import { prisma } from "./prisma";
import { isUniqueViolation } from "./prisma-errors";
import { claimThrottle, getSetting, SETTING_KEYS } from "./settings";
import {
  deleteWebhookMessage,
  getLivePingRoleId,
  getLiveWebhookUrl,
  maskWebhookUrl,
  patchWebhookMessage,
  postLiveStreamMessage,
  webhookIdOf,
} from "./discord";
import {
  EVENTSUB_TYPES,
  eventsubCallbackUrl,
  subscriptionLive,
  twitchConfigured,
  twitchWatchConfigured,
  type EventsubEvent,
  type TwitchChannelInfo,
  type TwitchIdentity,
} from "./twitch";
import {
  createEventSubscription,
  deleteEventSubscription,
  fetchChannelInfos,
  listEventSubscriptions,
} from "./twitch-api";
import {
  LIVE_PING_COOLDOWN_MS,
  LIVE_POST_CLAIM_LEASE_MS,
  LIVE_POST_WINDOW_MS,
  LIVE_STREAM_STALE_MS,
  livePingVerdict,
  livePostVerdict,
  liveStreamEndedMessage,
  liveStreamMessage,
  parseLiveGames,
  restartTakesOver,
  type LiveGames,
  type LivePostInput,
} from "./live-stream";
import { raceHook } from "./race-hook";
import { getActiveSeason } from "./season";

/** The worker's look at live streams (failed posts, missed ends, unwatched
 *  channels), at most this often. */
export const LIVE_STREAM_CHECK_SECONDS = 5 * 60;

/** The worker's check that Twitch still holds every subscription. */
export const LIVE_STREAM_WATCH_SECONDS = 24 * 60 * 60;

/** Most streams or channels one worker look handles; the rest wait. */
const LIVE_STREAM_WORK_MAX = 10;

/** A rival moved the post this transaction meant to take over. */
class LivePostMoved extends Error {}

// ------------------------------------------------------------ the channel

export type ConnectResult =
  | { ok: true; channelId: string; replaced: DisconnectResult | null }
  | { ok: false; reason: "taken" };

/**
 * Connect (or re-connect) a player's Twitch channel after the Connect Twitch
 * sign-in proved it is theirs. The same channel again refreshes its name;
 * another channel replaces the old one, whose cleanup (ending its open post,
 * unwatching it) the caller runs with `finishDisconnect`. A channel another
 * site account holds is refused: one channel, one player.
 */
export async function connectStreamChannel(
  userId: string,
  identity: TwitchIdentity,
): Promise<ConnectResult> {
  const prev = await prisma.streamChannel.findUnique({
    where: { userId },
    select: { id: true, twitchUserId: true },
  });
  if (prev && prev.twitchUserId === identity.twitchUserId) {
    // A row's twitchUserId never changes (a new channel is a new row).
    await prisma.streamChannel.updateMany({
      where: { id: prev.id },
      data: { login: identity.login, displayName: identity.displayName },
    });
    return { ok: true, channelId: prev.id, replaced: null };
  }
  const holder = await prisma.streamChannel.findUnique({
    where: { twitchUserId: identity.twitchUserId },
    select: { userId: true },
  });
  if (holder && holder.userId !== userId) return { ok: false, reason: "taken" };
  const replaced = prev ? await disconnectStreamChannel(userId) : null;
  try {
    const row = await prisma.streamChannel.create({
      data: {
        userId,
        twitchUserId: identity.twitchUserId,
        login: identity.login,
        displayName: identity.displayName,
      },
      select: { id: true },
    });
    return { ok: true, channelId: row.id, replaced };
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    // Either another account connected the channel since our read, or this
    // player's own second tab did: only the first is a refusal.
    const now = await prisma.streamChannel.findUnique({
      where: { twitchUserId: identity.twitchUserId },
      select: { id: true, userId: true },
    });
    if (now && now.userId === userId) {
      return { ok: true, channelId: now.id, replaced };
    }
    return { ok: false, reason: "taken" };
  }
}

/** A post to close once its channel is gone: content is rendered before the
 *  rows are deleted, since the edit runs after. */
type EndedPost = { messageId: string; webhookId: string | null; content: string };

export type DisconnectResult = { twitchUserId: string; endedPosts: EndedPost[] };

/**
 * Remove a player's Twitch channel (their Disconnect, an admin's Remove, or a
 * replacement). Its streams go with it. Returns what `finishDisconnect` must
 * clean up after the response, or null when there was nothing to remove.
 */
export async function disconnectStreamChannel(
  userId: string,
  nowMs = Date.now(),
): Promise<DisconnectResult | null> {
  const channel = await prisma.streamChannel.findUnique({
    where: { userId },
    select: {
      id: true,
      twitchUserId: true,
      login: true,
      user: { select: { name: true } },
      streams: {
        where: { endedAt: null, messageId: { not: null } },
        select: {
          messageId: true,
          webhookId: true,
          startedAt: true,
          postStartedAt: true,
          title: true,
          gameName: true,
        },
      },
    },
  });
  if (!channel) return null;
  const teamName = channel.streams.length > 0 ? await teamNameFor(userId) : null;
  const endedPosts: EndedPost[] = channel.streams.flatMap((s) =>
    s.messageId
      ? [
          {
            messageId: s.messageId,
            webhookId: s.webhookId,
            content: liveStreamEndedMessage({
              name: channel.user.name,
              teamName,
              login: channel.login,
              title: s.title,
              gameName: s.gameName,
              durationMs: nowMs - (s.postStartedAt ?? s.startedAt).getTime(),
            }),
          },
        ]
      : [],
  );
  const removed = await prisma.streamChannel.deleteMany({
    where: { id: channel.id },
  });
  if (removed.count === 0) return null;
  return { twitchUserId: channel.twitchUserId, endedPosts };
}

/** After a disconnect commits: close its open posts and stop watching. */
export async function finishDisconnect(result: DisconnectResult): Promise<void> {
  if (result.endedPosts.length > 0) {
    const url = await getLiveWebhookUrl();
    if (url) {
      for (const post of result.endedPosts) {
        if (post.webhookId && post.webhookId !== webhookIdOf(url)) continue;
        await patchWebhookMessage(url, post.messageId, { content: post.content });
      }
    }
  }
  await unwatchTwitchUser(result.twitchUserId);
}

/** The player's "announce me in #live" switch. False when not connected. */
export async function setStreamAnnounce(
  userId: string,
  on: boolean,
): Promise<boolean> {
  const res = await prisma.streamChannel.updateMany({
    where: { userId: userId },
    data: { announce: on },
  });
  return res.count === 1;
}

// ---------------------------------------------------------- watching (EventSub)

export type WatchResult = "watched" | "unconfigured" | "gone" | "failed";

/**
 * Ask Twitch to deliver this channel's events to our route. Each type that
 * already exists answers 409, which counts. `watchedAt` is set only when all
 * three are in place; the worker retries a channel that has none.
 */
export async function watchStreamChannel(
  channelId: string,
  nowMs = Date.now(),
): Promise<WatchResult> {
  const callback = eventsubCallbackUrl();
  const secret = process.env.TWITCH_EVENTSUB_SECRET;
  if (!twitchWatchConfigured() || !callback || !secret) return "unconfigured";
  const channel = await prisma.streamChannel.findUnique({
    where: { id: channelId },
    select: { twitchUserId: true },
  });
  if (!channel) return "gone";
  let ok = true;
  for (const { type, version } of EVENTSUB_TYPES) {
    const res = await createEventSubscription({
      type,
      version,
      twitchUserId: channel.twitchUserId,
      callback,
      secret,
    });
    if (res === "failed") ok = false;
  }
  if (!ok) return "failed";
  await prisma.streamChannel.updateMany({
    where: { id: channelId },
    data: { watchedAt: new Date(nowMs) },
  });
  return "watched";
}

/**
 * Delete this league's subscriptions for a channel nobody here has connected
 * any more. Both leagues may share one Twitch app, so only subscriptions with
 * our own callback are touched.
 */
async function unwatchTwitchUser(twitchUserId: string): Promise<void> {
  const callback = eventsubCallbackUrl();
  if (!twitchConfigured() || !callback) return;
  const stillConnected = await prisma.streamChannel.findUnique({
    where: { twitchUserId },
    select: { id: true },
  });
  if (stillConnected) return;
  const subs = await listEventSubscriptions(twitchUserId);
  if (!subs) return;
  for (const sub of subs) {
    if (sub.callback === callback) await deleteEventSubscription(sub.id);
  }
}

/** Twitch revoked a subscription (the player removed our app, Twitch gave up
 *  on our route): the channel is unwatched until the worker re-subscribes. */
export async function markChannelUnwatched(twitchUserId: string): Promise<void> {
  await prisma.streamChannel.updateMany({
    where: { twitchUserId: twitchUserId },
    data: { watchedAt: null },
  });
}

// ---------------------------------------------------------------- events

export type OnlineRecord = { liveStreamId: string; takeover: boolean };

/**
 * stream.online: record the broadcast. A redelivery finds its row. A stream
 * that comes back soon after the last one (or before Twitch said it ended)
 * takes over that stream's post: the old row ends at this start and hands
 * its message over, so the post is edited back to live with no new ping.
 * Null when nobody here has connected the channel.
 */
export async function recordStreamOnline(
  ev: Extract<EventsubEvent, { kind: "online" }>,
  nowMs = Date.now(),
): Promise<OnlineRecord | null> {
  const channel = await prisma.streamChannel.findUnique({
    where: { twitchUserId: ev.twitchUserId },
    select: { id: true, login: true, displayName: true },
  });
  if (!channel) return null;
  if (channel.login !== ev.login || channel.displayName !== ev.displayName) {
    await prisma.streamChannel.updateMany({
      where: { id: channel.id },
      data: { login: ev.login, displayName: ev.displayName },
    });
  }
  const startedAt = new Date(ev.startedAtMs);
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const existing = await prisma.liveStream.findUnique({
      where: { twitchStreamId: ev.streamId },
      select: { id: true },
    });
    if (existing) return { liveStreamId: existing.id, takeover: false };
    try {
      return await prisma.$transaction(async (tx) => {
        const created = await tx.liveStream.create({
          data: {
            channelId: channel.id,
            twitchStreamId: ev.streamId,
            startedAt,
          },
          select: { id: true },
        });
        // Twitch may send the new start before the old end: the new start is
        // the old stream's end.
        await tx.liveStream.updateMany({
          where: { channelId: channel.id, endedAt: null, id: { not: created.id } },
          data: { endedAt: startedAt },
        });
        const prev = await tx.liveStream.findFirst({
          where: {
            channelId: channel.id,
            id: { not: created.id },
            messageId: { not: null },
          },
          orderBy: [{ startedAt: "desc" }, { id: "desc" }],
          select: {
            id: true,
            endedAt: true,
            messageId: true,
            webhookId: true,
            startedAt: true,
            postStartedAt: true,
          },
        });
        if (
          !prev?.messageId ||
          !restartTakesOver(
            { endedAtMs: prev.endedAt?.getTime() ?? null, messageId: prev.messageId },
            ev.startedAtMs,
          )
        ) {
          return { liveStreamId: created.id, takeover: false };
        }
        await raceHook("liveStream.recordStreamOnline.beforeTakeover");
        const moved = await tx.liveStream.updateMany({
          where: { id: prev.id, messageId: prev.messageId },
          data: { messageId: null, webhookId: null },
        });
        // Past the first write: a refusal must throw, never return.
        if (moved.count !== 1) throw new LivePostMoved();
        await tx.liveStream.update({
          where: { id: created.id },
          data: {
            messageId: prev.messageId,
            webhookId: prev.webhookId,
            postStartedAt: prev.postStartedAt ?? prev.startedAt,
            postClaimedAt: new Date(nowMs),
          },
        });
        return { liveStreamId: created.id, takeover: true };
      });
    } catch (error) {
      if (isUniqueViolation(error) || error instanceof LivePostMoved) continue;
      throw error;
    }
  }
  const existing = await prisma.liveStream.findUnique({
    where: { twitchStreamId: ev.streamId },
    select: { id: true },
  });
  return existing ? { liveStreamId: existing.id, takeover: false } : null;
}

/** Store a stream's title and category (a channel read or channel.update). */
async function storeStreamInfo(
  liveStreamId: string,
  info: Pick<TwitchChannelInfo, "title" | "gameId" | "gameName">,
): Promise<void> {
  await prisma.liveStream.updateMany({
    where: { id: liveStreamId },
    data: { title: info.title, gameId: info.gameId, gameName: info.gameName },
  });
}

/**
 * After a stream.online response: read the stream's title and category (the
 * event carries neither), then post it, or edit a taken-over post back to
 * live. A failed read leaves the category unknown, which the worker reads
 * again.
 */
export async function afterStreamOnline(
  record: OnlineRecord,
  twitchUserId: string,
  nowMs = Date.now(),
): Promise<void> {
  const infos = await fetchChannelInfos([twitchUserId]);
  const info = infos?.get(twitchUserId);
  if (info) await storeStreamInfo(record.liveStreamId, info);
  if (record.takeover) {
    await refreshLivePost(record.liveStreamId);
  } else {
    await postLiveStream(record.liveStreamId, nowMs);
  }
}

/**
 * stream.offline: end the channel's open streams. Returns the streams this
 * call ended, whose posts `refreshLivePost` then closes.
 */
export async function recordStreamOffline(
  twitchUserId: string,
  nowMs = Date.now(),
): Promise<string[]> {
  const open = await prisma.liveStream.findMany({
    where: { channel: { twitchUserId }, endedAt: null },
    select: { id: true },
  });
  const ended: string[] = [];
  for (const { id } of open) {
    await raceHook("liveStream.recordStreamOffline.beforeEnd");
    if (await endLiveStream(id, nowMs)) ended.push(id);
  }
  return ended;
}

/** End one stream. True only for the call that ended it. */
async function endLiveStream(liveStreamId: string, nowMs: number): Promise<boolean> {
  const res = await prisma.liveStream.updateMany({
    where: { id: liveStreamId, endedAt: null },
    data: { endedAt: new Date(nowMs) },
  });
  return res.count === 1;
}

/**
 * channel.update: keep the open stream's title and category current. Returns
 * that stream so the caller can post it (a move into Dota 2) or refresh its
 * post; null when the channel isn't live.
 */
export async function recordChannelUpdate(
  ev: Extract<EventsubEvent, { kind: "update" }>,
): Promise<string | null> {
  const stream = await prisma.liveStream.findFirst({
    where: { channel: { twitchUserId: ev.twitchUserId }, endedAt: null },
    orderBy: [{ startedAt: "desc" }, { id: "desc" }],
    select: { id: true },
  });
  if (!stream) return null;
  await storeStreamInfo(stream.id, ev);
  return stream.id;
}

/** After a channel.update: post the stream if it now qualifies, else keep
 *  its post's title and category current. */
export async function afterChannelUpdate(
  liveStreamId: string,
  nowMs = Date.now(),
): Promise<void> {
  const row = await prisma.liveStream.findUnique({
    where: { id: liveStreamId },
    select: { messageId: true },
  });
  if (!row) return;
  if (row.messageId) await refreshLivePost(liveStreamId);
  else await postLiveStream(liveStreamId, nowMs);
}

// ---------------------------------------------------------------- the post

/** The player's team in the active season, for the post. */
async function teamNameFor(userId: string): Promise<string | null> {
  // Two active rows read as none (getActiveSeason never guesses).
  const season = await getActiveSeason();
  if (!season) return null;
  const team = await prisma.team.findFirst({
    where: {
      seasonId: season.id,
      withdrawn: false,
      OR: [{ captainId: userId }, { members: { some: { userId } } }],
    },
    orderBy: { id: "asc" },
    select: { name: true },
  });
  return team?.name ?? null;
}

type PostRow = {
  id: string;
  startedAt: Date;
  endedAt: Date | null;
  title: string;
  gameId: string;
  gameName: string;
  postClaimedAt: Date | null;
  messageId: string | null;
  webhookId: string | null;
  postStartedAt: Date | null;
  pinged: boolean;
  channelId: string;
  channel: { announce: boolean; login: string; userId: string; user: { name: string } };
};

async function loadPostRow(liveStreamId: string): Promise<PostRow | null> {
  return prisma.liveStream.findUnique({
    where: { id: liveStreamId },
    select: {
      id: true,
      startedAt: true,
      endedAt: true,
      title: true,
      gameId: true,
      gameName: true,
      postClaimedAt: true,
      messageId: true,
      webhookId: true,
      postStartedAt: true,
      pinged: true,
      channelId: true,
      channel: {
        select: {
          announce: true,
          login: true,
          userId: true,
          user: { select: { name: true } },
        },
      },
    },
  });
}

async function postInput(row: PostRow): Promise<LivePostInput> {
  return {
    name: row.channel.user.name,
    teamName: await teamNameFor(row.channel.userId),
    login: row.channel.login,
    title: row.title,
    gameName: row.gameName,
  };
}

export type PostOutcome =
  | "posted"
  | "skipped"
  | "unknown"
  | "claimed-elsewhere"
  | "failed";

/**
 * Post a live stream in #live, once. The claim on `postClaimedAt` is the one
 * enforcement point: of two deliveries (Twitch retries, the worker's retry)
 * only the claim's winner sends. A failed send hands the claim back for the
 * worker; a claim lost mid-send (the process stopped) is taken again after
 * LIVE_POST_CLAIM_LEASE_MS.
 */
export async function postLiveStream(
  liveStreamId: string,
  nowMs = Date.now(),
): Promise<PostOutcome> {
  const row = await loadPostRow(liveStreamId);
  if (!row || row.endedAt || row.messageId) return "skipped";
  const [url, roleId, gamesRaw] = await Promise.all([
    getLiveWebhookUrl(),
    getLivePingRoleId(),
    getSetting(SETTING_KEYS.LIVE_GAMES),
  ]);
  const verdict = livePostVerdict({
    announce: row.channel.announce,
    webhookConfigured: !!url,
    games: parseLiveGames(gamesRaw),
    gameId: row.gameId,
    startedAtMs: row.startedAt.getTime(),
    nowMs,
  });
  if (verdict === "unknown") return "unknown";
  if (verdict !== "post" || !url) return "skipped";

  const claimedAt = new Date(nowMs);
  await raceHook("liveStream.postLiveStream.beforeClaim");
  let claim = await prisma.liveStream.updateMany({
    where: { id: row.id, messageId: null, endedAt: null, postClaimedAt: null },
    data: { postClaimedAt: claimedAt },
  });
  if (claim.count === 0) {
    claim = await prisma.liveStream.updateMany({
      where: {
        id: row.id,
        messageId: null,
        endedAt: null,
        postClaimedAt: { lt: new Date(nowMs - LIVE_POST_CLAIM_LEASE_MS) },
      },
      data: { postClaimedAt: claimedAt },
    });
  }
  if (claim.count === 0) return "claimed-elsewhere";

  const pingedRecently =
    (await prisma.liveStream.count({
      where: {
        channelId: row.channelId,
        id: { not: row.id },
        pinged: true,
        startedAt: { gte: new Date(nowMs - LIVE_PING_COOLDOWN_MS) },
      },
    })) > 0;
  const ping = livePingVerdict({ roleId, pingedRecently });
  const pingRoleId = ping ? roleId : null;
  const content = liveStreamMessage({ ...(await postInput(row)), pingRoleId });
  const sent = await postLiveStreamMessage(url, content, pingRoleId);
  await raceHook("liveStream.postLiveStream.afterSend");
  if (!sent) {
    await prisma.liveStream.updateMany({
      where: { id: row.id, postClaimedAt: claimedAt, messageId: null },
      data: { postClaimedAt: null },
    });
    return "failed";
  }
  const stored = await prisma.liveStream.updateMany({
    where: { id: row.id, postClaimedAt: claimedAt, messageId: null },
    data: {
      messageId: sent.id,
      webhookId: webhookIdOf(url),
      postStartedAt: row.startedAt,
      pinged: ping,
    },
  });
  if (stored.count === 0) {
    // Our claim outlived its lease and someone else took the stream: this
    // copy is the duplicate, so take it back down.
    await deleteWebhookMessage(url, sent.id);
    return "claimed-elsewhere";
  }
  // The stream may have ended while Discord was answering; the end saw no
  // message to close, so close it here.
  const after = await prisma.liveStream.findUnique({
    where: { id: row.id },
    select: { endedAt: true },
  });
  if (after?.endedAt) await refreshLivePost(row.id);
  return "posted";
}

/**
 * Rewrite a stream's post to what it is now: live (title and category kept
 * current; the edit never pings) or ended ("was live for 2h 13m"). A post a
 * different saved webhook sent can't be edited and is left alone.
 */
export async function refreshLivePost(liveStreamId: string): Promise<void> {
  const row = await loadPostRow(liveStreamId);
  if (!row?.messageId) return;
  const url = await getLiveWebhookUrl();
  if (!url) return;
  if (row.webhookId && row.webhookId !== webhookIdOf(url)) return;
  const input = await postInput(row);
  const content = row.endedAt
    ? liveStreamEndedMessage({
        ...input,
        durationMs:
          row.endedAt.getTime() - (row.postStartedAt ?? row.startedAt).getTime(),
      })
    : liveStreamMessage({
        ...input,
        pingRoleId: row.pinged ? await getLivePingRoleId() : null,
      });
  await patchWebhookMessage(url, row.messageId, { content });
}

// ---------------------------------------------------------------- the worker

export type LiveStreamWorkerOutcome = {
  ran: boolean;
  closed: number;
  posted: number;
  watched: number;
};

/**
 * The automation worker's look at live streams, at most every
 * LIVE_STREAM_CHECK_SECONDS and only when a channel is connected: close
 * streams Twitch never said ended, post streams whose post failed or whose
 * category was unknown, watch channels Twitch isn't watching yet, and once a
 * day check that Twitch still holds every subscription. No automation-gate
 * wake of its own, like the Discord roles: it rides the worker's passes,
 * which the gate keeps at least hourly.
 */
export async function syncLiveStreamsFromWorker(
  nowMs = Date.now(),
  opts: { deadlineAtMs?: number } = {},
): Promise<LiveStreamWorkerOutcome> {
  const outcome: LiveStreamWorkerOutcome = {
    ran: false,
    closed: 0,
    posted: 0,
    watched: 0,
  };
  const connected = await prisma.streamChannel.count();
  if (connected === 0) return outcome;
  if (
    !(await claimThrottle(
      SETTING_KEYS.LIVE_STREAM_CHECK_AT,
      LIVE_STREAM_CHECK_SECONDS,
      nowMs,
    ))
  ) {
    return outcome;
  }
  outcome.ran = true;
  const timeLeft = () =>
    opts.deadlineAtMs === undefined || Date.now() < opts.deadlineAtMs;

  const stale = await prisma.liveStream.findMany({
    where: {
      endedAt: null,
      startedAt: { lt: new Date(nowMs - LIVE_STREAM_STALE_MS) },
    },
    orderBy: [{ startedAt: "asc" }, { id: "asc" }],
    take: LIVE_STREAM_WORK_MAX,
    select: { id: true },
  });
  for (const { id } of stale) {
    if (!timeLeft()) return outcome;
    if (await endLiveStream(id, nowMs)) {
      outcome.closed += 1;
      await refreshLivePost(id);
    }
  }

  const pending = await prisma.liveStream.findMany({
    where: {
      endedAt: null,
      messageId: null,
      startedAt: { gte: new Date(nowMs - LIVE_POST_WINDOW_MS) },
      OR: [
        { postClaimedAt: null },
        { postClaimedAt: { lt: new Date(nowMs - LIVE_POST_CLAIM_LEASE_MS) } },
      ],
    },
    orderBy: [{ startedAt: "asc" }, { id: "asc" }],
    take: LIVE_STREAM_WORK_MAX,
    select: { id: true, gameId: true, channel: { select: { twitchUserId: true } } },
  });
  const unknown = pending.filter((p) => !p.gameId);
  if (unknown.length > 0 && twitchConfigured() && timeLeft()) {
    const infos = await fetchChannelInfos(
      unknown.map((p) => p.channel.twitchUserId),
    );
    for (const p of unknown) {
      const info = infos?.get(p.channel.twitchUserId);
      if (info) await storeStreamInfo(p.id, info);
    }
  }
  for (const p of pending) {
    if (!timeLeft()) return outcome;
    if ((await postLiveStream(p.id, nowMs)) === "posted") outcome.posted += 1;
  }

  if (!twitchWatchConfigured()) return outcome;
  const unwatched = await prisma.streamChannel.findMany({
    where: { watchedAt: null },
    orderBy: [{ connectedAt: "asc" }, { id: "asc" }],
    take: 3,
    select: { id: true },
  });
  for (const { id } of unwatched) {
    if (!timeLeft()) return outcome;
    if ((await watchStreamChannel(id, nowMs)) === "watched") outcome.watched += 1;
  }
  if (
    timeLeft() &&
    (await claimThrottle(
      SETTING_KEYS.LIVE_STREAM_WATCH_AT,
      LIVE_STREAM_WATCH_SECONDS,
      nowMs,
    ))
  ) {
    outcome.watched += await reconcileWatches(nowMs, timeLeft);
  }
  return outcome;
}

/**
 * Compare this league's subscriptions with its connected channels: drop
 * those for channels nobody connects any more, and redo any channel missing
 * a live subscription (Twitch revokes them when our route keeps failing).
 * Does nothing on a partial list.
 */
async function reconcileWatches(
  nowMs: number,
  timeLeft: () => boolean,
): Promise<number> {
  const callback = eventsubCallbackUrl();
  if (!callback) return 0;
  const all = await listEventSubscriptions();
  if (!all) return 0;
  const ours = all.filter((s) => s.callback === callback);
  const channels = await prisma.streamChannel.findMany({
    select: { id: true, twitchUserId: true },
    orderBy: { id: "asc" },
  });
  const connected = new Set(channels.map((c) => c.twitchUserId));
  for (const sub of ours) {
    if (!timeLeft()) return 0;
    const orphan = !sub.twitchUserId || !connected.has(sub.twitchUserId);
    if (orphan || !subscriptionLive(sub.status)) {
      await deleteEventSubscription(sub.id);
    }
  }
  let watched = 0;
  for (const channel of channels) {
    if (!timeLeft()) break;
    const live = new Set(
      ours
        .filter(
          (s) => s.twitchUserId === channel.twitchUserId && subscriptionLive(s.status),
        )
        .map((s) => s.type),
    );
    if (EVENTSUB_TYPES.every((t) => live.has(t.type))) continue;
    if ((await watchStreamChannel(channel.id, nowMs)) === "watched") watched += 1;
  }
  return watched;
}

// ---------------------------------------------------------------- reads

export type MyStreamChannel = {
  login: string;
  displayName: string;
  announce: boolean;
  watched: boolean;
  liveNow: boolean;
};

/** /me's Streaming card: the viewer's channel, from the database only. */
export async function loadMyStreamChannel(
  userId: string,
): Promise<MyStreamChannel | null> {
  const row = await prisma.streamChannel.findUnique({
    where: { userId },
    select: {
      login: true,
      displayName: true,
      announce: true,
      watchedAt: true,
      streams: { where: { endedAt: null }, select: { id: true }, take: 1 },
    },
  });
  if (!row) return null;
  return {
    login: row.login,
    displayName: row.displayName,
    announce: row.announce,
    watched: row.watchedAt !== null,
    liveNow: row.streams.length > 0,
  };
}

export type LiveStreamAdminChannel = {
  userId: string;
  name: string;
  login: string;
  announce: boolean;
  watched: boolean;
  liveNow: boolean;
};

export type LiveStreamAdminStatus = {
  twitchConfigured: boolean;
  watchConfigured: boolean;
  webhook: { configured: boolean; masked: string };
  pingRoleId: string | null;
  games: LiveGames;
  channels: LiveStreamAdminChannel[];
};

/** /admin's Live streams card, from the database and env only. */
export async function getLiveStreamAdminStatus(): Promise<LiveStreamAdminStatus> {
  const [url, pingRoleId, gamesRaw, channels] = await Promise.all([
    getLiveWebhookUrl(),
    getLivePingRoleId(),
    getSetting(SETTING_KEYS.LIVE_GAMES),
    prisma.streamChannel.findMany({
      orderBy: [{ login: "asc" }, { id: "asc" }],
      select: {
        userId: true,
        login: true,
        announce: true,
        watchedAt: true,
        user: { select: { name: true } },
        streams: { where: { endedAt: null }, select: { id: true }, take: 1 },
      },
    }),
  ]);
  return {
    twitchConfigured: twitchConfigured(),
    watchConfigured: twitchWatchConfigured(),
    webhook: { configured: !!url, masked: maskWebhookUrl(url) },
    pingRoleId,
    games: parseLiveGames(gamesRaw),
    channels: channels.map((c) => ({
      userId: c.userId,
      name: c.user.name,
      login: c.login,
      announce: c.announce,
      watched: c.watchedAt !== null,
      liveNow: c.streams.length > 0,
    })),
  };
}
