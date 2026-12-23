import type { Prisma } from "@prisma/client";
import { activeStreamMatch, readStreamKind, STREAM_RECONNECT_MS, streamIsFresh,
  streamMatchSelect, type MatchStream } from "./match-stream";
import { prisma } from "./prisma";
import { isTwitchId, isTwitchLogin, TWITCH_DOTA_GAME_ID, twitchConfigured } from "./twitch";

/** Worker projection of the same verified league feeds used on TV. Read the
 * newest row even if a previous stream still matches the freshness filter.
 * No Helix checks here, no personal streams, no unverified announcements. */
export async function verifiedCastStreams(now: number, where: Prisma.MatchWhereInput = {}): Promise<MatchStream[]> {
  if (!twitchConfigured()) return [];
  const channels = await prisma.streamChannel.findMany({
    where: {
      matchId: { not: null }, match: { ...where, season: { isActive: true }, forfeit: false, status: { not: "COMPLETED" } },
      streams: { some: { endedAt: null, gameId: TWITCH_DOTA_GAME_ID,
        verifiedAt: { gt: new Date(now - STREAM_RECONNECT_MS) } } },
    },
    take: 128, orderBy: [{ matchSelectedAt: "asc" }, { id: "asc" }],
    select: {
      login: true, twitchUserId: true, matchSelectedAt: true, matchKind: true,
      user: { select: { name: true } }, match: { select: streamMatchSelect },
      streams: { orderBy: [{ startedAt: "desc" }, { id: "desc" }], take: 1,
        select: { startedAt: true, endedAt: true, verifiedAt: true, gameId: true } },
    },
  });
  return channels.flatMap(channel => {
    const match = activeStreamMatch(channel, now);
    const latest = channel.streams[0];
    if (!match || !latest || latest.endedAt || latest.startedAt.getTime() > now ||
        !channel.matchSelectedAt || channel.matchSelectedAt.getTime() > now ||
        latest.gameId !== TWITCH_DOTA_GAME_ID || !streamIsFresh(latest.verifiedAt, now) ||
        !isTwitchId(channel.twitchUserId) || !isTwitchLogin(channel.login)) return [];
    return [{ match, name: channel.user.name || channel.login, login: channel.login, kind: readStreamKind(channel.matchKind) }];
  });
}
