// A published eight-team round robin already contains every pair needed for
// two groups. Keep all twelve in-group match IDs and sides. Affected picks
// and check-ins require separate review. Never displace a booking or proposal.
import type { Prisma, Season, Team } from "@prisma/client";
import { MATCH_PHASE, MATCH_STATUS, SEASON_STATUS } from "./constants";
import { roundNight } from "./schedule";
import { regularScheduleRevision } from "./schedule-revision";
import { parseBreakDates } from "./season-breaks";
import { parseFormatConfig, resolveSeasonFormat } from "./season-format";

type Fixture = Prisma.MatchGetPayload<{ include: { _count: true } }>;
type Roster = Pick<Team, "id" | "name" | "groupKey" | "withdrawn">;
type ConversionSeason = Pick<Season, "id" | "status" | "formatConfig" | "firstMatchNight" | "breakDates">;

function participants(m: Fixture) {
  return [m.homeTeamId, m.awayTeamId];
}

function pair(a: string, b: string) {
  return JSON.stringify([a, b].sort());
}

function protectedFixture(m: Fixture) {
  return m.scheduleRevision !== 0 || m.logisticsRevision !== 0 ||
    Object.entries(m._count).some(([key, count]) => count > 0 && key !== "predictions" && key !== "availability");
}

/**
 * The two opening games in each group leave exactly two ways to schedule
 * weeks 2 and 3. Prefer the one that keeps arranged games, then the one
 * that keeps the most original weeks. No kickoff changes in week 1.
 */
function remainingRounds(ids: string[], byPair: Map<string, Fixture>, nights: Date[]) {
  const [a, b, c, d] = ids;
  const rounds = [
    [byPair.get(pair(a, c))!, byPair.get(pair(b, d))!],
    [byPair.get(pair(a, d))!, byPair.get(pair(b, c))!],
  ];
  const plans = [rounds, [...rounds].reverse()].map(order => {
    const moves = order.flatMap((fixtures, index) => {
      const week = index + 2;
      return fixtures.filter(m => m.week !== week).map(m => ({
        match: m, week, scheduledAt: nights[index],
      }));
    });
    return {
      moves,
      blocked: moves.filter(({ match }) => protectedFixture(match)),
      checkins: moves.reduce((n, move) => n + move.match._count.availability, 0),
    };
  });
  return plans.sort((x, y) => x.blocked.length - y.blocked.length || x.checkins - y.checkins || x.moves.length - y.moves.length)[0];
}

export function groupConversionPlans(
  season: ConversionSeason,
  teams: readonly Roster[],
  matches: readonly Fixture[],
  nowMs: number,
) {
  if (season.status !== SEASON_STATUS.REGULAR_SEASON || !season.firstMatchNight ||
      season.firstMatchNight.getTime() <= nowMs || teams.length !== 8 || matches.length !== 28 ||
      teams.some(t => t.withdrawn || t.groupKey !== null) ||
      parseFormatConfig(season.formatConfig).kind === "UNREADABLE") return [];
  const format = resolveSeasonFormat(season, teams, true);
  if (format?.kind !== "TABLE" || format.doubleRound) return [];

  const names = new Map(teams.map(t => [t.id, t.name]));
  const byPair = new Map<string, Fixture>();
  const entries = new Set<string>();
  for (const m of matches) {
    if (m.seasonId !== season.id || m.phase !== MATCH_PHASE.REGULAR ||
        m.status !== MATCH_STATUS.SCHEDULED || !m.scheduledAt || m.scheduledAt.getTime() <= nowMs ||
        m._count.games || m.winnerTeamId || m.homeScore || m.awayScore || m.forfeit ||
        m.completedAt || m.bracketSlot || m.week < 1 || m.week > 7) return [];
    for (const id of participants(m)) {
      const entry = JSON.stringify([id, m.week]);
      if (!names.has(id) || entries.has(entry)) return [];
      entries.add(entry);
    }
    byPair.set(pair(m.homeTeamId, m.awayTeamId), m);
  }
  // Exactly once per week for each team and exactly once per pair. This
  // proves all four lookups in remainingRounds exist for every partition.
  if (byPair.size !== 28) return [];
  const firstNight = season.firstMatchNight;
  const breaks = parseBreakDates(season.breakDates);
  const nights = [2, 3].map(week => roundNight(firstNight, week, breaks));
  if (nights.some(night => night.getTime() <= nowMs)) return [];
  const opening = matches.filter(m => m.week === 1).sort((a, b) => a.id.localeCompare(b.id));
  const baseline = regularScheduleRevision(matches.map(m => JSON.stringify([
    m.id, m.week, m.homeTeamId, m.awayTeamId, m.scheduledAt, m.scheduleRevision, m.bestOf,
  ])));
  return opening.flatMap((one, i) => opening.slice(i + 1).map(two => {
    const groupA = [one, two].flatMap(participants);
    const groupB = opening.filter(m => m !== one && m !== two).flatMap(participants);
    const removed = matches.filter(m => groupA.includes(m.homeTeamId) !== groupA.includes(m.awayTeamId));
    const remaining = [groupA, groupB].map(ids => remainingRounds(ids, byPair, nights));
    const moves = remaining.flatMap(plan => plan.moves);
    const blocked = [
      ...removed.filter(protectedFixture),
      ...remaining.flatMap(plan => plan.blocked.map(move => move.match)),
    ];
    const picks = removed.reduce((n, m) => n + m._count.predictions, 0);
    const checkins = removed.reduce((n, m) => n + m._count.availability, 0)
      + remaining.reduce((n, plan) => n + plan.checkins, 0);
    const label = (m: Fixture) => `Week ${m.week} · ${names.get(m.homeTeamId)} vs ${names.get(m.awayTeamId)}`;
    return {
      groupA, groupB, picks, checkins,
      removed: removed.map(m => m.id),
      moves: moves.map(({ match, week, scheduledAt }) => ({ id: match.id, label: label(match), week, scheduledAt })),
      blocked: blocked.map(label).sort(),
      // Claim the specific group draw, current kickoffs, and the proposed
      // moves. A changed booking must never silently switch weeks 2 and 3.
      claim: regularScheduleRevision([
        baseline, JSON.stringify({ groupA, groupB }),
        ...removed.map(m => JSON.stringify([m.id, m._count.predictions, m._count.availability])),
        ...moves.map(m => JSON.stringify([m.match.id, m.week, m.scheduledAt, m.match._count.availability])),
      ]),
    };
  }));
}
