import { cache } from "react";
import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { getLiveWebhookUrl } from "./discord";
import { retrySerializable } from "./serializable-retry";
import { runAfterResponse } from "./after-response";
import { invalidateAutomationGateBestEffort } from "./automation-gate-invalidation";
import { afterChannelUpdate, recordStreamOnline } from "./live-stream-service";
import {
  activeStreamMatch, streamMatch, streamMatchSelect, streamIsFresh,
  STREAM_EARLY_MS, STREAM_NIGHT_MS,
  readStreamKind, streamKindLabel, type MatchStreams, type StreamKind,
} from "./match-stream";
import { isTwitchId, isTwitchLogin, TWITCH_DOTA_GAME_ID, twitchConfigured, type TwitchLiveStream } from "./twitch";
import { fetchLiveStreams } from "./twitch-api";
import type { ActionResult } from "./action-result";

const channelSelect = {
  id: true, userId: true, twitchUserId: true, login: true,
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
  const creators: { kind: "streamer"; subjectId: string; label: string }[] = [];
  if (!twitchConfigured()) return { coverage: null, creators };
  const [channels, fixtures, webhook] = await Promise.all([
    prisma.streamChannel.findMany({
      where: { OR: [{ matchId: { not: null } }, ...(userId ? [{ userId }] : [])] },
      orderBy: [{ matchSelectedAt: "asc" }, { id: "asc" }],
      select: { ...channelSelect, user: { select: { name: true } } },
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
    streams: [], mine: null, discord: !!webhook,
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
    if (match && state === "live") {
      if (isTwitchId(channel.twitchUserId) && isTwitchLogin(login)) {
        creators.push({ kind: "streamer", subjectId: channel.twitchUserId, label: login });
      }
      result.streams.push({ login, name: channel.user.name || login, match, kind });
    }
    if (userId && userId === channel.userId) {
      result.mine = { login, matchId: match?.id ?? null, state, kind };
    }
  }
  return { coverage: result, creators };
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
  let streamId = latest?.endedAt ? undefined : latest?.id;
  // Players often start OBS *before* linking their account, so waiting for
  // the next online event would miss their entire broadcast.
  if (matchId && (!streamId || !streamIsFresh(latest.verifiedAt, nowMs))) {
    const batch = await fetchLiveStreams([channel.twitchUserId], AbortSignal.timeout(3000));
    if (batch) streamId = await reconcile(channel, batch.get(channel.twitchUserId), nowMs);
  }
  invalidateAutomationGateBestEffort();
  const id = streamId;
  if (id) await runAfterResponse(() => afterChannelUpdate(id, nowMs));
  if (editing) return { ok: true, message: `Stream type updated to ${streamKindLabel(kind)}.` };
  return { ok: true, message: matchId
    ? "Series selected. Your listing appears when Twitch shows you live in Dota 2."
    : "Match sharing stopped. Your Twitch broadcast is unchanged." };
}

/** Run on the league's existing minute worker. Only selected channels cost a lookup. */
export async function syncMatchStreams(nowMs: number, deadlineAtMs?: number): Promise<void> {
  if (!twitchConfigured()) return;
  const remaining = () => deadlineAtMs === undefined ? Infinity : deadlineAtMs - Date.now();
  const channels = await prisma.streamChannel.findMany({
    where: { matchId: { not: null } },
    select: channelSelect, orderBy: { id: "asc" },
  });
  const active: Channel[] = [];
  for (const channel of channels) {
    if (remaining() <= 0) return;
    if (activeStreamMatch(channel, nowMs)) {
      active.push(channel);
      continue;
    }
    const cleared = await prisma.streamChannel.updateMany({
      where: { id: channel.id, matchId: channel.matchId, matchSelectedAt: channel.matchSelectedAt },
      data: { matchId: null, matchSelectedAt: null, matchKind: null },
    });
    const latest = channel.streams[0];
    if (cleared.count && latest) await afterChannelUpdate(latest.id, nowMs);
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
}
