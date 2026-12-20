import { shiftMatchNight } from "./schedule";
import { MATCH_PHASE, MATCH_STATUS } from "./constants";
import { playedSeriesFinalError, seriesScoreError } from "./standings";

export const MATCH_FINDER_ID = "adm-fixture-finder";
export const NIGHT_TOOLS_ID = "adm-match-night-tools";
export function matchCoverId(matchId: string) {
  return `adm-match-cover-${matchId}`;
}

type Fixture = {
  id: string;
  scheduleRevision: number;
  scheduledAt: Date | null;
};

/** A captain's separately agreed time must not set the league's rhythm.
 * Use the most common start, with the earlier time breaking a tie. */
export function weekBaseline(matches: readonly Pick<Fixture, "scheduledAt">[]) {
  const counts = new Map<number, number>();
  for (const { scheduledAt } of matches) {
    if (!scheduledAt) continue;
    const time = scheduledAt.getTime();
    counts.set(time, (counts.get(time) ?? 0) + 1);
  }
  return [...counts].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0];
}

/** Used identically for the on-screen preview and the transaction. Only
 * scheduled fixtures enter this function. Later dates retain local offsets. */
export function weekMoves<T extends Fixture>(
  currentMatches: T[],
  laterMatches: T[],
  current: number | undefined,
  night: Date,
) {
  const currentMoves = currentMatches
    .filter(match => match.scheduledAt?.getTime() !== night.getTime())
    .map(match => ({ match, scheduledAt: night }));
  const laterMoves = current == null || current === night.getTime() ? [] :
    laterMatches.flatMap(match => match.scheduledAt ? [{
      match,
      scheduledAt: shiftMatchNight(match.scheduledAt, new Date(current), night),
    }] : []);
  const moves = [...currentMoves, ...laterMoves];
  // Claim both the displayed times and the target. A changed target may
  // reflect a browser restoring a different date in a partially filled form.
  const revision = JSON.stringify(moves.map(({ match, scheduledAt }) =>
    [match.id, match.scheduleRevision, match.scheduledAt?.getTime(), scheduledAt.getTime()],
  ).sort(([a], [b]) => String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0));
  return { currentMoves, laterMoves, moves, revision };
}

type ScoreFixture = Fixture & {
  homeTeamId: string; awayTeamId: string; status: string; bestOf: number;
  homeScore: number; awayScore: number; forfeit: boolean; winnerTeamId: string | null;
  games: { id: string; winnerTeamId: string | null }[];
};

export function scoreRevision(match: ScoreFixture) {
  return JSON.stringify([
    match.id, match.scheduledAt?.getTime(), match.scheduleRevision,
    match.homeTeamId, match.awayTeamId, match.status, match.bestOf,
    match.homeScore, match.awayScore, match.forfeit, match.winnerTeamId,
    match.games.map(game => [game.id, game.winnerTeamId]).sort(),
  ]);
}

/** The editor and both write transactions must agree on exactly which
 * imported wins can be carried through a manual finish and restored later. */
export function partialSeries(match: ScoreFixture & { phase: string }) {
  const { games, homeTeamId, awayTeamId, homeScore, awayScore, bestOf, phase } = match;
  const playedHome = games.filter(game => game.winnerTeamId === homeTeamId).length;
  const playedAway = games.filter(game => game.winnerTeamId === awayTeamId).length;
  const supported = (phase === MATCH_PHASE.REGULAR && bestOf === 2) ||
    ((phase === MATCH_PHASE.PLAYOFF || phase === MATCH_PHASE.FINAL) && bestOf === 3);
  const undecided = supported && games.length > 0 && games.length < bestOf &&
    playedHome + playedAway === games.length && Math.max(playedHome, playedAway) < 2;
  const live = undecided && match.status === MATCH_STATUS.LIVE && !match.forfeit &&
    match.winnerTeamId === null && homeScore === playedHome && awayScore === playedAway;
  const winner = homeScore === awayScore ? null : homeScore > awayScore ? homeTeamId : awayTeamId;
  const final = undecided && match.status === MATCH_STATUS.COMPLETED &&
    homeScore >= playedHome && awayScore >= playedAway && match.winnerTeamId === winner &&
    !playedSeriesFinalError(bestOf, homeScore, awayScore);
  return {
    playedHome, playedAway,
    canFinishWithoutStats: live || (final && match.forfeit),
    partialFinal: final && !match.forfeit,
  };
}

export function finalScoreChoices(bestOf: number) {
  const even = bestOf % 2 === 0;
  const max = even ? bestOf : Math.ceil(bestOf / 2);
  const scores: [number, number][] = [];
  for (let away = 0; away <= max; away++) {
    if (even) scores.push([max - away, away]);
    else if (away < max) scores.push([max, away]);
    else for (let home = max - 1; home >= 0; home--) scores.push([home, max]);
  }
  return scores;
}

export function scorePreviewError(
  bestOf: number, home: number, away: number, ruling: boolean, winnerRequired: boolean,
  playedHome: number, playedAway: number,
) {
  if (![home, away].every(n => Number.isInteger(n) && n >= 0)) {
    return "Enter both scores as whole numbers.";
  }
  if (home < playedHome || away < playedAway) return "A ruling must keep every imported win.";
  if (winnerRequired && home === away) return "This series needs a winner.";
  return ruling ? seriesScoreError(bestOf, home, away) : playedSeriesFinalError(bestOf, home, away);
}
