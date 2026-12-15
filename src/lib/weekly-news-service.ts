import { Prisma } from "@prisma/client";
import { MATCH_STATUS, SEASON_STATUS } from "./constants";
import { newsPostError, weeklyNewsId } from "./news";
import { decodeGamePlayers, trustedGamePlayers } from "./player-stats";
import { prisma } from "./prisma";
import { isSerializationConflict, isUniqueViolation } from "./prisma-errors";
import { MATCH_LIST_ORDER } from "./schedule";
import { getActiveSeason } from "./season";
import { weeklyNewsKey } from "./settings";
import { weeklyNews } from "./weekly-news";
import { readMatchNightDiscussion } from "./weekly-news-discord";
import { NEWS_WEEK_MS, weeklyNewsWindows } from "./weekly-news-schedule";

const timing = {
  phase: true, week: true, bracketSlot: true, status: true, completedAt: true, forfeit: true, winnerTeamId: true,
} as const;

// Check receipts before touching box scores or Discord. This cheap path also
// covers the days between games while the worker is busy with other things.
async function nextEdition(nowMs: number) {
  const season = await getActiveSeason();
  if (!season || season.status === SEASON_STATUS.SIGNUPS ||
      season.status === SEASON_STATUS.DRAFT) return null;
  const recent = await prisma.match.findMany({
    where: {
      seasonId: season.id, status: MATCH_STATUS.COMPLETED,
      completedAt: { gt: new Date(nowMs - NEWS_WEEK_MS), lte: new Date(nowMs) },
    },
    select: { week: true },
    distinct: ["week"],
  });
  if (!recent.length) return null;
  const receipts = await prisma.setting.findMany({
    where: { key: { in: recent.map(({ week }) => weeklyNewsKey(season.id, week)) } },
    select: { key: true },
  });
  const posted = new Set(receipts.map((row) => row.key));
  const weeks = recent.map(({ week }) => week)
    .filter((week) => !posted.has(weeklyNewsKey(season.id, week)));
  if (!weeks.length) return null;
  // Include every fixture of each candidate week, even an untimed fixture
  // or a make-up match scheduled long after the original match night.
  const matches = await prisma.match.findMany({
    where: { seasonId: season.id, week: { in: weeks } },
    select: timing,
  });
  const [edition] = weeklyNewsWindows({ ...season, matches }, nowMs);
  return edition && edition.publishAt <= nowMs ? { ...edition, seasonId: season.id } : null;
}

/** At most one post per pass. Discord I/O never holds a database connection.
 * Re-read all sources together after sampling, including the completion
 * clock, so a reopened series can no longer authorize an old edition. */
export async function publishWeeklyNews(signal: AbortSignal, nowMs = Date.now()): Promise<boolean> {
  if (signal.aborted) return false;
  const edition = await nextEdition(nowMs);
  if (!edition || signal.aborted) return false;
  const { seasonId, week, phase, publishAt } = edition;
  const discussion = await readMatchNightDiscussion({
    from: new Date(publishAt - NEWS_WEEK_MS),
    until: new Date(publishAt),
    signal,
  }).catch(() => null);
  if (signal.aborted) return false;
  const id = weeklyNewsId(seasonId, phase, week);
  const key = weeklyNewsKey(seasonId, week);
  try {
    return await prisma.$transaction(async (tx) => {
      const season = await tx.season.findUnique({
        where: { id: seasonId },
        select: {
          name: true, isActive: true, championTeamId: true, status: true, formatConfig: true,
          teams: { select: { id: true, name: true, withdrawn: true, groupKey: true } },
          matches: {
            orderBy: MATCH_LIST_ORDER,
            select: {
              ...timing, id: true, homeTeamId: true, awayTeamId: true, homeScore: true,
              awayScore: true, scheduledAt: true, bestOf: true,
              standins: { select: { teamId: true } },
              reschedules: { where: { status: "ACCEPTED" }, select: { id: true } },
            },
          },
        },
      });
      if (!season?.isActive || !weeklyNewsWindows(season, nowMs).some((ready) =>
        ready.week === week && ready.phase === phase && ready.publishAt === publishAt
      )) return false;
      const games = await tx.game.findMany({
        where: { match: { seasonId, phase, week } },
        select: {
          id: true, matchId: true, startTime: true, durationSecs: true, players: true,
          radiantTeamId: true, direTeamId: true, radiantWin: true, winnerTeamId: true,
        },
      });
      const users = new Set<string>();
      for (const game of games) {
        for (const line of trustedGamePlayers(decodeGamePlayers(game.players))) {
          if (line.userId) users.add(line.userId);
        }
      }
      const players = users.size ? await tx.user.findMany({
        where: { id: { in: [...users] } }, select: { id: true, name: true },
      }) : [];
      const article = weeklyNews({
        seasonName: season.name, teams: season.teams, matches: season.matches, games,
        status: season.status, championTeamId: season.championTeamId, formatConfig: season.formatConfig,
        playerNames: new Map(players.map((row) => [row.id, row.name])),
        phase, week, now: new Date(nowMs), discussion,
      });
      if (newsPostError(article.title, article.body)) throw new Error("Invalid weekly edition");
      if (signal.aborted) return false;
      // The receipt outlives an admin deletion. A competing publication loses
      // on this unique key, and both writes roll back together on failure.
      await tx.setting.create({ data: { key, value: id } });
      await tx.newsPost.create({ data: { id, ...article } });
      return true;
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
  } catch (error) {
    if (isSerializationConflict(error)) return false;
    if (isUniqueViolation(error) && await prisma.setting.findUnique({ where: { key } })) return false;
    throw error;
  }
}
