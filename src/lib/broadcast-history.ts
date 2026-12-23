import type { LiveStream, StreamChannel } from "@prisma/client";
import { prisma } from "./prisma";
import { activeStreamMatch, readStreamKind, streamIsFresh } from "./match-stream";
import { isTwitchId, isTwitchLogin, TWITCH_DOTA_GAME_ID } from "./twitch";
import { fetchArchiveVideos } from "./twitch-api";

type Observation = Pick<LiveStream, "channelId" | "startedAt" | "endedAt" | "gameId" | "verifiedAt" | "twitchStreamId"> & {
  channel: Pick<StreamChannel, "login" | "matchKind" | "twitchUserId"> & Parameters<typeof activeStreamMatch>[0];
};

// The DB key deduplicates across processes. Skip repeat writes on each minute tick.
const recorded = new Map<string, string>();

export async function rememberBroadcast(row: Observation, nowMs: number) {
  const { channel, channelId, twitchStreamId, startedAt } = row;
  const match = activeStreamMatch(channel, nowMs);
  if (!match || !channel.matchSelectedAt || row.endedAt || row.gameId !== TWITCH_DOTA_GAME_ID ||
    !isTwitchId(twitchStreamId) || !isTwitchId(channel.twitchUserId) || !isTwitchLogin(channel.login) ||
    !streamIsFresh(row.verifiedAt, nowMs)) return;
  const key = { channelId, matchId: match.id, twitchStreamId };
  const cacheKey = JSON.stringify(key);
  const kind = readStreamKind(channel.matchKind) ?? "spectator";
  if (recorded.get(cacheKey) === kind) return;
  await prisma.broadcast.upsert({
    where: { channelId_matchId_twitchStreamId: key },
    create: { ...key, kind, startedAt, airedAt: new Date(Math.max(+startedAt, +channel.matchSelectedAt, row.verifiedAt?.getTime() ?? 0)) },
    update: { kind },
  });
  if (recorded.size >= 512) recorded.clear();
  recorded.set(cacheKey, kind);
}

const DAY = 86_400_000;
export const REPLAY_WINDOW = 90 * DAY;

// Match only exact Twitch broadcast IDs. Multiple series can share one VOD.
// Leave links untouched on outages. Deleted/private archives disappear on recheck.
export async function refreshArchive(channelId: string, nowMs: number) {
  const rows = await prisma.broadcast.findMany({
    where: { channelId, channel: { archiveVods: true }, airedAt: { gt: new Date(nowMs - REPLAY_WINDOW) } },
    orderBy: [{ checkedAt: { sort: "asc", nulls: "first" } }, { airedAt: "desc" }, { id: "desc" }], take: 100,
    select: { id: true, twitchStreamId: true, airedAt: true, startedAt: true, channel: { select: { twitchUserId: true } } },
  });
  if (!rows.length) return 0;
  const videos = await fetchArchiveVideos(rows[0].channel.twitchUserId);
  if (!videos) {
    // Yield our slot to other casters, but never remove links during an outage.
    await prisma.broadcast.updateMany({
      where: { id: { in: rows.map(r => r.id) }, channel: { archiveVods: true } },
      data: { checkedAt: new Date(nowMs) },
    });
    return null;
  }
  let count = 0;
  const byStream = new Map<string, string[]>();
  const missing: string[] = [];
  for (const row of rows) {
    const video = videos.get(row.twitchStreamId);
    if (!video || +row.airedAt - +row.startedAt >= video.durationSecs * 1000) {
      missing.push(row.id);
      continue;
    }
    const ids = byStream.get(row.twitchStreamId) ?? [];
    ids.push(row.id);
    byStream.set(row.twitchStreamId, ids);
  }
  const updates = [];
  for (const [streamId, ids] of byStream) {
    const video = videos.get(streamId)!;
    count += ids.length;
    updates.push(prisma.broadcast.updateMany({
      where: { id: { in: ids }, channel: { archiveVods: true } },
      data: { ...video, checkedAt: new Date(nowMs) },
    }));
  }
  if (missing.length) updates.push(prisma.broadcast.updateMany({
    where: { id: { in: missing }, channel: { archiveVods: true } },
    data: { videoId: null, durationSecs: null, checkedAt: new Date(nowMs) },
  }));
  await prisma.$transaction(updates);
  return count;
}

// Piggyback only on already-active worker runs. Never wake an idle league.
let lastAttempt = 0;
export async function checkNextArchive(nowMs: number) {
  if (nowMs - lastAttempt < 15 * 60_000 && nowMs >= lastAttempt) return;
  lastAttempt = nowMs;
  const next = await prisma.broadcast.findFirst({
    where: {
      channel: { archiveVods: true },
      airedAt: { gt: new Date(nowMs - REPLAY_WINDOW), lt: new Date(nowMs - 10 * 60_000) },
      OR: [
        { checkedAt: null },
        { airedAt: { gt: new Date(nowMs - DAY) }, checkedAt: { lt: new Date(nowMs - 3600_000) } },
        { checkedAt: { lt: new Date(nowMs - DAY) } },
      ],
    },
    orderBy: { checkedAt: { sort: "asc", nulls: "first" } },
    select: { channelId: true },
  });
  if (next) await refreshArchive(next.channelId, nowMs);
}
