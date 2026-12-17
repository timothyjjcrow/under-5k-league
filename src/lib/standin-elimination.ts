import type { Match, Prisma, Season, Team } from "@prisma/client";
import { MATCH_PHASE, MATCH_STATUS, SEASON_STATUS } from "./constants";
import { isPlayoffPhase } from "./league-lifecycle";
import { loserNextRound, requiresPlayoffReset } from "./playoff-match-context";

type PlayoffSeason = Pick<Season, "isActive" | "status">;
type BracketMatch = Pick<
  Match,
  "phase" | "status" | "bracketSlot" | "homeTeamId" | "awayTeamId" | "winnerTeamId"
>;

function activePlayoffs(season: PlayoffSeason): boolean {
  return season.isActive && season.status === SEASON_STATUS.PLAYOFFS;
}

/** Follow the frozen draw. An upper loss or a first final that triggers
 * a reset leaves the loser in contention even before the next fixture exists. */
export function eliminatedBySeries(match: BracketMatch): string | null {
  if (
    !isPlayoffPhase(match.phase) ||
    match.status !== MATCH_STATUS.COMPLETED ||
    loserNextRound(match)
  ) return null;
  if (match.winnerTeamId === match.homeTeamId) return match.awayTeamId;
  if (match.winnerTeamId === match.awayTeamId) return match.homeTeamId;
  return null;
}

/**
 * Pass the season's entire bracket. Round one is seeded all at once with
 * every qualifier, so a team missing from it missed the cut. Once seeded,
 * a team needs an actual knockout loss. Winners can have several weeks
 * off before the lower bracket catches up.
 */
export function eliminatedTeamIds(
  season: PlayoffSeason,
  teams: readonly Pick<Team, "id" | "withdrawn">[],
  matches: readonly BracketMatch[],
): Set<string> {
  const out = new Set<string>();
  if (!activePlayoffs(season)) return out;
  const bracket = matches.filter((m) => isPlayoffPhase(m.phase));
  if (
    bracket.length === 0 ||
    bracket.some((m) =>
      m.phase === MATCH_PHASE.FINAL && m.status === MATCH_STATUS.COMPLETED && !requiresPlayoffReset(m)
    )
  ) return out;

  for (const { id, withdrawn } of teams) {
    if (withdrawn) continue;
    const mine = bracket.filter((m) => m.homeTeamId === id || m.awayTeamId === id);
    if (mine.some((m) => m.status !== MATCH_STATUS.COMPLETED)) continue;
    if (mine.length === 0 || mine.some((m) => eliminatedBySeries(m) === id)) out.add(id);
  }
  return out;
}

/** Re-read in the caller's transaction so a corrected result or bracket reset counts. */
export async function loadEliminatedTeamIds(
  db: Pick<Prisma.TransactionClient, "team" | "match">,
  season: PlayoffSeason & { id: string },
): Promise<Set<string>> {
  if (!activePlayoffs(season)) return new Set();
  const [teams, bracket] = await Promise.all([
    db.team.findMany({
      where: { seasonId: season.id },
      select: { id: true, withdrawn: true },
    }),
    db.match.findMany({
      where: {
        seasonId: season.id,
        phase: { in: [MATCH_PHASE.PLAYOFF, MATCH_PHASE.FINAL] },
      },
      select: {
        phase: true,
        status: true,
        bracketSlot: true,
        homeTeamId: true,
        awayTeamId: true,
        winnerTeamId: true,
      },
    }),
  ]);
  return eliminatedTeamIds(season, teams, bracket);
}
