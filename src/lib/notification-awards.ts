import type { Season } from "@prisma/client";
import { achievementsFor } from "./achievements";
import { FANTASY, MATCH_PHASE, MATCH_STATUS, SEASON_STATUS } from "./constants";
import { fantasyPoints, fantasyStandings, pointsByPlayer } from "./fantasy";
import { participantUncoveredWhere } from "./game-participants";
import { weeklyHonors } from "./honors";
import { evaluateHonorWeeks, HONOR_WEEK_STATE } from "./honors-readiness";
import { rankByCell } from "./leader-ranking";
import { mvpGamesFloor } from "./leader-table";
import { isPlayoffPhase, postAuctionWorkOpen } from "./league-lifecycle";
import type { Notice, NotificationContext } from "./notification-types";
import { predictionOpenWhere } from "./pickem";
import { getPlayerGameFacts } from "./player-game-history";
import { decodeGamePlayers, trustedGamePlayers } from "./player-stats";
import { projectPlayoffField } from "./playoff-field";
import { prisma } from "./prisma";
import { achievementLine, profileGameRows } from "./profile-games";
import { getPublicReadSignals } from "./public-read-signals";
import { getSeasonMatches, getViewerFantasyEntered } from "./queries";
import { compareRecordChronology } from "./records";
import { seasonScenarioReport } from "./stakes";
import { weekWrapPath } from "./week-wrap";
import { wrappedPath } from "./wrapped";

const DAY = 86_400_000;
const recent = (at: number, now: number) => at <= now && at >= now - 7 * DAY;
const range = (now: number) => ({ gte: new Date(now - 7 * DAY), lte: new Date(now) });

// Only the public standings and awards cross requests. Like the follow record
// book, keep one revision per projection and share the pending computation.
// The viewer's history, settings, roster and picks always stay outside it.
function publicSeason<T>(load: (seasonId: string) => Promise<T>) {
  let entry: { seasonId: string; revision: string; until: number; value: Promise<T> } | undefined;
  return async (seasonId: string, revision: string) => {
    if (revision === "legacy") return load(seasonId);
    if (entry?.seasonId === seasonId && entry.revision === revision && entry.until > Date.now()) return entry.value;
    const value = load(seasonId);
    entry = { seasonId, revision, value, until: Date.now() + 60_000 };
    try { return await value; }
    catch (error) {
      if (entry?.value === value) entry = undefined;
      throw error;
    }
  };
}

// Replay imports in publication order. Accumulating the MVP column in tenths
// (buildLeaderTable) avoids rebuilding every stat for every prefix. A tied
// fifth counts. Staying in the top five keeps the same entry and timestamp.
const readRace = publicSeason(async seasonId => {
  const games = await prisma.game.findMany({
    where: { match: { seasonId } }, orderBy: [{ fetchedAt: "asc" }, { id: "asc" }],
    select: { id: true, fetchedAt: true, players: true, radiantWin: true },
  });
  const entrants = new Map<string, { at: number; gameId: string }>();
  const scores = new Map<string, { id: string; games: number; tenths: number }>();
  // All older imports are just one baseline before the notice window.
  const since = (games.at(-1)?.fetchedAt.getTime() ?? 0) - 7 * DAY;
  let most = 0;
  for (const [i, game] of games.entries()) {
    for (const p of trustedGamePlayers(decodeGamePlayers(game.players))) {
      if (!p.userId) continue;
      const row = scores.get(p.userId) ?? { id: p.userId, games: 0, tenths: 0 };
      row.tenths += Math.round(fantasyPoints(p, p.isRadiant === game.radiantWin) * 10);
      most = Math.max(most, ++row.games);
      scores.set(p.userId, row);
    }
    const at = game.fetchedAt.getTime();
    const following = games[i + 1]?.fetchedAt.getTime();
    if (following === at || (following != null && following < since)) continue;
    const floor = mvpGamesFloor(most);
    const ranked = rankByCell([...scores.values()], row => {
      const value = row.tenths / row.games / 10;
      return { value, rankValue: Math.round(value * 10), sample: row.games, ranked: row.games >= floor && value > 0 };
    });
    const top = new Set(ranked.filter(r => r.rank <= 5).map(r => r.row.id));
    for (const id of entrants.keys()) if (!top.has(id)) entrants.delete(id);
    for (const id of top) if (!entrants.has(id)) entrants.set(id, { at, gameId: game.id });
  }
  return entrants;
});

const readWeeks = publicSeason(async seasonId => {
  const matches = await prisma.match.findMany({
    where: { seasonId, phase: MATCH_PHASE.REGULAR },
    select: {
      id: true, week: true, phase: true, status: true, completedAt: true, forfeit: true,
      homeTeamId: true, awayTeamId: true, homeScore: true, awayScore: true,
      games: { select: { id: true, fetchedAt: true, players: true, radiantWin: true,
        radiantTeamId: true, direTeamId: true, winnerTeamId: true } },
    },
  });
  // The week goes public when both the final result and last box score
  // arrive. The readiness gate credits every player to their team that week.
  const published = new Map<number, number>();
  for (const m of matches) {
    published.set(m.week, Math.max(published.get(m.week) ?? 0, m.completedAt?.getTime() ?? 0,
      ...m.games.map(g => g.fetchedAt.getTime())));
  }
  return evaluateHonorWeeks(matches).flatMap(row => {
    if (row.state !== HONOR_WEEK_STATE.READY || !row.games.length) return [];
    const { player, team } = weeklyHonors(row.games, new Map());
    const teamPlayers = new Set(row.games.flatMap(g => g.players.filter(p => p.teamId === team?.teamId).map(p => p.userId)));
    return [{ week: row.week, at: published.get(row.week)!, playerId: player?.userId,
      teamPlayers, points: pointsByPlayer(row.games) }];
  });
});

async function standings(ctx: NotificationContext, seasonId: string): Promise<Notice[]> {
  const { userId, enabled, now } = ctx;
  const { publicGameRevision } = await getPublicReadSignals();
  const out: Notice[] = [];
  if (enabled("leaderboard")) {
    const entry = (await readRace(seasonId, publicGameRevision)).get(userId);
    if (entry && recent(entry.at, now)) out.push({
      kind: "leaderboard", key: "leaderboard:" + entry.gameId, at: entry.at,
      title: "You entered the top five in the MVP race",
      href: "/leaders?" + new URLSearchParams({ season: seasonId, stat: "impact" }) + "#rankings",
    });
  }
  if (!enabled("weeklyHonors") && !enabled("fantasyWin")) return out;
  const weeks = (await readWeeks(seasonId, publicGameRevision)).filter(w => recent(w.at, now));
  if (!weeks.length) return out;

  // A graded week necessarily has imported games, so fantasy is locked.
  // Never read other managers' picks before then.
  const rosters = enabled("fantasyWin") && await getViewerFantasyEntered(seasonId, userId)
    ? await prisma.fantasyRoster.findMany({ where: { seasonId },
        select: { userId: true, picks: { select: { userId: true } } } }) : [];
  const entries = rosters.map(r => ({ managerId: r.userId, pickUserIds: r.picks.map(p => p.userId) }));
  for (const { week, at, playerId, teamPlayers, points } of weeks) {
    const player = playerId === userId, team = teamPlayers.has(userId);
    if (enabled("weeklyHonors") && (player || team)) out.push({
      kind: "weeklyHonors", key: `weeklyHonors:${seasonId}:${week}`, at,
      title: player && team ? "You won both weekly honors" : player ? "You’re Player of the Week" : "You played for Team of the Week",
      detail: "Week " + week, href: weekWrapPath(seasonId, week) + "#honors",
    });
    if (!entries.length) continue;
    const leaders = fantasyStandings(entries, points).filter(r => r.rank === 1);
    const mine = leaders.find(r => r.managerId === userId && r.breakdown.some(p => points.has(p.userId)));
    if (mine) out.push({
      kind: "fantasyWin", key: `fantasyWin:${seasonId}:${week}`, at,
      title: leaders.length > 1 ? `You tied for first in Week ${week} fantasy` : `You won Week ${week} in fantasy`,
      detail: mine.points + " points from your five", href: "/fantasy?season=" + encodeURIComponent(seasonId) + "#standings",
    });
  }
  return out;
}

async function personal(ctx: NotificationContext, season: Season): Promise<Notice[]> {
  const { userId, enabled, now } = ctx;
  const wrapped = enabled("wrapped") && season.status === SEASON_STATUS.COMPLETE;
  const performances = enabled("personalBest") || enabled("achievement") || enabled("mvp");
  if (!performances && !wrapped) return [];
  const final = wrapped ? await prisma.match.findFirst({
    where: { seasonId: season.id, phase: MATCH_PHASE.FINAL, status: MATCH_STATUS.COMPLETED, completedAt: { not: null } },
    orderBy: { completedAt: "desc" }, select: { completedAt: true },
  }) : null;
  const wrapAt = (final?.completedAt ?? season.updatedAt).getTime();
  const showWrap = wrapped && recent(wrapAt, now);
  if (!performances && !showWrap) return [];
  // Skip the career read unless the viewer might have a relevant game.
  // Older games without an exact participant index are checked below by
  // the same trusted profile reader. The index alone never earns a badge.
  const candidates = await prisma.game.findMany({
    where: { match: { seasonId: season.id }, ...(showWrap ? {} : { fetchedAt: range(now) }),
      OR: [{ participants: { some: { userId } } }, participantUncoveredWhere()] },
    select: { id: true },
  });
  if (!candidates.length) return [];
  const ids = new Set(candidates.map(g => g.id));
  const games = [...await getPlayerGameFacts(userId)].sort(compareRecordChronology);
  if (!games.some(g => ids.has(g.id))) return [];
  const out: Notice[] = [];
  if (showWrap) out.push({
    kind: "wrapped", key: "wrapped:" + season.id, at: wrapAt, title: "Your Season Wrapped is ready",
    detail: season.name, href: wrappedPath(userId, season.id),
  });
  if (!performances) return out;
  const rows = profileGameRows(userId, games);
  const lines = enabled("achievement") ? rows.map(achievementLine) : [];
  let best = 0;
  for (const [i, { game, mvp, stat }] of rows.entries()) {
    const at = game.fetchedAt.getTime();
    const previous = best;
    best = Math.max(best, stat.kills);
    if (!ids.has(game.id) || !recent(at, now)) continue;
    const href = "/matches/" + encodeURIComponent(game.matchId) + "#game-" + encodeURIComponent(game.id);
    if (enabled("mvp") && mvp) out.push({
      kind: "mvp", key: "mvp:" + game.id, at, title: "You earned Match MVP", href,
    });
    if (enabled("personalBest") && i > 0 && stat.kills > previous) out.push({
      kind: "personalBest", key: "personalBest:" + game.id, at, title: "New personal best for kills",
      detail: `${stat.kills} in a game, up from ${previous}`, href,
    });
    if (!enabled("achievement")) continue;
    const before = new Set(achievementsFor(lines.slice(0, i)).map(b => b.key));
    const earned = achievementsFor(lines.slice(0, i + 1)).filter(b => b.key !== "mvp" && !before.has(b.key));
    if (earned.length) out.push({
      kind: "achievement", key: "achievement:" + game.id, at, href,
      title: earned.length === 1 ? "New achievement" : "New achievements",
      detail: earned.map(b => b.label).join(" · "),
    });
  }
  return out;
}

async function highlights({ userId, now }: NotificationContext): Promise<Notice[]> {
  const clips = await prisma.highlight.findMany({
    where: { playerId: userId, status: "APPROVED", updatedAt: range(now) },
    select: { id: true, updatedAt: true }, orderBy: [{ updatedAt: "desc" }, { id: "asc" }], take: 10,
  });
  return clips.map(c => ({
    kind: "highlight", key: "highlight:" + c.id, at: c.updatedAt.getTime(),
    title: "You’re featured in an approved highlight", href: "/highlights?clip=" + encodeURIComponent(c.id),
  }));
}

async function qualification({ userId, now }: NotificationContext, season: Season): Promise<Notice[]> {
  const regular = season.status === SEASON_STATUS.REGULAR_SEASON;
  if (!regular && season.status !== SEASON_STATUS.PLAYOFFS && season.status !== SEASON_STATUS.COMPLETE) return [];
  const seat = await prisma.teamMember.findUnique({
    where: { seasonId_userId: { seasonId: season.id, userId } },
    select: { teamId: true, team: { select: { withdrawn: true, name: true } } },
  });
  if (!seat || seat.team.withdrawn) return [];
  const matches = await getSeasonMatches(season.id);
  let at: number;
  if (regular) {
    // A projected seed isn't a clinch. Use the schedule's memoized scenario
    // engine, including group cuts, unresolved ties and withdrawn teams.
    at = Math.max(0, ...matches.filter(m => m.status === MATCH_STATUS.COMPLETED && !isPlayoffPhase(m.phase))
      .map(m => m.completedAt?.getTime() ?? 0));
    if (!recent(at, now)) return [];
    const teams = await prisma.team.findMany({
      where: { seasonId: season.id }, select: { id: true, groupKey: true, withdrawn: true },
    });
    const field = projectPlayoffField(teams, matches, season);
    const report = seasonScenarioReport(field.eligibleStandings, matches, field.eligibleTeamIds.length, field);
    if (report?.teams.get(seat.teamId)?.status !== "CLINCHED") return [];
  } else {
    // Once seeded, only the frozen bracket is evidence of qualification.
    at = Math.min(...matches.filter(m => isPlayoffPhase(m.phase) &&
      (m.homeTeamId === seat.teamId || m.awayTeamId === seat.teamId)).map(m => m.createdAt.getTime()));
    if (!recent(at, now)) return [];
  }
  return [{
    kind: "playoffs", key: "playoffs:" + seat.teamId, at,
    // The standings have no timestamp for the first mathematical clinch.
    undated: regular, title: seat.team.name + " clinched a playoff spot",
    href: regular ? "/schedule#standings" : "/schedule#playoff-bracket",
  }];
}

async function reminders({ userId, enabled, now }: NotificationContext, season: Season): Promise<Notice[]> {
  const seasonId = season.id;
  const fantasy = enabled("fantasyLock") && !season.fantasyLockedAt;
  if (season.status === SEASON_STATUS.SIGNUPS || season.status === SEASON_STATUS.COMPLETE ||
      (!fantasy && !enabled("picksLock"))) return [];
  const draft = season.status === SEASON_STATUS.DRAFT || fantasy ? await prisma.draft.findUnique({
    where: { seasonId }, select: { status: true, updatedAt: true },
  }) : null;
  if (!postAuctionWorkOpen(season.status, draft?.status)) return [];
  const out: Notice[] = [];
  if (fantasy && !(await getViewerFantasyEntered(seasonId, userId))) {
    // A season has one five. Kickoff isn't the lock: the first imported game
    // is, even for legacy seasons missing the durable fantasyLockedAt stamp.
    const [imported, pool] = await Promise.all([
      prisma.game.findFirst({ where: { match: { seasonId } }, select: { id: true } }),
      prisma.teamMember.count({ where: { seasonId } }),
    ]);
    if (!imported && pool >= FANTASY.SLOTS) out.push({
      kind: "fantasyLock", key: "fantasyLock:" + seasonId, at: (draft?.updatedAt ?? season.updatedAt).getTime(),
      undated: true, action: true, title: "Pick your fantasy five",
      detail: "Your lineup locks when the first game is imported.", href: "/fantasy#lineup",
    });
  }
  if (enabled("picksLock")) {
    // One reminder per kickoff, even when the whole slate plays together.
    const first = await prisma.match.findFirst({
      where: { seasonId, ...predictionOpenWhere(new Date(now)),
        scheduledAt: { lte: new Date(now + DAY) }, predictions: { none: { userId } } },
      orderBy: [{ scheduledAt: "asc" }, { id: "asc" }],
      select: { id: true, createdAt: true, scheduledAt: true },
    });
    if (first?.scheduledAt) {
      const time = first.scheduledAt.getTime();
      out.push({
        kind: "picksLock", key: `picksLock:${seasonId}:${time}`, time, at: Math.max(first.createdAt.getTime(), time - DAY),
        action: true, title: "Finish your Pick’em picks", detail: "The next pick locks at kickoff.",
        href: "/pickem#pick-" + encodeURIComponent(first.id),
      });
    }
  }
  return out;
}

export async function awardNotices(ctx: NotificationContext): Promise<Notice[]> {
  const { season, enabled } = ctx;
  const groups: Promise<Notice[]>[] = [];
  if (enabled("highlight")) groups.push(highlights(ctx));
  if (season?.isActive) groups.push(reminders(ctx, season));
  if (season?.isActive && season.status !== SEASON_STATUS.SIGNUPS && season.status !== SEASON_STATUS.DRAFT) {
    groups.push(personal(ctx, season));
    if (enabled("playoffs")) groups.push(qualification(ctx, season));
    if (enabled("leaderboard") || enabled("weeklyHonors") || enabled("fantasyWin")) {
      groups.push(standings(ctx, season.id));
    }
  }
  return (await Promise.all(groups)).flat();
}
