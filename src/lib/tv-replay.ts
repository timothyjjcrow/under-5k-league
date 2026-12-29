import { REPLAY_WINDOW } from "./broadcast-history";
import { replayHref } from "./broadcast-tools";
import { prisma } from "./prisma";
import { createPublicSnapshot } from "./public-cache";

// Only the quiet guide needs this lookup. Reuse the layout's public cache
// revision, coalescing viewers on the same small, indexed archive read.
// Never cache a Twitch link. The archive checks sharing again on click.
const readLatest = createPublicSnapshot("public-tv-latest-replay-v2", async () => {
  const rows = await prisma.broadcast.findMany({
    where: {
      channel: { archiveVods: true }, videoId: { not: null }, durationSecs: { gt: 0 },
      airedAt: { gt: new Date(Date.now() - REPLAY_WINDOW) },
    },
    orderBy: [{ airedAt: "desc" }, { id: "desc" }],
    take: 4,
    select: {
      id: true, matchId: true, videoId: true, airedAt: true, startedAt: true, durationSecs: true,
      channel: { select: { user: { select: { name: true } } } },
      match: { select: { homeTeam: { select: { name: true } }, awayTeam: { select: { name: true } } } },
    },
  });
  for (const row of rows) {
    const offset = Math.max(0, Math.floor((+row.airedAt - +row.startedAt) / 1000));
    if (!row.durationSecs || offset >= row.durationSecs || !replayHref(row.videoId, offset)) continue;
    return {
      path: "/watch/archive?match=" + encodeURIComponent(row.matchId) + "&replays=1#broadcast-" + encodeURIComponent(row.id),
      title: row.match.homeTeam.name + " vs " + row.match.awayTeam.name,
      caster: row.channel.user.name,
      expires: +row.airedAt + REPLAY_WINDOW,
    };
  }
  return null;
});

export type TvReplay = { path: string; title: string; caster: string };

export async function latestReplay(): Promise<TvReplay | null> {
  const replay = await readLatest(null);
  if (!replay || replay.expires <= Date.now()) return null;
  const { path, title, caster } = replay;
  return { path, title, caster };
}
