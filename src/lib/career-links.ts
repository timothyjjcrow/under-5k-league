/** The profile reads this scope for its match history. Keep it on the
 * return trip from cards, shared games and season stories. */
export function careerProfilePath(id: string, seasonId?: string | null) {
  return "/players/" + encodeURIComponent(id) +
    (seasonId ? "?" + new URLSearchParams({ season: seasonId }) : "");
}
