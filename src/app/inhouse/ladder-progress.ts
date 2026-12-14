import { MONTH_MIN_GAMES, PROVISIONAL_GAMES } from "@/lib/inhouse-stats";

type Score = { games: number; wins: number; rating?: number };

/** Use adjacent official ranks, never the visible order after filtering.
 * Elo is rounded and wins have tiebreakers, so a gap isn't a promotion target. */
export function ladderProgress(
  player: Score,
  rank: number | null,
  rows: Score[],
  rankedCount: number,
) {
  if (rank === null) {
    const left = (player.rating == null ? MONTH_MIN_GAMES : PROVISIONAL_GAMES) - player.games;
    return `${left} more ${left === 1 ? "game" : "games"} to rank`;
  }
  if (rankedCount < 2) return "First ranked player";
  const adjacent = rank === 1 ? 2 : rank - 1;
  const other = rows[adjacent - 1];
  const elo = player.rating != null && other.rating != null
    ? player.rating - other.rating
    : null;
  const gap = Math.abs(elo ?? (player.wins - other.wins));
  const metric = elo !== null ? "Elo" : gap === 1 ? "win" : "wins";
  return gap
    ? `${gap} ${metric} ${rank === 1 ? "ahead of" : "behind"} #${adjacent}`
    : `Same ${metric} as #${adjacent}`;
}
