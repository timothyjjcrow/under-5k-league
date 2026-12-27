// Pure helpers for surfacing outstanding results and gating the playoffs on a
// fully-entered regular season. DB-free so they're unit-testable.

import { AUTO_SYNC, MATCH_PHASE, MATCH_STATUS } from "./constants";
import { seriesStalled } from "./schedule";
import { matchResultsOpen } from "./league-lifecycle";

export type WeekStatus = {
  week: number;
  total: number;
  completed: number;
  pending: number;
};

export type RegularStatus = {
  total: number;
  completed: number;
  pending: number;
  /** True when there is a schedule and every regular-season match is entered. */
  allComplete: boolean;
  weeks: WeekStatus[];
  pendingWeeks: number[];
};

type MatchLike = { week: number; phase: string; status: string };

/**
 * Per-week and overall completion of the regular season. Used to warn admins /
 * captains about missing results and to block starting the playoffs on an
 * incomplete (and therefore mis-seeded) standings table.
 */
export function regularSeasonStatus(matches: MatchLike[]): RegularStatus {
  const byWeek = new Map<number, WeekStatus>();
  for (const m of matches) {
    if (m.phase !== MATCH_PHASE.REGULAR) continue;
    const w =
      byWeek.get(m.week) ??
      { week: m.week, total: 0, completed: 0, pending: 0 };
    w.total++;
    if (m.status === MATCH_STATUS.COMPLETED) w.completed++;
    else w.pending++;
    byWeek.set(m.week, w);
  }
  const weeks = [...byWeek.values()].sort((a, b) => a.week - b.week);
  const total = weeks.reduce((n, w) => n + w.total, 0);
  const completed = weeks.reduce((n, w) => n + w.completed, 0);
  const pending = total - completed;
  return {
    total,
    completed,
    pending,
    allComplete: total > 0 && pending === 0,
    weeks,
    pendingWeeks: weeks.filter((w) => w.pending > 0).map((w) => w.week),
  };
}

/**
 * A list of week numbers as a reader would write it: "week 5", "weeks 4–5",
 * "weeks 1, 3 and 5–7". Consecutive weeks collapse into a range, so a long
 * backlog doesn't print as a wall of numbers. Empty input gives "".
 */
export function weekList(weeks: readonly number[]): string {
  const sorted = [...new Set(weeks)].sort((a, b) => a - b);
  if (sorted.length === 0) return "";
  const runs: string[] = [];
  for (let i = 0; i < sorted.length; ) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++;
    runs.push(i === j ? `${sorted[i]}` : `${sorted[i]}–${sorted[j]}`);
    i = j + 1;
  }
  const list =
    runs.length > 1
      ? `${runs.slice(0, -1).join(", ")} and ${runs[runs.length - 1]}`
      : runs[0];
  return `${sorted.length === 1 ? "week" : "weeks"} ${list}`;
}

/** A short human summary of what's outstanding, e.g. for a toast/banner. */
export function pendingResultsMessage(status: RegularStatus): string | null {
  if (status.pending === 0) return null;
  const m = status.pending === 1 ? "match" : "matches";
  return `${status.pending} regular-season ${m} still ${
    status.pending === 1 ? "needs" : "need"
  } results (${weekList(status.pendingWeeks)}).`;
}

/**
 * /schedule's public banner: regular fixtures past the automatic import
 * window (`windowHours` after kickoff) with no result. It names that window
 * because /admin counts results from kickoff, and two different counts both
 * called "outstanding" read as one fact that disagrees with itself.
 */
export function overdueResultsMessage(
  status: RegularStatus,
  windowHours: number,
): string | null {
  if (status.pending === 0) return null;
  const n = status.pending;
  const days = windowHours / 24;
  const age = Number.isInteger(days)
    ? `${days} day${days === 1 ? "" : "s"}`
    : `${windowHours} hours`;
  return `${n} regular-season ${n === 1 ? "match" : "matches"} kicked off over ${age} ago and ${n === 1 ? "has" : "have"} no final result yet (${weekList(status.pendingWeeks)}).`;
}

/**
 * How many teams make the playoffs, in the words the standings use: "Top 4 of
 * each group make the playoffs", "The group winners make the playoffs", "8
 * playoff places". Null with no bracket.
 */
export function playoffPlacesPhrase(
  bracketSize: number,
  /** Places each group sends, in a group-stage season. */
  groupQualifiers: number[] | null = null,
): string | null {
  if (bracketSize <= 0) return null;
  const evenShare =
    groupQualifiers && groupQualifiers.every((count) => count === groupQualifiers[0])
      ? groupQualifiers[0]
      : null;
  if (groupQualifiers && evenShare)
    return evenShare === 1
      ? "The group winners make the playoffs"
      : `Top ${evenShare} of each group make the playoffs`;
  return `${bracketSize} playoff place${bracketSize === 1 ? "" : "s"}`;
}

/**
 * The Standings card's one-line caption, decided by what has been PLAYED
 * rather than by the phase name: a table of zeros is never "final", and the
 * table stops being a race once every regular result is in (or the playoffs
 * have started).
 */
export function standingsCaption({
  status,
  postseason,
  bracketSize,
  eligibleTeams,
  groupQualifiers = null,
}: {
  status: RegularStatus;
  postseason: boolean;
  bracketSize: number;
  eligibleTeams: number;
  /** Places each group sends, in a group-stage season. */
  groupQualifiers?: number[] | null;
}): string {
  const everyone = eligibleTeams > 0 && bracketSize >= eligibleTeams;
  const places = everyone
    ? `All ${eligibleTeams} teams make the playoffs`
    : playoffPlacesPhrase(bracketSize, groupQualifiers);
  if (status.completed === 0)
    return ["No results yet", places].filter(Boolean).join(" · ");
  if (status.allComplete || postseason)
    return groupQualifiers ? "Final group tables" : "Final regular-season table";
  if (everyone) return `${places} · results decide the seeds`;
  return [places, `${eligibleTeams} eligible teams`]
    .filter(Boolean)
    .join(" · ");
}

type TimedMatchLike = MatchLike & { scheduledAt: Date | null };

/**
 * Regular fixtures whose result is actually due: live, or past kickoff with
 * no result yet. A fixture weeks in the future is still to play, not
 * "missing a result", so counting every unplayed match told admins on day
 * one to enter scores for games nobody had played.
 */
export function regularResultsDue<M extends TimedMatchLike>(
  matches: M[],
  nowMs: number,
): M[] {
  return matches.filter(
    (m) =>
      m.phase === MATCH_PHASE.REGULAR &&
      m.status !== MATCH_STATUS.COMPLETED &&
      (m.status === MATCH_STATUS.LIVE ||
        (m.scheduledAt != null && m.scheduledAt.getTime() <= nowMs)),
  );
}

/** The next regular fixture still to kick off: its week and kickoff. */
export function nextRegularKickoff(
  matches: TimedMatchLike[],
  nowMs: number,
): { week: number; at: Date } | null {
  let next: { week: number; at: Date } | null = null;
  for (const m of matches) {
    if (
      m.phase !== MATCH_PHASE.REGULAR ||
      m.status !== MATCH_STATUS.SCHEDULED ||
      m.scheduledAt == null ||
      m.scheduledAt.getTime() <= nowMs
    ) {
      continue;
    }
    const at = m.scheduledAt.getTime();
    if (
      !next ||
      at < next.at.getTime() ||
      (at === next.at.getTime() && m.week < next.week)
    ) {
      next = { week: m.week, at: m.scheduledAt };
    }
  }
  return next;
}

type ReportableMatch = {
  phase: string;
  status: string;
  scheduledAt: Date | null;
  homeTeamId: string;
  awayTeamId: string;
};

/**
 * A fixture whose result never came through: it kicked off before
 * `freshFrom` (the end of the automatic result-sync window) and not a single
 * game is recorded. Schedule marks these "Awaiting result".
 */
export function resultOverdue(
  match: Pick<ReportableMatch, "status" | "scheduledAt">,
  freshFrom: number,
): boolean {
  return (
    match.status === MATCH_STATUS.SCHEDULED &&
    match.scheduledAt != null &&
    match.scheduledAt.getTime() < freshFrom
  );
}

/**
 * The overdue fixtures a viewer should report themselves, oldest kickoff
 * first: they captain one of the two teams, and captains can still report
 * that match in the league's current phase (the match page's report card
 * uses the same phase rule).
 */
export function captainOverdueResults<M extends ReportableMatch>(
  matches: M[],
  captainTeamIds: ReadonlySet<string>,
  seasonStatus: string,
  nowMs: number,
): M[] {
  if (captainTeamIds.size === 0) return [];
  const freshFrom = nowMs - AUTO_SYNC.WINDOW_HOURS * 3600_000;
  return matches
    .filter(
      (m) =>
        (captainTeamIds.has(m.homeTeamId) ||
          captainTeamIds.has(m.awayTeamId)) &&
        (resultOverdue(m, freshFrom) || seriesStalled(m, nowMs)) &&
        matchResultsOpen(seasonStatus, m.phase),
    )
    .sort((a, b) => a.scheduledAt!.getTime() - b.scheduledAt!.getTime());
}
