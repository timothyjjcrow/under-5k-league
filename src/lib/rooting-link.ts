import { MATCH_PHASE, MATCH_STATUS, SEASON_STATUS } from "./constants";
import { bracketShapeProblem, type PlayoffFieldProjection } from "./playoff-field";
import type { StakesMatchRow } from "./stakes";

type Fixture = Pick<StakesMatchRow, "phase" | "status" | "forfeit" | "homeTeamId" | "awayTeamId">;

/** Schedule with What if switched on, following a team when one is named. */
export function whatIfHref(teamId?: string | null) {
  return "/schedule?" + new URLSearchParams({ whatif: teamId ?? "1" });
}

/** Use the page's existing field, without running any extra projections.
 * A spectator can choose any team. A team link needs another series in its own table. */
export function rootingGuideHref(
  season: { status: string; isActive: boolean },
  field: PlayoffFieldProjection,
  matches: readonly Fixture[],
  teamId?: string,
): string | null {
  if (!season.isActive || season.status !== SEASON_STATUS.REGULAR_SEASON ||
    !field.bracketSize || bracketShapeProblem(field)) return null;

  const available = (field.groups ?? [field]).some((table) => {
    if (table.eligibleStandings.length < 3 || table.tiebreakers.error) return false;
    const eligible = new Set(table.eligibleStandings.map((row) => row.teamId));
    if (teamId && !eligible.has(teamId)) return false;
    if (matches.some((m) => m.phase === MATCH_PHASE.TIEBREAKER &&
      (eligible.has(m.homeTeamId) || eligible.has(m.awayTeamId)))) return false;
    return matches.some((m) =>
      m.phase === MATCH_PHASE.REGULAR && !m.forfeit &&
      (m.status === MATCH_STATUS.SCHEDULED || m.status === MATCH_STATUS.LIVE) &&
      m.homeTeamId !== teamId && m.awayTeamId !== teamId && m.homeTeamId !== m.awayTeamId &&
      eligible.has(m.homeTeamId) && eligible.has(m.awayTeamId),
    );
  });
  if (!available) return null;
  return whatIfHref(teamId) + "#sim-rooting";
}
