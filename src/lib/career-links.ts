import { rivalPath } from "./rivalries";

/** The season someone is reading stays on every one of a player's pages,
 * and on the return trip from cards, shared games and season stories. */
export function careerProfilePath(id: string, seasonId?: string | null) {
  return "/players/" + encodeURIComponent(id) +
    (seasonId ? "?" + new URLSearchParams({ season: seasonId }) : "");
}

export function careerPath(id: string, seasonId?: string | null) {
  return careerProfilePath(id) + "/career" +
    (seasonId ? "?" + new URLSearchParams({ season: seasonId }) : "");
}

/** Match history, form and report card. */
export function playerGamesPath(id: string, seasonId?: string | null) {
  return careerProfilePath(id) + "/games" +
    (seasonId ? "?" + new URLSearchParams({ season: seasonId }) : "");
}

/** League heroes and pubs: every season at once, so a chosen season only
 * rides along for the other tabs. */
function playerHeroesPath(id: string, seasonId?: string | null) {
  return careerProfilePath(id) + "/heroes" +
    (seasonId ? "?" + new URLSearchParams({ season: seasonId }) : "");
}

export type PlayerTab = "overview" | "games" | "heroes" | "career" | "rivals";

/** The pages of a player with league games, in reading order. */
export function playerTabs(id: string, seasonId?: string | null): { key: PlayerTab; href: string; label: string }[] {
  return [
    { key: "overview", href: careerProfilePath(id, seasonId), label: "Overview" },
    { key: "games", href: playerGamesPath(id, seasonId), label: "Games" },
    { key: "heroes", href: playerHeroesPath(id, seasonId), label: "Heroes & pubs" },
    { key: "career", href: careerPath(id, seasonId), label: "Career" },
    { key: "rivals", href: rivalPath(id, seasonId), label: "Rivals" },
  ];
}

/** Sections of the old one-page profile, and where each lives now. Shared
 * links still name them (`/players/<id>#player-matches`). */
export function movedPlayerSections(id: string, seasonId?: string | null): Record<string, string> {
  const games = playerGamesPath(id, seasonId), heroes = playerHeroesPath(id, seasonId), career = careerPath(id, seasonId);
  return {
    "player-matches": games + "#player-matches",
    "player-performance": games + "#player-performance",
    "player-heroes": heroes + "#player-heroes",
    "player-scouting": heroes + "#player-scouting",
    "player-about": heroes + "#player-heroes",
    "player-career": career,
    "player-seasons": career + "#career-timeline",
    "career-achievements": career + "#career-achievements",
  };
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
