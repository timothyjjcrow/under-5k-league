import { prisma } from "./prisma";
import { singleActiveSeason } from "./season";
import { loadEliminatedTeamIds } from "./standin-elimination";
import { SETTING_KEYS } from "./settings";
import { getStandinRoleConfig, setStandinRole, type RoleConfig } from "./discord-roles";
import { getStandinRoleId } from "./discord";
import {
  getLeagueRoleStatus,
  reconcileLeagueRole,
  refreshLeagueRole,
  syncLeagueRole,
  syncLeagueRoleFromWorker,
  type LeagueRoleSpec,
  type LeagueRoleSyncOptions,
  type LeagueRoleSyncOutcome,
} from "./league-role-service";
import {
  standinRoleTargets,
  type StandinRoleSeason,
  type StandinRoleSyncCounts,
  type StandinRoleTargets,
} from "./standin-role";

// The Discord "Standin" role, kept on the active season's standins and free
// agents (Tim's call, 2026-11-17; the rule is holdsStandinRole in
// standin-role.ts). The passes, the ledger and the admin's "Sync Standin
// role now" are the engine every kept role shares (league-role-service.ts);
// this file is the role's spec: who the rule covers, its Settings and its
// write. A new role id starts with an empty ledger and leaves the old role
// where it is.

/** Everything the rule needs about the active season and its current bracket. */
export async function loadStandinRoleTargets(): Promise<{
  seasonId: string | null;
  targets: StandinRoleTargets;
}> {
  const active = singleActiveSeason(
    await prisma.season.findMany({
      where: { isActive: true },
      orderBy: { createdAt: "desc" },
      take: 2,
      select: {
        id: true,
        isActive: true,
        status: true,
        draft: { select: { status: true } },
      },
    }),
  );
  if (!active) {
    return { seasonId: null, targets: standinRoleTargets(null, []) };
  }
  const season: StandinRoleSeason = {
    status: active.status,
    draftStatus: active.draft?.status ?? null,
  };
  const [signups, members, teams, eliminated] = await Promise.all([
    prisma.registration.findMany({
      where: { seasonId: active.id },
      select: {
        userId: true,
        type: true,
        status: true,
        user: { select: { discordId: true } },
      },
    }),
    prisma.teamMember.findMany({
      where: { seasonId: active.id },
      select: { userId: true, teamId: true, playoffStandin: true },
    }),
    prisma.team.findMany({
      where: { seasonId: active.id },
      select: { captainId: true },
    }),
    loadEliminatedTeamIds(prisma, active),
  ]);
  const rostered = new Set<string>([
    ...members.map((m) => m.userId),
    ...teams.map((t) => t.captainId),
  ]);
  const volunteers = new Set(members
    .filter((m) => m.playoffStandin && eliminated.has(m.teamId))
    .map((m) => m.userId));
  return {
    seasonId: active.id,
    targets: standinRoleTargets(
      season,
      signups.map((s) => ({
        userId: s.userId,
        discordId: s.user.discordId,
        type: s.type,
        status: s.status,
        rostered: rostered.has(s.userId),
        playoffVolunteer: volunteers.has(s.userId),
      })),
    ),
  };
}

const STANDIN_ROLE: LeagueRoleSpec<StandinRoleTargets> = {
  name: "Standin",
  keys: {
    state: SETTING_KEYS.STANDIN_ROLE_STATE,
    at: SETTING_KEYS.STANDIN_ROLE_AT,
    checkAt: SETTING_KEYS.STANDIN_ROLE_CHECK_AT,
  },
  config: getStandinRoleConfig,
  roleId: getStandinRoleId,
  targets: async () => (await loadStandinRoleTargets()).targets,
  write: setStandinRole,
  presumeOthersOnNewLedger: false,
};

/** One automatic pass (league-role-service.ts syncLeagueRole). */
export function syncStandinRole(
  options: LeagueRoleSyncOptions = {},
): Promise<LeagueRoleSyncOutcome> {
  return syncLeagueRole(STANDIN_ROLE, options);
}

/** A pass after the response; never throws. */
export function refreshStandinRole(
  options: { retryNow?: string[] } = {},
): Promise<void> {
  return refreshLeagueRole(STANDIN_ROLE, options);
}

/** The worker's look, once per pass. */
export function syncStandinRoleFromWorker(
  changed: boolean,
  options: { nowMs?: number; deadlineAtMs?: number } = {},
): Promise<LeagueRoleSyncOutcome | "idle"> {
  return syncLeagueRoleFromWorker(STANDIN_ROLE, changed, options);
}

export type StandinRoleReconcile =
  | { ok: true; counts: StandinRoleSyncCounts }
  | { ok: false; error: string };

/** The admin's "Sync Standin role now": every member it checks, read live. */
export async function reconcileStandinRole(
  options: { deadlineMs?: number; cfg?: RoleConfig } = {},
): Promise<StandinRoleReconcile> {
  const result = await reconcileLeagueRole(STANDIN_ROLE, options);
  if (!result.ok) return result;
  return {
    ok: true,
    counts: { ...result.counts, standins: result.targets.standins },
  };
}

/** What /admin's Discord card shows about the role, from the database only. */
export type StandinRoleStatus = {
  roleId: string | null;
  /** Bot token and guild are set. */
  botReady: boolean;
  forbidden: boolean;
  /** Signups the rule gives the role to, linked or not. */
  holders: number;
  standins: number;
  unlinkedNames: string[];
  /** How many the site last made sure hold it (the ledger). */
  given: number;
  /** How many weren't in the server when last tried. */
  away: number;
};

export async function getStandinRoleStatus(): Promise<StandinRoleStatus> {
  const status = await getLeagueRoleStatus(STANDIN_ROLE);
  const { targets } = status;
  const unlinked = targets.unlinkedUserIds.length
    ? await prisma.user.findMany({
        where: { id: { in: targets.unlinkedUserIds } },
        select: { name: true },
        orderBy: [{ name: "asc" }, { id: "asc" }],
      })
    : [];
  return {
    roleId: status.roleId,
    botReady: status.botReady,
    forbidden: status.forbidden,
    holders: targets.holders.length + targets.unlinkedUserIds.length,
    standins: targets.standins,
    unlinkedNames: unlinked.map((u) => u.name),
    given: status.given,
    away: status.away,
  };
}
