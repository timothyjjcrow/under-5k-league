import {
  REGISTRATION_STATUS,
  REGISTRATION_TYPE,
  SEASON_STATUS,
} from "./constants";
import { postAuctionWorkOpen } from "./league-lifecycle";
import {
  leagueRoleSyncMessage,
  plural,
  type LeagueRoleSyncCounts,
  type LeagueRoleTargets,
} from "./league-role";

// The Discord "Standin" role (Tim's call, 2026-11-17): every league Discord
// marks the people a captain can call on to cover a seat, and the site keeps
// that role right by itself. This file is the rule, pure; the ledger every
// kept role shares is league-role.ts, and standin-role-service.ts reads the
// league and talks to Discord through discord-roles.ts.

/** The active season's phase, as the rule needs it. */
export type StandinRoleSeason = {
  status: string;
  /** The season's Draft row status, or null when it has none. */
  draftStatus: string | null;
};

/** One signup in the active season. */
export type StandinRoleSignup = {
  type: string;
  status: string;
  /** Holds a roster seat (or captains a team) this season. */
  rostered: boolean;
  /** Opted in on a team that is out of the current playoff bracket. */
  playoffVolunteer?: boolean;
};

/**
 * Who holds the Standin role. Only the ACTIVE season counts, and never once
 * it is COMPLETE (the season ended). Within it, an ACTIVE signup with no
 * roster seat holds the role when it is:
 *
 * - a STANDIN signup, in every phase from signups on; or
 * - a PLAYER signup once the auction is done (`postAuctionWorkOpen`: DRAFT
 *   after the auction, the regular season, the playoffs). That is a free
 *   agent, who can cover a seat. Before the auction an unrostered player is
 *   in the draft pool, not a standin.
 *
 * Rostered players who opt in after elimination also hold it for the rest
 * of the playoffs. Withdrawn and removed signups never hold it.
 */
export function holdsStandinRole(
  season: StandinRoleSeason | null,
  signup: StandinRoleSignup | null,
): boolean {
  if (!season || !signup) return false;
  if (season.status === SEASON_STATUS.COMPLETE) return false;
  if (signup.status !== REGISTRATION_STATUS.ACTIVE) return false;
  if (signup.rostered) {
    return season.status === SEASON_STATUS.PLAYOFFS &&
      signup.type === REGISTRATION_TYPE.PLAYER && !!signup.playoffVolunteer;
  }
  if (signup.type === REGISTRATION_TYPE.STANDIN) return true;
  if (signup.type === REGISTRATION_TYPE.PLAYER) {
    return postAuctionWorkOpen(season.status, season.draftStatus);
  }
  return false;
}

/** A signup with the account the role goes on. */
export type StandinRoleEntry = StandinRoleSignup & {
  userId: string;
  /** The OAuth-proven Discord account; null when they haven't linked one. */
  discordId: string | null;
};

export type StandinRoleTargets = LeagueRoleTargets & {
  /** Registered standins and playoff volunteers. The rest are free agents. */
  standins: number;
};

/** Apply the rule to every signup of the active season. */
export function standinRoleTargets(
  season: StandinRoleSeason | null,
  entries: StandinRoleEntry[],
): StandinRoleTargets {
  const holders = new Set<string>();
  const others = new Set<string>();
  const unlinked = new Set<string>();
  let standins = 0;
  for (const entry of entries) {
    const holds = holdsStandinRole(season, entry);
    if (holds && (entry.type === REGISTRATION_TYPE.STANDIN || entry.rostered)) standins++;
    if (!entry.discordId) {
      if (holds) unlinked.add(entry.userId);
      continue;
    }
    if (holds) holders.add(entry.discordId);
    else others.add(entry.discordId);
  }
  // A discordId is unique per user and a user signs up once per season, so
  // nobody is in both sets; the delete keeps "holder" winning regardless.
  for (const id of holders) others.delete(id);
  return {
    holders: [...holders].sort(),
    others: [...others].sort(),
    unlinkedUserIds: [...unlinked].sort(),
    standins,
  };
}

/** The admin sync's counts, including how many holders are standins. */
export type StandinRoleSyncCounts = LeagueRoleSyncCounts & {
  /** Registered standins and playoff volunteers. The rest are free agents. */
  standins: number;
};

/** The admin sync's toast: counts first, then anything that needs a hand. */
export function standinRoleSyncMessage(c: StandinRoleSyncCounts): string {
  const freeAgents = c.holders - c.standins;
  return leagueRoleSyncMessage(
    {
      name: "Standin",
      who:
        c.holders === 0
          ? "Nobody should have the Standin role right now"
          : `${plural(c.holders, "player should", "players should")} have the Standin role (${plural(c.standins, "standin", "standins")}, ${plural(freeAgents, "free agent", "free agents")})`,
      unlinked: { one: "signup has", many: "signups have" },
    },
    c,
  );
}
