import { SEASON_STATUS } from "./constants";
import type { LeagueRegion } from "./league-config";
import {
  leagueRoleSyncMessage,
  plural,
  type LeagueRoleSyncCounts,
  type LeagueRoleTargets,
} from "./league-role";

// The Discord "Captain" role (2026-12-01): each league Discord marks the
// season's captains, and its private #captains channel is open to that role
// (and League Admin), so the role is how a captain gets the channel. It was
// given by hand until the site kept it, the way it keeps Standin
// (standin-role.ts). This file is the rule, pure; the ledger both roles share
// is league-role.ts, and captain-role-service.ts reads the league and talks
// to Discord through discord-roles.ts.

/** The active season, as the rule needs it. */
export type CaptainRoleSeason = {
  id: string;
  status: string;
};

/** One team of any season, with the account its captain's role goes on. */
export type CaptainRoleTeam = {
  seasonId: string;
  /** The team quit mid-season (withdrawTeam). */
  withdrawn: boolean;
  /** Team.captainId. */
  userId: string;
  /** The captain's OAuth-proven Discord account; null when not linked. */
  discordId: string | null;
};

/**
 * Who holds the Captain role: the captain of a team in the ACTIVE season
 * that hasn't withdrawn, in every phase from signups on, and never once the
 * season is COMPLETE (the season ended). Captaincy is `Team.captainId`, so
 * addCaptain gives it, and removeCaptain, changeCaptain and
 * transferCaptaincy move it; a withdrawn team's captain loses it.
 */
export function holdsCaptainRole(
  season: CaptainRoleSeason | null,
  team: Pick<CaptainRoleTeam, "seasonId" | "withdrawn"> | null,
): boolean {
  if (!season || !team) return false;
  if (season.status === SEASON_STATUS.COMPLETE) return false;
  if (team.seasonId !== season.id) return false;
  return !team.withdrawn;
}

/**
 * Apply the rule to every team the league has had. `others` is every linked
 * captain who shouldn't hold it, last season's included: the admin sync
 * checks them live, and a new role id presumes they still carry it (it was
 * given by hand before the site kept it).
 */
export function captainRoleTargets(
  season: CaptainRoleSeason | null,
  teams: CaptainRoleTeam[],
): LeagueRoleTargets {
  const holders = new Set<string>();
  const others = new Set<string>();
  const unlinked = new Set<string>();
  for (const team of teams) {
    const holds = holdsCaptainRole(season, team);
    if (!team.discordId) {
      if (holds) unlinked.add(team.userId);
      continue;
    }
    if (holds) holders.add(team.discordId);
    else others.add(team.discordId);
  }
  // Someone who captained last season and captains this one holds it.
  for (const id of holders) others.delete(id);
  return {
    holders: [...holders].sort(),
    others: [...others].sort(),
    unlinkedUserIds: [...unlinked].sort(),
  };
}

/**
 * Each league's own Captain role (the one that opens its #captains channel),
 * used until an admin saves another id (or turns it off) on /admin's Discord
 * card, so the site keeps it with no setup. Read from each server's role
 * list on 2026-12-01. Null would mean no known role: the site then leaves
 * Captain alone until one is saved.
 */
export const CAPTAIN_ROLE_DEFAULT_IDS: Record<LeagueRegion, string | null> = {
  us: "1524293427523616828",
  eu: "1545717985342267444",
};

/** What the `captainRoleId` Setting holds after an admin saves it blank. */
export const CAPTAIN_ROLE_OFF = "off";

/**
 * The role id the site keeps, from the saved Setting: a saved id wins, a
 * saved blank ("off") turns it off, and nothing saved means the league's
 * default.
 */
export function resolveCaptainRoleId(
  stored: string | null,
  region: LeagueRegion,
): string | null {
  if (stored === CAPTAIN_ROLE_OFF) return null;
  return stored || CAPTAIN_ROLE_DEFAULT_IDS[region] || null;
}

/** The admin sync's toast: counts first, then anything that needs a hand. */
export function captainRoleSyncMessage(c: LeagueRoleSyncCounts): string {
  return leagueRoleSyncMessage(
    {
      name: "Captain",
      who:
        c.holders === 0
          ? "Nobody should have the Captain role right now"
          : `${plural(c.holders, "captain should", "captains should")} have the Captain role`,
      unlinked: { one: "captain has", many: "captains have" },
    },
    c,
  );
}
