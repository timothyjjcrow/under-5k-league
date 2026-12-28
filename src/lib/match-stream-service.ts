import { checkNextArchive } from "./broadcast-history";
import { cache } from "react";
import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { getLiveWebhookUrl } from "./discord";
import { retrySerializable } from "./serializable-retry";
import { runAfterResponse } from "./after-response";
import { invalidateAutomationGateBestEffort } from "./automation-gate-invalidation";
import { afterChannelUpdate, recordStreamOnline, refreshLivePost } from "./live-stream-service";
import {
  activeStreamMatch, streamMatch, streamMatchSelect, streamIsFresh, streamMonitorWhere,
  STREAM_EARLY_MS, STREAM_NIGHT_MS,
  readStreamKind, streamKindLabel, type MatchStreams, type StreamKind,
} from "./match-stream";
import { isTwitchId, isTwitchLogin, TWITCH_DOTA_GAME_ID, twitchConfigured, type TwitchLiveStream } from "./twitch";
import { fetchLiveStreams } from "./twitch-api";
import type { ActionResult } from "./action-result";

const channelSelect = {
  id: true, userId: true, twitchUserId: true, login: true, shareDota: true, announce: true,
  matchId: true, matchSelectedAt: true, matchKind: true,
  match: { select: streamMatchSelect },
  streams: {
    orderBy: [{ startedAt: "desc" }, { id: "desc" }],
    take: 1,
    select: { id: true, gameId: true, endedAt: true, verifiedAt: true, startedAt: true },
  },
} satisfies Prisma.StreamChannelSelect;

type Channel = Prisma.StreamChannelGetPayload<{ select: typeof channelSelect }>;

// Public reads never contact Twitch, include pending channels or expose
// someone else's connection, selection or notification preferences.
export async function loadMatchStreams(
  userId?: string, nowMs = Date.now(),
): Promise<MatchStreams | null> {
  return (await loadTvCoverage(userId, nowMs)).coverage;
}

// Resolve follow targets from precisely the verified channel shown on TV.
// Logins can be reassigned. Never look up a Twitch identity by login alone.
export async function loadTvCoverage(userId?: string, nowMs = Date.now()) {
  const creators: { kind: "streamer"; subjectId: string; label: string; ownerId: string }[] = [];
  // Keep verification times out of the public rows and their change cursor.
  const verifiedAtMs: Record<string, number> = {};
  if (!twitchConfigured()) return { coverage: null, creators, verifiedAtMs };
  const [channels, fixtures, webhook] = await Promise.all([
    prisma.streamChannel.findMany({
      where: { OR: [
        { matchId: { not: null } },
        { shareDota: true, streams: { some: { endedAt: null } } },
        ...(userId ? [{ userId }] : []),
      ] },
      orderBy: [{ matchSelectedAt: "asc" }, { id: "asc" }],
      select: { ...channelSelect, user: { select: { name: true, avatar: true } } },
    }),
    prisma.match.findMany({
      where: {
        season: { isActive: true }, status: { not: "COMPLETED" }, forfeit: false,
        scheduledAt: { gt: new Date(nowMs - STREAM_NIGHT_MS), lte: new Date(nowMs + STREAM_EARLY_MS) },
      },
      orderBy: [{ scheduledAt: "asc" }, { id: "asc" }],
      select: {
        ...streamMatchSelect,
        castPlans: userId ? { where: { channel: { userId } }, select: { kind: true } } : false,
      },
    }),
    userId ? getLiveWebhookUrl() : null,
  ]);
  const result: MatchStreams = {
    streams: [], players: [], mine: null, discord: !!webhook,
    choices: fixtures.flatMap((fixture) => {
      const match = streamMatch(fixture, nowMs);
      const plannedKind = readStreamKind(fixture.castPlans?.[0]?.kind);
      return match ? [{ ...match, ...(plannedKind && { plannedKind }) }] : [];
    }),
  };
  for (const channel of channels) {
    const { login, streams: [latest] } = channel;
    const match = activeStreamMatch(channel, nowMs);
    const fresh = latest && !latest.endedAt && streamIsFresh(latest.verifiedAt, nowMs);
    const state = !match ? "idle" : !fresh || !latest.gameId ? "waiting"
      : latest.gameId === TWITCH_DOTA_GAME_ID ? "live" : "category";
    const kind = match ? readStreamKind(channel.matchKind) : undefined;
    if ((match || channel.shareDota) && fresh && latest.verifiedAt &&
        latest.gameId === TWITCH_DOTA_GAME_ID && isTwitchId(channel.twitchUserId) && isTwitchLogin(login)) {
      verifiedAtMs[channel.userId] = latest.verifiedAt.getTime();
      const name = channel.user.name || login;
      if (match) {
        // Following a caster is about league fixtures, not personal sessions.
        creators.push({ kind: "streamer", subjectId: channel.twitchUserId, label: login, ownerId: channel.userId });
        result.streams.push({ login, name, match, kind, userId: channel.userId, avatarUrl: channel.user.avatar });
      } else {
        result.players.push({ login, name, userId: channel.userId, avatarUrl: channel.user.avatar });
      }
    }
    if (userId && userId === channel.userId) {
      result.mine = { login, matchId: match?.id ?? null, state, kind, shareDota: channel.shareDota };
    }
  }
  return { coverage: result, creators, verifiedAtMs };
}

export const getMatchStreams = cache(async (userId?: string) => loadMatchStreams(userId));

// Apply a successful Helix snapshot to the observed broadcast. A late HTTP
// response must never close a newer broadcast or undo a later offline event.
async function reconcile(
  channel: Channel, live: TwitchLiveStream | undefined, nowMs: number,
): Promise<string | undefined> {
  const latest = channel.streams[0];
  if (!live) {
    if (!latest || latest.endedAt) return;
    const ended = await prisma.liveStream.updateMany({
      where: { id: latest.id, endedAt: null, verifiedAt: latest.verifiedAt },
      data: { endedAt: new Date(nowMs) },
    });
    return ended.count ? latest.id : undefined;
  }
  if (latest && live.startedAtMs < latest.startedAt.getTime()) return;
  const recorded = await recordStreamOnline({ ...live, kind: "online" }, nowMs);
  if (!recorded) return;
  // Twitch can briefly omit a channel while its encoder reconnects. Only a
  // positive read begun AFTER that end can restore the exact same broadcast,
  // and only if another stream hasn't already taken its place.
  const observedEnd = latest?.id === recorded.liveStreamId ? latest.endedAt : null;
  if (observedEnd && observedEnd.getTime() >= nowMs) return;
  const updated = await prisma.liveStream.updateMany({
    where: {
      id: recorded.liveStreamId, channelId: channel.id, endedAt: observedEnd,
      channel: observedEnd ? { streams: { none: { endedAt: null } } } : undefined,
      OR: [{ verifiedAt: null }, { verifiedAt: { lte: new Date(nowMs) } }],
    },
    data: {
      endedAt: null, verifiedAt: new Date(nowMs),
      title: live.title, gameId: live.gameId, gameName: live.gameName,
    },
  });
  return updated.count ? recorded.liveStreamId : undefined;
}

// A player may already be broadcasting when they connect Twitch. Reuse a
// fresh observation on opt-in, or ask Twitch directly on an explicit check.
async function checkBroadcast(channel: Channel, nowMs: number, force = false) {
  const latest = channel.streams[0];
  if (!force && latest && !latest.endedAt && latest.gameId && streamIsFresh(latest.verifiedAt, nowMs)) {
    return { id: latest.id, live: true, gameId: latest.gameId };
  }
  const batch = await fetchLiveStreams([channel.twitchUserId], AbortSignal.timeout(3000));
  if (!batch) return null;
  const live = batch.get(channel.twitchUserId);
  const id = await reconcile(channel, live, nowMs);
  return { id, live: !!live, gameId: live?.gameId };
}

/** The streamer's public Dota 2 preference never changes their Discord
 * consent or selected match. Bind the form to the exact linked channel so
 * an old tab cannot opt a replacement channel into public listings. */
export async function updatePlayerStream(
  userId: string, channelId: string, intent: "show" | "hide" | "check", nowMs = Date.now(),
): Promise<ActionResult> {
  const where = { id: channelId, userId };
  const changed = { error: "Your Twitch connection changed. Refresh and try again." };
  if (intent !== "check") {
    const saved = await prisma.streamChannel.updateMany({ where, data: { shareDota: intent === "show" } });
    if (!saved.count) return changed;
    invalidateAutomationGateBestEffort();
  }
  const channel = await prisma.streamChannel.findUnique({ where, select: channelSelect });
  if (!channel) return changed;
  if (intent === "hide") {
    const latest = channel.streams[0];
    // Remove the TV link from an existing alert without creating a new one.
    if (latest && !latest.endedAt) await runAfterResponse(() => refreshLivePost(latest.id, nowMs));
    return { ok: true, message: "Player streams hidden. Match sharing and Discord alerts are unchanged." };
  }
  const result = await checkBroadcast(channel, nowMs, intent === "check");
  if (!result) {
    return intent === "check"
      ? { error: "Twitch didn’t respond. Try again in a moment." }
      : { ok: true, message: "TV sharing enabled. Twitch didn’t respond. Use Check Twitch if you’re already live." };
  }
  const { id, live, gameId } = result;
  if (id) {
    invalidateAutomationGateBestEffort();
    await runAfterResponse(() => afterChannelUpdate(id, nowMs));
  }
  if (intent === "show") {
    return { ok: true, message: "Your live Dota 2 streams will appear on TV and Home." };
  }
  if (!live) return { ok: true, message: "Twitch shows your channel offline." };
  if (!id) return { error: "Your broadcast changed. Check Twitch again." };
  return { ok: true, message: gameId === TWITCH_DOTA_GAME_ID
    ? "Twitch confirmed you’re live in Dota 2."
    : "You’re live, but Twitch hasn’t confirmed the Dota 2 category." };
}

/** One selection per owner. A second tab cannot silently move or stop a newer selection. */
export async function chooseMatchStream(
  userId: string, matchId: string | null, previousMatchId: string | null,
  nowMs = Date.now(), kind?: StreamKind, previousKind?: StreamKind,
): Promise<ActionResult> {
  const editing = !!matchId && matchId === previousMatchId;
  const result = await retrySerializable(() => prisma.$transaction(async (tx) => {
    const channel = await tx.streamChannel.findUnique({ where: { userId }, select: channelSelect });
    if (!channel) return { error: "Connect Twitch first." };
    const current = activeStreamMatch(channel, nowMs);
    if ((current?.id ?? null) !== previousMatchId && channel.matchId !== previousMatchId) {
      return { error: "Your stream selection changed. Refresh and try again." };
    }
    // An old update button must not renew a selection that expired or
    // overwrite a newer edit made in another tab.
    if (editing && (!current || !kind ||
        (previousKind && previousKind !== (readStreamKind(channel.matchKind) ?? "spectator")))) {
      return { error: "Your stream type or match changed. Refresh and try again." };
    }
    if (matchId) {
      const match = await tx.match.findUnique({ where: { id: matchId }, select: streamMatchSelect });
      if (!match || !streamMatch(match, nowMs)) {
        return { error: "That series is no longer available to stream." };
      }
    }
    await tx.streamChannel.update({
      where: { id: channel.id },
      data: editing
        ? { matchKind: kind }
        : {
            matchId, matchSelectedAt: matchId ? new Date(nowMs) : null,
            matchKind: matchId ? kind ?? null : null,
          },
    });
    return { channel };
  }, { isolationLevel: "Serializable" }));

  if (!result.channel) return { error: result.error };
  const channel = result.channel;
  const latest = channel.streams[0];
  const checked = matchId ? await checkBroadcast(channel, nowMs) : null;
  // A failed check still needs to withdraw an expired post for the old match.
  const id = checked ? checked.id : latest?.endedAt ? undefined : latest?.id;
  invalidateAutomationGateBestEffort();
  if (id) await runAfterResponse(() => afterChannelUpdate(id, nowMs));
  if (editing) return { ok: true, message: `Stream type updated to ${streamKindLabel(kind)}.` };
  return { ok: true, message: matchId
    ? "Series selected. Your listing appears when Twitch shows you live in Dota 2."
    : channel.shareDota
      ? "Match sharing stopped. Your live Dota 2 stream stays on TV under Player streams."
      : "Match sharing stopped. Your Twitch broadcast is unchanged." };
}

/** Run on the existing minute worker for selections and active player streams. */
export async function syncMatchStreams(nowMs: number, deadlineAtMs?: number): Promise<void> {
  if (!twitchConfigured()) return;
  const remaining = () => deadlineAtMs === undefined ? Infinity : deadlineAtMs - Date.now();
  const discord = !!(await getLiveWebhookUrl());
  const channels = await prisma.streamChannel.findMany({
    where: streamMonitorWhere(nowMs, discord),
    select: channelSelect, orderBy: { id: "asc" },
  });
  const active: Channel[] = [];
  for (const channel of channels) {
    if (remaining() <= 0) return;
    if (!channel.matchId || activeStreamMatch(channel, nowMs)) {
      active.push(channel);
      continue;
    }
    const cleared = await prisma.streamChannel.updateMany({
      where: { id: channel.id, matchId: channel.matchId, matchSelectedAt: channel.matchSelectedAt },
      data: { matchId: null, matchSelectedAt: null, matchKind: null },
    });
    const latest = channel.streams[0];
    if (!cleared.count) continue;
    if (latest && !latest.endedAt && (channel.shareDota || (discord && channel.announce))) {
      active.push(channel);
    } else if (latest) {
      await afterChannelUpdate(latest.id, nowMs);
    }
  }
  for (let i = 0; i < active.length && remaining() > 0; i += 100) {
    const group = active.slice(i, i + 100);
    const batch = await fetchLiveStreams(
      group.map((channel) => channel.twitchUserId),
      AbortSignal.timeout(Math.max(1, Math.min(5000, remaining()))),
    );
    for (const channel of group) {
      if (remaining() <= 0) return;
      // A provider failure isn't proof anyone went offline. Let verification
      // expire, then hide the listing until the next successful read.
      const id = batch
        ? await reconcile(channel, batch.get(channel.twitchUserId), nowMs)
        : channel.streams[0]?.id;
      if (id) await afterChannelUpdate(id, nowMs);
    }
  }
  if (remaining() > 3000) {
    await checkNextArchive(nowMs).catch(() => console.warn("Could not update Twitch replays"));
  }
}
