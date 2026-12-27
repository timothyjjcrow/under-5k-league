// Page-facing adapter over the scenario engine (scenarios.ts): shapes prisma
// Match rows into the engine's inputs and its report back into what the
// standings/schedule/team surfaces render. Pages stay thin.

import { MATCH_PHASE, MATCH_STATUS } from "./constants";
import { LEAGUE_CONFIG } from "./league-config";
import { wallTime, zoneFormatter } from "./zoned-time";
import { scenarioReport, type ScenarioMatch, type ScenarioReport } from "./scenarios";
import type { ClinchStatus, MatchLike, TeamStanding } from "./standings";
import { everyoneQualifies } from "./home-slate";
import type { PlayoffFieldProjection } from "./playoff-field";
import { applyFinalOutlook, applyNormalOutlook, partialTiebreakerStandings } from "./scenario-outlook";

export type StakesMatchRow = {
  id: string;
  homeTeamId: string;
  awayTeamId: string;
  status: string;
  phase: string;
  bestOf: number;
  week: number;
  scheduledAt?: Date | null;
  homeScore?: number;
  awayScore?: number;
  winnerTeamId?: string | null;
  bracketSlot?: string | null;
  forfeit?: boolean;
};

/**
 * The remaining regular-season schedule in play order — the engine reads "a
 * team's next match" as a team's first entry here. When every remaining match
 * has a scheduled time, actual kickoff order wins (a reschedule can push a
 * week-5 match past week 6's night); with any time missing, week order is the
 * only consistent signal.
 */
export function remainingRegular(matches: StakesMatchRow[]): ScenarioMatch[] {
  const open = matches.filter(
    (m) => m.phase === MATCH_PHASE.REGULAR && m.status !== MATCH_STATUS.COMPLETED,
  );
  const byTime = open.every((m) => m.scheduledAt != null);
  open.sort((a, b) =>
    byTime
      ? a.scheduledAt!.getTime() - b.scheduledAt!.getTime() || a.week - b.week
      : a.week - b.week,
  );
  return open.map((m) => ({
    id: m.id,
    homeTeamId: m.homeTeamId,
    awayTeamId: m.awayTeamId,
    bestOf: m.bestOf,
    homeScore: m.homeScore ?? 0,
    awayScore: m.awayScore ?? 0,
  }));
}

// --- Scenario report memo -------------------------------------------------
// scenarioReport enumerates up to DEFAULT_CAP=200k leaves at O(teams²) each —
// 3^11 = 177,147 for a mid-season week with 11 open matches, measured at
// 55-85ms of BLOCKING synchronous CPU per call, on the four hottest pages
// (dashboard, /schedule, /matches/[id], /teams/[id]). 12 open matches exceeds
// the cap and degrades to the cheap layer-1 bounds, so 11 is the exact worst
// case — and a routine mid-season one.
//
// The cache is CONTENT-ADDRESSED: the key IS the engine's inputs, so a landed
// result (the match leaves `remaining` AND the points move) changes the key in
// the same render that reads it. No TTL, no tag, no cursor read — and so no
// window in which a cached report can contradict the standings table rendered
// from live rows beside it.
//
// Deliberately NOT unstable_cache/cached-queries.ts: that module caches
// expensive DB READS shared across viewers, its wrapper is documented to hang
// inside a nested Suspense boundary (fetchAllGamesForScouting — and the
// dashboard's SeasonView is exactly that shape), and a Map return value does
// not survive its serialization. This is CPU over rows the caller already
// holds, and an in-process memo keeps this module unit-testable under vitest.
const MEMO_MAX = 8;
const memo = new Map<string, ScenarioReport>();

function memoized(key: string, compute: () => ScenarioReport): ScenarioReport {
  const hit = memo.get(key);
  if (hit) return hit;
  const report = compute();
  // The report is shared across requests and viewers now, so freeze it: a
  // future caller that patches a status fails loudly here (ESM is strict
  // mode) instead of leaking one viewer's edit into another's page.
  const freezeOutlook = (outlook: NonNullable<import("./scenarios").TeamScenario["outlook"]>) => {
    for (const tie of outlook.qualificationTies) { Object.freeze(tie.teamIds); Object.freeze(tie); }
    Object.freeze(outlook.qualificationTies);
    Object.freeze(outlook);
  };
  for (const s of report.teams.values()) {
    if (s.outlook) freezeOutlook(s.outlook);
    if (s.paths) {
      for (const path of Object.values(s.paths)) if (path) freezeOutlook(path);
      Object.freeze(s.paths);
    }
    Object.freeze(s);
  }
  if (report.forecast) Object.freeze(report.forecast);
  Object.freeze(report);
  memo.set(key, report);
  if (memo.size > MEMO_MAX) {
    const oldest = memo.keys().next().value; // insertion order = FIFO
    if (oldest !== undefined) memo.delete(oldest);
  }
  return report;
}

/**
 * Scenario report for the season as the playoff seeder will see it: cut from
 * the projected field's bracket, exactly like createPlayoffBracket, so the
 * season's format decides it and no team count does. Null when there are no
 * teams yet or no bracket. A group-stage season runs one race per group,
 * each against its own cut, and merges them (`groupScenarioReport`).
 */
export function seasonScenarioReport(
  standings: TeamStanding[],
  matches: StakesMatchRow[],
  teamCount: number,
  field: PlayoffFieldProjection,
): ScenarioReport | null {
  if (teamCount === 0) return null;
  if (field.groups) return groupScenarioReport(standings, matches, field);
  const cut = field.bracketSize;
  if (cut === 0) return null;
  const remaining = remainingRegular(matches);
  // Stringify the WHOLE input rather than a hand-picked projection of the
  // fields the engine happens to read today: adding a field to TeamStanding or
  // ScenarioMatch can then never silently stale the cache. Both are plain JSON
  // (remainingRegular strips scheduledAt), and ~8 rows + ~11 matches is
  // microseconds against a 60ms enumeration.
  const key = JSON.stringify([cut, teamCount, standings, remaining,
    [field.standings, field.eligibleStandings, field.tiebreakers, matches]]);
  return memoized(key, () => {
    const report = scenarioReport(standings, remaining, cut);
    if (cut >= standings.length)
      for (const team of report.teams.values()) team.seedsOnly = standings.length;
    if (field.tiebreakers.error) {
      if (remaining.length === 0) for (const team of report.teams.values()) {
        team.status = null;
        team.magicNumber = null;
        team.eliminationLosses = null;
        team.exact = false;
        team.madeCount = null;
        team.leafCount = null;
      }
      report.exact = false;
      return report;
    }
    if (remaining.length === 0) {
      applyFinalOutlook(report, partialTiebreakerStandings(
        field.eligibleStandings, field.tiebreakers.groups, matches as MatchLike[],
      ));
    } else if (matches.every((m) => m.phase !== MATCH_PHASE.REGULAR ||
      m.status !== MATCH_STATUS.COMPLETED ||
      (typeof m.homeScore === "number" && typeof m.awayScore === "number" && m.winnerTeamId !== undefined))) {
      applyNormalOutlook(report, field.standings.map((row) => row.teamId),
        matches as MatchLike[], remaining);
    }
    return report;
  });
}

/**
 * A group-stage season's race: each group is its own league with its own cut
 * (`PlayoffGroupProjection.qualifiers`), its own remaining fixtures and its
 * own tiebreakers, so each gets a one-table report and the teams merge. Ranks
 * in it (bestRank, worstRank) are places in the team's group. The forecast is
 * "final" only once every group's is, and counts every group's scorelines.
 */
function groupScenarioReport(
  standings: TeamStanding[],
  matches: StakesMatchRow[],
  field: PlayoffFieldProjection,
): ScenarioReport | null {
  const reports = (field.groups ?? []).flatMap((group) => {
    const ids = new Set(group.standings.map((row) => row.teamId));
    const rows = standings.filter((row) => ids.has(row.teamId));
    if (rows.length === 0 || group.qualifiers === 0) return [];
    const own = matches.filter((m) => ids.has(m.homeTeamId) && ids.has(m.awayTeamId));
    const groupReport = seasonScenarioReport(rows, own, rows.length, {
      ...field,
      kind: "TABLE",
      groups: null,
      standings: group.standings,
      eligibleStandings: group.eligibleStandings,
      eligibleTeamIds: group.eligibleStandings.map((row) => row.teamId),
      bracketSize: group.qualifiers,
      // A fault outside every group (a tiebreaker between the groups) still
      // stops every group's final classification.
      tiebreakers: group.tiebreakers.error || !field.tiebreakers.error
        ? group.tiebreakers
        : { ...group.tiebreakers, error: field.tiebreakers.error, resolved: false },
    });
    if (!groupReport) return [];
    // The memoised report is frozen: tag copies of its teams with the group.
    return [{
      ...groupReport,
      teams: new Map([...groupReport.teams].map(([teamId, scenario]) =>
        [teamId, Object.freeze({ ...scenario, groupKey: group.key })])),
    }];
  });
  if (reports.length === 0) return null;
  const forecasts = reports.map((report) => report.forecast);
  const forecast = forecasts.every((f) => f !== undefined)
    ? forecasts.every((f) => f!.basis === "final")
      ? { basis: "final" as const, total: 1 }
      : { basis: "normal_series" as const, total: forecasts.reduce((product, f) => product * f!.total, 1) }
    : undefined;
  return Object.freeze({
    cut: Math.max(...reports.map((report) => report.cut)),
    exact: reports.every((report) => report.exact),
    teams: new Map(reports.flatMap((report) => [...report.teams])),
    ...(forecast ? { forecast: Object.freeze(forecast) } : {}),
  });
}

/**
 * The per-team clinch map the standings table renders, refined by the engine
 * when it ran. Same conservative semantics as clinchStatuses — exactness only
 * ever turns null into CLINCHED/ELIMINATED.
 */
export function clinchFromReport(
  report: ScenarioReport | null,
): Map<string, ClinchStatus> | undefined {
  // "Qualified" on every row tells no two teams apart.
  if (!report || everyoneQualifies(report)) return undefined;
  return new Map(
    [...report.teams.entries()].map(([teamId, s]) => [teamId, s.status]),
  );
}

/**
 * Whether Home shows each team's playoff outlook yet. Before any
 * regular-season series is final, every team reads "Playoff spot still
 * open", seven times on one phone page, and that tells nobody anything.
 */
export function playoffOutlookShown(
  matches: readonly Pick<StakesMatchRow, "phase" | "status">[],
): boolean {
  return matches.some(
    (m) =>
      m.phase === MATCH_PHASE.REGULAR && m.status === MATCH_STATUS.COMPLETED,
  );
}

/**
 * The match page's stakes card title. The card shows from the moment the
 * night decides something, often days ahead, so it says "Tonight's stakes"
 * only when the match kicks off today on the league's clock, and "What's at
 * stake" otherwise (an untimed fixture has no tonight). Computed on the
 * server from one request time, so nothing re-renders it in the browser.
 */
export function stakesCardTitle(
  kickoff: Date | null | undefined,
  nowMs: number,
  timeZone: string = LEAGUE_CONFIG.timeZone,
): string {
  if (!kickoff) return "What's at stake";
  const clock = zoneFormatter(timeZone);
  const leagueDay = (ms: number) =>
    Math.floor(wallTime(new Date(ms), clock) / 86_400_000);
  return leagueDay(kickoff.getTime()) === leagueDay(nowMs)
    ? "Tonight's stakes"
    : "What's at stake";
}
