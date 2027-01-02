// What a moderator may do (Tim, 2027-01-01). Pure. An admin may do all of it
// and everything else. A moderator has only these few jobs, each opened by
// staffOrError(capability) in the actions that do it; every other admin
// action keeps adminOrError and refuses them. staffLimit says who they may
// do it to, from what staff-scope.ts reads.

import { ROLE } from "./constants";

export const STAFF_CAPABILITIES = [
  /** Answer medal-limit requests and smurf checks. */
  "checks",
  /** Remove or put back a signup; correct its MMR and the medal. */
  "signups",
  /** Set a player's live MMR (inhouses only). */
  "liveMmr",
  /** Ban from inhouses or the league, and lift a ban. */
  "bans",
  /** Sign, release and promote players. */
  "rosters",
  /** A team's name, logo and captain. */
  "teams",
  /** Answer a captain's standin request. */
  "standins",
] as const;

export type StaffCapability = (typeof STAFF_CAPABILITIES)[number];

/** May this role do this job at all? */
export function canStaff(
  role: string | null | undefined,
  capability: StaffCapability,
): boolean {
  return (
    role === ROLE.ADMIN ||
    (role === ROLE.MODERATOR && STAFF_CAPABILITIES.includes(capability))
  );
}

/** An admin or a moderator, for what both see (the staff's Edit links). */
export function isStaff(role: string | null | undefined): boolean {
  return role === ROLE.ADMIN || role === ROLE.MODERATOR;
}

export const STAFF_LIMIT = {
  SELF: "Moderators can't do this for themselves. Ask an admin.",
  OWN_TEAM: "Moderators can't change their own team here. Ask an admin.",
  OWN_MATCH: "Your team plays in this match, so another moderator or an admin has to answer.",
  STAFF: "Only an admin can do this to an admin or a moderator.",
} as const;

/** Who is acting, with what the limits need to know about them. */
export type StaffScope = {
  /** An admin has no limits, so the rest is left empty for one. */
  admin: boolean;
  userId: string;
  /** Every team they captain, play for or help run. */
  ownTeamIds: ReadonlySet<string>;
  /** Every admin and moderator. */
  staffIds: ReadonlySet<string>;
};

/**
 * Why this moderator can't do it to these people or teams, or null. The
 * actions refuse with it and the moderator page hides the control by it, so
 * the two can't disagree.
 */
export function staffLimit(
  scope: StaffScope,
  target: {
    /** People it is done to. */
    userIds?: readonly (string | null | undefined)[];
    /** People who must only not be the moderator (a new captain, a standin). */
    notSelfIds?: readonly (string | null | undefined)[];
    teamIds?: readonly (string | null | undefined)[];
    /** The teams are a match's two sides. */
    match?: boolean;
  },
): string | null {
  if (scope.admin) return null;
  const people = target.userIds ?? [];
  if ([...people, ...(target.notSelfIds ?? [])].includes(scope.userId)) return STAFF_LIMIT.SELF;
  if (people.some((id) => id && scope.staffIds.has(id))) return STAFF_LIMIT.STAFF;
  if (target.teamIds?.some((id) => id && scope.ownTeamIds.has(id))) {
    return target.match ? STAFF_LIMIT.OWN_MATCH : STAFF_LIMIT.OWN_TEAM;
  }
  return null;
}

/** staffLimit for a page: no scope is an admin's page, which has no limits. */
export function pageLimit(
  scope: StaffScope | undefined,
  target: Parameters<typeof staffLimit>[1],
): string | null {
  return scope ? staffLimit(scope, target) : null;
}
