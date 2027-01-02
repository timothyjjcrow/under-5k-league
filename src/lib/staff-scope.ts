// What a moderator's limits need from the database (staff-permissions.ts):
// the teams that are theirs, and who else is staff. Nothing is read for an
// admin. Read when the action starts: joining a team a second later is the
// same history as a minute later.

import { ROLE } from "./constants";
import { prisma } from "./prisma";
import { staffLimit, type StaffScope } from "./staff-permissions";
import { parseAdminSteamIds } from "./users";
import type { SessionUser } from "./auth";

/** Every admin and moderator; the allowlist decides who is an admin. */
export function staffUsersWhere() {
  const steamIds = parseAdminSteamIds(process.env.ADMIN_STEAM_IDS);
  const admins =
    steamIds.length > 0
      ? [{ steamId: { in: steamIds } }]
      : process.env.NODE_ENV === "production"
        ? []
        : [{ role: ROLE.ADMIN }];
  return { OR: [...admins, { moderatorAt: { not: null } }] };
}

export async function loadStaffScope(staff: SessionUser): Promise<StaffScope> {
  const admin = staff.role === ROLE.ADMIN;
  if (admin) return { admin, userId: staff.id, ownTeamIds: new Set(), staffIds: new Set() };
  const mine = { some: { userId: staff.id } };
  const [teams, people] = await Promise.all([
    prisma.team.findMany({
      where: { OR: [{ captainId: staff.id }, { members: mine }, { staff: mine }] },
      select: { id: true },
    }),
    prisma.user.findMany({ where: staffUsersWhere(), select: { id: true } }),
  ]);
  return {
    admin,
    userId: staff.id,
    ownTeamIds: new Set(teams.map((t) => t.id)),
    staffIds: new Set(people.map((p) => p.id)),
  };
}

/** The refusal for one action, or null. */
export async function staffRefusal(
  staff: SessionUser,
  target: Parameters<typeof staffLimit>[1],
): Promise<string | null> {
  if (staff.role === ROLE.ADMIN) return null;
  return staffLimit(await loadStaffScope(staff), target);
}
