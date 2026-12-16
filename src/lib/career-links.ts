/** The profile reads this scope for its match history. Keep it on the
 * return trip from cards, shared games and season stories. */
export function careerProfilePath(id: string, seasonId?: string | null) {
  return "/players/" + encodeURIComponent(id) +
    (seasonId ? "?" + new URLSearchParams({ season: seasonId }) : "");
}

export function careerPath(id: string, seasonId?: string | null) {
  return careerProfilePath(id) + "/career" +
    (seasonId ? "?" + new URLSearchParams({ season: seasonId }) : "");
}

type Season = { seasonId: string; seasonName: string };
export type ProfileCareerScope = { selected?: Season; played: boolean };

/** A roster-only season is valid even when it has no match-history group.
 * Unknown season links follow the profile's existing all-seasons fallback. */
export function profileCareerScope(
  requested: string | undefined, played: boolean, selected: Season | undefined, rosters: readonly Season[],
): ProfileCareerScope | null {
  const season = selected ?? (requested ? rosters.find(row => row.seasonId === requested) : undefined);
  // Keep the header's props independent of the imported boxes inside history groups.
  if (season) return {
    selected: { seasonId: season.seasonId, seasonName: season.seasonName },
    played: !!selected,
  };
  return played || rosters.length > 0 ? { played } : null;
}
