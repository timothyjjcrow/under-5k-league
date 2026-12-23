import { createHash } from "node:crypto";
import { liveTvListings, type TvListing } from "./tv-discovery";
import { streamIsFresh, type MatchStreams } from "./match-stream";
import { loadTvCoverage } from "./match-stream-service";
import { unstable_cache } from "next/cache";
import { prisma } from "./prisma";
import {
  AUTOMATION_GATE_TAG,
  AUTOMATION_GATE_VERSION,
} from "./automation-gate-constants";
import {
  AUTO_SYNC,
  DRAFT_STATUS,
  MATCH_STATUS,
  SEASON_STATUS,
} from "./constants";
import { inhouseWatchedLobbyWhere, queuePresentCutoff } from "./inhouse";
import { INHOUSE_ANNOUNCEMENT_STATUS } from "./inhouse-announcement-outbox";
import { LEAGUE_ANNOUNCEMENT_STATUS } from "./league-announcement-outbox";
import { getSetting, SETTING_KEYS } from "./settings";
import { singleActiveSeason } from "./season";

export function streamListingCursor({ streams, players, choices }: MatchStreams) {
  // The public heartbeat is anonymous. A caster’s preselected perspective
  // must never make their page look stale on every poll.
  const publicChoices = choices.map(({ id, home, away, homeScore, awayScore, bestOf }) =>
    ({ id, home, away, homeScore, awayScore, bestOf }));
  return createHash("sha256")
    .update(JSON.stringify([streams, players, publicChoices]))
    .digest("hex").slice(0, 20);
}

export type ResultSyncSnapshot = {
  watch: boolean;
  cursor: string | null;
  streamCursor?: string;
  tv?: TvListing[];
};

// Follow the gate generation so a future deadline/tag contract cannot leave a
// status entry stranded under the previous generation after deployment.
export const RESULT_SYNC_STATUS_CACHE_KEY =
  `result-sync-status-v${AUTOMATION_GATE_VERSION}-tv-verification`;

/**
 * Read-only public heartbeat state.
 *
 * Browser polling must never be an automation trigger: visitors can disappear,
 * multiply across tabs, or intentionally hammer a public URL. The durable
 * worker owns all writes; this snapshot only tells clients whether to poll
 * quickly and whether a completed worker moved the result cursor.
 */
async function loadResultSyncInputs(nowMs: number) {
  const season = singleActiveSeason(
    await prisma.season.findMany({
      where: { isActive: true },
      orderBy: { createdAt: "desc" },
      take: 2,
      select: {
        id: true,
        status: true,
        draft: { select: { status: true } },
      },
    }),
  );

  const leagueIsLive =
    season?.status === SEASON_STATUS.REGULAR_SEASON ||
    season?.status === SEASON_STATUS.PLAYOFFS;
  const draftIsLive =
    season?.status === SEASON_STATUS.DRAFT &&
    season.draft?.status === DRAFT_STATUS.IN_PROGRESS;

  const [
    dueMatch,
    activeLobby,
    presentQueue,
    pendingInhouseAnnouncement,
    pendingLeagueAnnouncement,
    { coverage, verifiedAtMs },
    cursor,
  ] = await Promise.all([
    leagueIsLive
      ? prisma.match.findFirst({
          where: {
            seasonId: season.id,
            status: { not: MATCH_STATUS.COMPLETED },
            scheduledAt: {
              gte: new Date(nowMs - AUTO_SYNC.WINDOW_HOURS * 3600_000),
              lte: new Date(
                nowMs - AUTO_SYNC.MIN_MINUTES_AFTER_KICKOFF * 60_000,
              ),
            },
          },
          select: { id: true },
        })
      : Promise.resolve(null),
    // A live game, or one marked over whose result is on the way, keeps
    // pages watching so they repaint when it lands.
    prisma.inhouseLobby.findFirst({
      where: inhouseWatchedLobbyWhere(nowMs),
      select: { id: true },
    }),
    prisma.inhouseQueueEntry.findFirst({
      where: { lastSeenAt: { gte: queuePresentCutoff(nowMs) } },
      select: { id: true },
    }),
    prisma.inhouseAnnouncement.findFirst({
      where: {
        status: {
          in: [
            INHOUSE_ANNOUNCEMENT_STATUS.PENDING,
            INHOUSE_ANNOUNCEMENT_STATUS.SENDING,
          ],
        },
      },
      select: { id: true },
    }),
    prisma.leagueAnnouncement.findFirst({
      where: {
        status: {
          in: [
            LEAGUE_ANNOUNCEMENT_STATUS.PENDING,
            LEAGUE_ANNOUNCEMENT_STATUS.SENDING,
          ],
        },
      },
      select: { id: true },
    }),
    loadTvCoverage(undefined, nowMs),
    getSetting(SETTING_KEYS.RESULT_CHANGED_AT),
  ]);

  return {
    coverage,
    verifiedAtMs,
    watch:
      !!coverage?.choices.length ||
      draftIsLive ||
      !!dueMatch ||
      !!activeLobby ||
      !!presentQueue ||
      !!pendingInhouseAnnouncement ||
      !!pendingLeagueAnnouncement,
    cursor,
  };
}

// A paused worker cannot invalidate the cache when a verification ages out.
// Apply TV's cutoff on every read, then derive the badge and the page cursor
// from the same remaining channels. No extra database or Twitch calls.
function snapshotAt(
  { coverage, verifiedAtMs, watch, cursor }: Awaited<ReturnType<typeof loadResultSyncInputs>>,
  nowMs: number,
): ResultSyncSnapshot {
  if (!coverage) return { watch, cursor };
  const fresh = ({ userId }: { userId?: string }) =>
    !!userId && streamIsFresh(new Date(verifiedAtMs[userId]), nowMs);
  const streams = coverage.streams.filter(fresh);
  const players = coverage.players.filter(fresh);
  return {
    watch: watch || players.length > 0,
    cursor,
    streamCursor: streamListingCursor({ ...coverage, streams, players }),
    ...(streams.length || players.length ? { tv: liveTvListings({ streams, players }) } : {}),
  };
}

export async function loadResultSyncSnapshot(nowMs = Date.now()): Promise<ResultSyncSnapshot> {
  return snapshotAt(await loadResultSyncInputs(nowMs), nowMs);
}

// The public browser heartbeat is intentionally frequent enough to refresh a
// parked match page, but a quiet visible tab must not become a Neon keepalive.
// Share the automation gate's invalidation signal because this snapshot reads
// the same season/match/draft/inhouse/outbox state. Domain mutations and every
// owned worker pass already expire that tag; the worker's immutable hard wake
// remains the fallback if a best-effort invalidation is ever missed.
//
// Keep this loader zero-argument. Passing Date.now() from each browser request
// would create a fresh unstable_cache key and silently restore one database
// read set every five minutes.
const loadCachedResultSyncInputs = unstable_cache(
  () => loadResultSyncInputs(Date.now()),
  [RESULT_SYNC_STATUS_CACHE_KEY],
  {
    tags: [AUTOMATION_GATE_TAG],
    revalidate: false,
  },
);

export async function getResultSyncSnapshot(): Promise<ResultSyncSnapshot> {
  return snapshotAt(await loadCachedResultSyncInputs(), Date.now());
}
