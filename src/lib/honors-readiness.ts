import { MATCH_PHASE, MATCH_STATUS } from "./constants";
import type { HonorsGame } from "./honors";
import { decodeGamePlayers, trustedGamePlayers } from "./player-stats";

export const HONOR_WEEK_STATE = {
  IN_PROGRESS: "IN_PROGRESS",
  AWAITING_BOX_SCORES: "AWAITING_BOX_SCORES",
  READY: "READY",
} as const;

export type HonorWeekState =
  (typeof HONOR_WEEK_STATE)[keyof typeof HONOR_WEEK_STATE];

export type HonorReadinessGameInput = {
  id: string;
  radiantWin: boolean;
  radiantTeamId: string | null;
  direTeamId: string | null;
  winnerTeamId: string | null;
  players: string;
};

export type HonorReadinessMatchInput = {
  id: string;
  week: number;
  phase: string;
  status: string;
  homeTeamId: string;
  awayTeamId: string;
  homeScore: number;
  awayScore: number;
  forfeit: boolean;
  /** When the result went final; needed only to settle a week (settledAtMs). */
  completedAt?: Date | null;
  games: HonorReadinessGameInput[];
};

export type HonorReadinessIssue =
  | "MATCH_NOT_FINAL"
  | "GAME_COUNT_MISMATCH"
  | "INVALID_BOX_SCORE"
  | "UNATTRIBUTED_PLAYER"
  | "DUPLICATE_PLAYER"
  | "SIDE_TEAM_MISMATCH"
  | "RESULT_MISMATCH";

/** What an admin has to fix, in words (the data-quality page). */
export const HONOR_ISSUE_TEXT: Record<HonorReadinessIssue, string> = {
  MATCH_NOT_FINAL: "The series has no final score yet.",
  GAME_COUNT_MISMATCH: "The number of imported games doesn't match the final score.",
  INVALID_BOX_SCORE: "A game doesn't have ten valid player lines.",
  UNATTRIBUTED_PLAYER: "A league player in a game isn't credited to a team.",
  DUPLICATE_PLAYER: "A game lists the same league player twice.",
  SIDE_TEAM_MISMATCH: "A player is credited to the other team, or a side has no team.",
  RESULT_MISMATCH: "The imported games don't add up to the final score.",
};

export type HonorWeekReadiness = {
  week: number;
  state: HonorWeekState;
  issues: HonorReadinessIssue[];
  /** The series whose games hold the week, with what is wrong in each. */
  blockers: { matchId: string; issues: HonorReadinessIssue[] }[];
  /** Safe, attributed games. Empty until the whole week is publishable. */
  games: HonorsGame[];
  /** Played games with no box score, in a week settled without them. */
  missingGames: number;
  /** Wins those games gave each team, from the final scores (weeklyHonors). */
  unrecordedWins: [teamId: string, wins: number][];
};

/** How long a final week waits for a missing box score before it settles. */
export const HONORS_SETTLE_MS = 7 * 24 * 60 * 60 * 1000;

/** "One game has no box score, so its players' points aren't counted." or null. */
export function missingGamesNote(row: Pick<HonorWeekReadiness, "missingGames">): string | null {
  if (row.missingGames === 0) return null;
  return row.missingGames === 1
    ? "One game has no box score, so its players' points aren't counted."
    : `${row.missingGames} games have no box score, so their players' points aren't counted.`;
}

/** A final slate with no played evidence (normally all unplayed forfeits). */
export function isNoPerformanceHonorWeek(
  row: HonorWeekReadiness | undefined,
): boolean {
  return row?.state === HONOR_WEEK_STATE.READY && row.games.length === 0;
}

type ValidatedGame = {
  honorsGame: HonorsGame | null;
  issues: HonorReadinessIssue[];
};

function validateGame(
  match: HonorReadinessMatchInput,
  game: HonorReadinessGameInput,
): ValidatedGame {
  const decoded = decodeGamePlayers(game.players);
  // A league player outside both rosters (an unbooked fill-in, or a released
  // but registered player) is imported "for attribution only": a userId and
  // no teamId (results-and-opendota.md). For honors they count for the side
  // they played on, which is the team credit a booked standin already gets.
  // Requiring a stored teamId meant one such line held the whole week. A line
  // credited to the other team still holds it.
  const sideTeamId = (isRadiant: boolean) =>
    isRadiant ? game.radiantTeamId : game.direTeamId;
  const players = trustedGamePlayers(decoded).map((player) =>
    player.userId && !player.teamId && sideTeamId(player.isRadiant)
      ? { ...player, teamId: sideTeamId(player.isRadiant) }
      : player,
  );
  if (players.length !== 10) {
    return { honorsGame: null, issues: ["INVALID_BOX_SCORE"] };
  }

  const issues = new Set<HonorReadinessIssue>();
  // Someone who never signed in on the site (a last-minute fill-in) has no
  // league account to award, so their line can't win anything and doesn't hold
  // the week for the other nine. A league player with no side team still does.
  const league = players.filter((player) => player.userId);
  if (league.some((player) => !player.teamId)) issues.add("UNATTRIBUTED_PLAYER");
  if (new Set(league.map((player) => player.userId)).size !== league.length) {
    issues.add("DUPLICATE_PLAYER");
  }

  const matchTeams = new Set([match.homeTeamId, match.awayTeamId]);
  if (
    !game.radiantTeamId ||
    !game.direTeamId ||
    game.radiantTeamId === game.direTeamId ||
    !matchTeams.has(game.radiantTeamId) ||
    !matchTeams.has(game.direTeamId)
  ) {
    issues.add("SIDE_TEAM_MISMATCH");
  } else if (
    league.some(
      (player) =>
        player.teamId !==
        (player.isRadiant ? game.radiantTeamId : game.direTeamId),
    )
  ) {
    issues.add("SIDE_TEAM_MISMATCH");
  }

  const expectedWinner = game.radiantWin ? game.radiantTeamId : game.direTeamId;
  if (!expectedWinner || game.winnerTeamId !== expectedWinner) {
    issues.add("RESULT_MISMATCH");
  }

  return {
    honorsGame:
      issues.size === 0 ? { radiantWin: game.radiantWin, players } : null,
    issues: [...issues],
  };
}

function evaluateWeek(
  week: number,
  matches: HonorReadinessMatchInput[],
  settledAtMs: number | null,
): HonorWeekReadiness {
  if (matches.some((match) => match.status !== MATCH_STATUS.COMPLETED)) {
    return {
      week,
      state: HONOR_WEEK_STATE.IN_PROGRESS,
      issues: ["MATCH_NOT_FINAL"],
      blockers: [],
      games: [],
      missingGames: 0,
      unrecordedWins: [],
    };
  }

  // Some box scores never arrive (a private lobby OpenDota can't see). A week
  // after the last result, a series short of games stops holding the others.
  const settled = settledAtMs !== null && matches.every((match) =>
    match.completedAt != null &&
    settledAtMs - match.completedAt.getTime() > HONORS_SETTLE_MS,
  );
  let missingGames = 0;
  const unrecordedWins = new Map<string, number>();

  const blockers: HonorWeekReadiness["blockers"] = [];
  const games: HonorsGame[] = [];
  for (const match of matches) {
    const issues = new Set<HonorReadinessIssue>();
    const expectedGames = match.homeScore + match.awayScore;
    const short = settled && !match.forfeit && match.games.length < expectedGames;
    // A forfeit may correctly have fewer (including zero) Game rows than its
    // ruled score, but it cannot contain more played games than that score.
    // A played series must have a non-zero final and exactly that many rows.
    if (
      (!match.forfeit && !short &&
        (expectedGames === 0 || match.games.length !== expectedGames)) ||
      (match.forfeit && match.games.length > expectedGames)
    ) {
      issues.add("GAME_COUNT_MISMATCH");
    }

    const winnerCounts = new Map<string, number>();
    for (const game of match.games) {
      const validated = validateGame(match, game);
      for (const issue of validated.issues) issues.add(issue);
      if (validated.honorsGame) games.push(validated.honorsGame);
      if (game.winnerTeamId) {
        winnerCounts.set(
          game.winnerTeamId,
          (winnerCounts.get(game.winnerTeamId) ?? 0) + 1,
        );
      }
    }
    const unrecorded = [
      [match.homeTeamId, match.homeScore - (winnerCounts.get(match.homeTeamId) ?? 0)],
      [match.awayTeamId, match.awayScore - (winnerCounts.get(match.awayTeamId) ?? 0)],
    ] as const;
    if (
      !match.forfeit &&
      unrecorded.some(([, wins]) => (short ? wins < 0 : wins !== 0))
    ) {
      issues.add("RESULT_MISMATCH");
    }
    if (short) {
      missingGames += expectedGames - match.games.length;
      for (const [teamId, wins] of unrecorded) {
        if (wins > 0) unrecordedWins.set(teamId, (unrecordedWins.get(teamId) ?? 0) + wins);
      }
    }
    if (issues.size > 0) blockers.push({ matchId: match.id, issues: [...issues] });
  }

  if (blockers.length > 0) {
    return {
      week,
      state: HONOR_WEEK_STATE.AWAITING_BOX_SCORES,
      issues: [...new Set(blockers.flatMap((row) => row.issues))],
      blockers,
      games: [],
      missingGames: 0,
      unrecordedWins: [],
    };
  }
  return {
    week,
    state: HONOR_WEEK_STATE.READY,
    issues: [],
    blockers: [],
    games,
    missingGames,
    unrecordedWins: [...unrecordedWins],
  };
}

/**
 * Pure publication gate for weekly honors. Callers may safely pass a season's
 * whole schedule: postseason matches are ignored here, so a playoff fixture
 * reusing week 1 can never hold or contaminate regular-week awards.
 *
 * `settledAtMs` (the current time) lets a week settle without box scores that
 * never came. Only site pages pass it: an announcement never uses partial data.
 */
export function evaluateHonorWeeks(
  matches: HonorReadinessMatchInput[],
  settledAtMs: number | null = null,
): HonorWeekReadiness[] {
  const byWeek = new Map<number, HonorReadinessMatchInput[]>();
  for (const match of matches) {
    if (match.phase !== MATCH_PHASE.REGULAR) continue;
    const rows = byWeek.get(match.week) ?? [];
    rows.push(match);
    byWeek.set(match.week, rows);
  }
  return [...byWeek.entries()]
    .sort(([left], [right]) => right - left)
    .map(([week, rows]) => evaluateWeek(week, rows, settledAtMs));
}
