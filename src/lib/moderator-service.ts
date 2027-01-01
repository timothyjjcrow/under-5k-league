// Who the moderators are (Tim, 2027-01-01). An admin adds and removes them
// on /admin/system, per site. The grant is User.moderatorAt, which
// getSessionUser reads with the rest of the row, so a removal takes effect
// on that person's next request.

import { ROLE } from "./constants";
import { prisma } from "./prisma";
import { sessionRole } from "./users";

const select = {
  id: true,
  name: true,
  avatar: true,
  steamId: true,
  role: true,
  moderatorAt: true,
  discordId: true,
} as const;

/** The moderators, newest last. */
export async function loadModerators() {
  return prisma.user.findMany({
    where: { moderatorAt: { not: null } },
    orderBy: [{ moderatorAt: "asc" }, { id: "asc" }],
    select,
  });
}

/** Players whose name holds `query`, who could be made a moderator. */
export async function findModeratorCandidates(query: string) {
  const term = query.trim().toLowerCase();
  if (!term) return [];
  // SQLite has no insensitive mode, and one admin's search over the user
  // list is cheap (the inhouse players' search does the same).
  const users = await prisma.user.findMany({
    where: { moderatorAt: null },
    orderBy: [{ name: "asc" }, { id: "asc" }],
    select: { ...select, discordName: true },
  });
  return users
    .filter((u) => sessionRole(u) === ROLE.USER)
    .filter((u) => `${u.name} ${u.discordName}`.toLowerCase().includes(term))
    .slice(0, 10);
}

type Result = { ok: true; name: string } | { ok: false; error: string };

export async function addModerator(userId: string): Promise<Result> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select });
  if (!user) return { ok: false, error: "Choose a player." };
  if (sessionRole(user) === ROLE.ADMIN) {
    return { ok: false, error: `${user.name} is an admin, which already covers it.` };
  }
  const made = await prisma.user.updateMany({
    where: { id: userId, moderatorAt: null },
    data: { moderatorAt: new Date() },
  });
  return made.count === 1
    ? { ok: true, name: user.name }
    : { ok: false, error: `${user.name} is already a moderator.` };
}

export async function removeModerator(userId: string): Promise<Result> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select });
  if (!user) return { ok: false, error: "Choose a moderator." };
  const gone = await prisma.user.updateMany({
    where: { id: userId, moderatorAt: { not: null } },
    data: { moderatorAt: null },
  });
  return gone.count === 1
    ? { ok: true, name: user.name }
    : { ok: false, error: `${user.name} isn't a moderator.` };
}
