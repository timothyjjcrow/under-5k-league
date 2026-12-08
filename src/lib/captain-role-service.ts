import { prisma } from "./prisma";
import { singleActiveSeason } from "./season";
import { SETTING_KEYS } from "./settings";
import { getCaptainRoleConfig, setCaptainRole, type RoleConfig } from "./discord-roles";
import { getCaptainRoleId } from "./discord";
import {
  getLeagueRoleStatus,
  reconcileLeagueRole,
  refreshLeagueRole,
  syncLeagueRole,
  syncLeagueRoleFromWorker,
  type LeagueRoleReconcile,
  type LeagueRoleSpec,
  type LeagueRoleSyncOptions,
  type LeagueRoleSyncOutcome,
} from "./league-role-service";
import type { LeagueRoleTargets } from "./league-role";
import { captainRoleTargets } from "./captain-role";

// The Discord "Captain" role, kept on the active season's captains
// (2026-12-01; the rule is holdsCaptainRole in captain-role.ts). It opens
// each league's private #captains channel. The passes, the ledger and the
// admin's "Sync Captain role now" are the engine every kept role shares
// (league-role-service.ts), the same as Standin; this file is the role's
// spec. Unlike Standin, a role id with no ledger yet presumes every past
// captain still carries it (the role was given by hand before), so the first
// pass takes it off last season's captains with no admin step.

/** Every team the league has had, with its captain's Discord: three reads. */
export async function loadCaptainRoleTargets(): Promise<LeagueRoleTargets> {
  const [seasons, teams] = await Promise.all([
    prisma.season.findMany({
      where: { isActive: true },
      orderBy: { createdAt: "desc" },
      take: 2,
      select: { id: true, status: true },
    }),
    prisma.team.findMany({
      select: {
        seasonId: true,
        withdrawn: true,
        captainId: true,
        captain: { select: { discordId: true } },
      },
    }),
  ]);
  return captainRoleTargets(
    singleActiveSeason(seasons),
    teams.map((t) => ({
      seasonId: t.seasonId,
      withdrawn: t.withdrawn,
      userId: t.captainId,
      discordId: t.captain.discordId,
    })),
  );
}

const CAPTAIN_ROLE: LeagueRoleSpec = {
  name: "Captain",
  keys: {
    state: SETTING_KEYS.CAPTAIN_ROLE_STATE,
    at: SETTING_KEYS.CAPTAIN_ROLE_AT,
    checkAt: SETTING_KEYS.CAPTAIN_ROLE_CHECK_AT,
  },
  config: getCaptainRoleConfig,
  roleId: getCaptainRoleId,
  targets: loadCaptainRoleTargets,
  write: setCaptainRole,
  presumeOthersOnNewLedger: true,
};

/** One automatic pass (league-role-service.ts syncLeagueRole). */
export function syncCaptainRole(
  options: LeagueRoleSyncOptions = {},
): Promise<LeagueRoleSyncOutcome> {
  return syncLeagueRole(CAPTAIN_ROLE, options);
}

/** A pass after the response; never throws. */
export function refreshCaptainRole(
  options: { retryNow?: string[] } = {},
): Promise<void> {
  return refreshLeagueRole(CAPTAIN_ROLE, options);
}

/** The worker's look, once per pass. */
export function syncCaptainRoleFromWorker(
  changed: boolean,
  options: { nowMs?: number; deadlineAtMs?: number } = {},
): Promise<LeagueRoleSyncOutcome | "idle"> {
  return syncLeagueRoleFromWorker(CAPTAIN_ROLE, changed, options);
}

/** The admin's "Sync Captain role now": every member it checks, read live. */
export function reconcileCaptainRole(
  options: { deadlineMs?: number; cfg?: RoleConfig } = {},
): Promise<LeagueRoleReconcile> {
  return reconcileLeagueRole(CAPTAIN_ROLE, options);
}

/** What /admin's Discord card shows about the role, from the database only. */
export type CaptainRoleStatus = {
  roleId: string | null;
  /** Nothing saved: the id is the league's default (CAPTAIN_ROLE_DEFAULT_IDS). */
  isDefault: boolean;
  /** Bot token and guild are set. */
  botReady: boolean;
  forbidden: boolean;
  /** Captains the rule gives the role to, linked or not. */
  holders: number;
  unlinkedNames: string[];
  /** How many the site last made sure hold it (the ledger). */
  given: number;
  /** How many weren't in the server when last tried. */
  away: number;
};

export async function getCaptainRoleStatus(): Promise<CaptainRoleStatus> {
  const [status, saved] = await Promise.all([
    getLeagueRoleStatus(CAPTAIN_ROLE),
    prisma.setting.findUnique({
      where: { key: SETTING_KEYS.CAPTAIN_ROLE_ID },
      select: { value: true },
    }),
  ]);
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
    isDefault: !!status.roleId && !saved,
    botReady: status.botReady,
    forbidden: status.forbidden,
    holders: targets.holders.length + targets.unlinkedUserIds.length,
    unlinkedNames: unlinked.map((u) => u.name),
    given: status.given,
    away: status.away,
  };
}
