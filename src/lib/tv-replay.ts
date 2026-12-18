import { REPLAY_WINDOW } from "./broadcast-history";
import { replayHref } from "./broadcast-tools";
import { prisma } from "./prisma";
import { createPublicSnapshot } from "./public-cache";

// Only the quiet guide needs this lookup. Reuse the layout's public cache
// revision, coalescing viewers on the same small, indexed archive read.
// Never cache a Twitch link. The archive checks sharing again on click.
const latestReplay = createPublicSnapshot("public-tv-latest-replay-v1", async () => {
  const rows = await prisma.broadcast.findMany({
    where: {
      channel: { archiveVods: true }, videoId: { not: null }, durationSecs: { gt: 0 },
      airedAt: { gt: new Date(Date.now() - REPLAY_WINDOW) },
    },
    orderBy: [{ airedAt: "desc" }, { id: "desc" }],
    take: 4,
    select: { id: true, matchId: true, videoId: true, airedAt: true, startedAt: true, durationSecs: true },
  });
  for (const row of rows) {
    const offset = Math.max(0, Math.floor((+row.airedAt - +row.startedAt) / 1000));
    if (!row.durationSecs || offset >= row.durationSecs || !replayHref(row.videoId, offset)) continue;
    return {
      path: "/watch/archive?match=" + encodeURIComponent(row.matchId) + "&replays=1#broadcast-" + encodeURIComponent(row.id),
      expires: +row.airedAt + REPLAY_WINDOW,
    };
  }
  return null;
});

export async function latestReplayPath() {
  const replay = await latestReplay(null);
  return replay && replay.expires > Date.now() ? replay.path : null;
}
