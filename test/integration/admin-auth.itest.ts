import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
  updateTag: vi.fn(),
}));

// The REAL auth path runs here: @/lib/auth is not mocked, so every call goes
// through getSessionUser → requireAdmin → adminOrError exactly as a request
// does. The only seam is the cookie store, which only exists inside a real
// request scope (the session.itest.ts jar).
const jar = vi.hoisted(() => new Map<string, string>());
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      jar.has(name) ? { name, value: jar.get(name)! } : undefined,
    set: (name: string, value: string, options: { maxAge?: number }) => {
      if (options.maxAge === 0) jar.delete(name);
      else jar.set(name, value);
    },
    delete: (name: string) => {
      jar.delete(name);
    },
  }),
}));

import * as season from "@/app/actions/admin-season";
import * as captainsDraft from "@/app/actions/admin-captains-draft";
import * as roster from "@/app/actions/admin-roster";
import * as groupConversion from "@/app/actions/admin-group-conversion";
import * as scheduleResults from "@/app/actions/admin-schedule-results";
import * as discord from "@/app/actions/admin-discord";
import * as matchNightPoll from "@/app/actions/admin-match-night-poll";
import * as inhouseNight from "@/app/actions/admin-inhouse-night";
import * as medalApprovals from "@/app/actions/admin-medal-approvals";
import * as moderators from "@/app/actions/admin-moderators";
import * as leagueBans from "@/app/actions/league-bans";
// Admin-only modules that predate the admin-*.ts split. They open with
// `try { await requireAdmin() } catch { return { error: "Not authorized" } }`
// rather than adminOrError, which is the same session check and the same
// refusal.
import * as automation from "@/app/actions/automation";
import * as gameParticipants from "@/app/actions/game-participants";
import * as importProgress from "@/app/actions/import-progress";
import * as inhouseAdmin from "@/app/actions/inhouse-admin";
import * as news from "@/app/actions/news";
import * as rosterHistory from "@/app/actions/roster-history";
import * as tiebreakers from "@/app/actions/tiebreakers";
import { createSession } from "@/lib/auth";
import { getSessionEpoch } from "@/lib/session-epoch";
import { prisma } from "@/lib/prisma";
import type { ActionResult } from "@/lib/action-result";
import { sourceFiles, stripLineComments } from "../support/source-files";
import { makeUser } from "./factories";

type AdminAction = (prev: ActionResult, formData: FormData) => Promise<ActionResult>;

const MODULES = {
  "src/app/actions/admin-season.ts": season,
  "src/app/actions/admin-captains-draft.ts": captainsDraft,
  "src/app/actions/admin-roster.ts": roster,
  "src/app/actions/admin-schedule-results.ts": scheduleResults,
  "src/app/actions/admin-group-conversion.ts": groupConversion,
  "src/app/actions/admin-discord.ts": discord,
  "src/app/actions/admin-match-night-poll.ts": matchNightPoll,
  "src/app/actions/admin-inhouse-night.ts": inhouseNight,
  "src/app/actions/admin-medal-approvals.ts": medalApprovals,
  "src/app/actions/admin-moderators.ts": moderators,
  "src/app/actions/league-bans.ts": leagueBans,
  "src/app/actions/automation.ts": automation,
  "src/app/actions/game-participants.ts": gameParticipants,
  "src/app/actions/import-progress.ts": importProgress,
  "src/app/actions/inhouse-admin.ts": inhouseAdmin,
  "src/app/actions/news.ts": news,
  "src/app/actions/roster-history.ts": rosterHistory,
  "src/app/actions/tiebreakers.ts": tiebreakers,
} as const;

/**
 * Every "use server" module that is admin-only or staff-only: it names
 * requireAdmin, adminOrError or their staff twins (the only ways an action
 * refuses a non-admin wholesale), or
 * it is an admin-*.ts file. Mixed modules that let captains in and check
 * `role === "ADMIN"` inline for one branch (scrims, teams, standins,
 * reschedule) name neither and are not listed.
 */
/** A module-level "use server" directive, after any leading comments. */
const USE_SERVER_MODULE =
  /^(?:\s*(?:\/\/[^\n]*(?:\n|$)|\/\*(?:[^*]|\*(?!\/))*\*\/))*\s*["']use server["']/;

function adminServerModules(): string[] {
  return sourceFiles("src/**/*.{ts,tsx}", 100)
    .filter(({ text }) => USE_SERVER_MODULE.test(text))
    .filter(
      ({ path, text }) =>
        /(^|\/)admin[^/]*\.ts$/.test(path) ||
        /\b(?:requireAdmin|adminOrError|requireStaff|staffOrError)\s*\(/.test(stripLineComments(text)),
    )
    .map(({ path }) => path)
    .sort();
}

/** Every exported action of every admin module, by name. */
const ACTIONS: Array<[string, AdminAction]> = Object.values(MODULES).flatMap(
  (mod) =>
    Object.entries(mod)
      .filter(([, value]) => typeof value === "function")
      .map(([name, fn]) => [name, fn as AdminAction] as [string, AdminAction]),
);

/**
 * The 61 actions src/app/actions/admin.ts exported before it was split by
 * job (2026-09-28). The split kept every name; each must still be exported by
 * exactly one of the admin modules.
 */
const ADMIN_TS_EXPORTS = [
  "abortDraftAction", "addCaptain", "archiveCompletedSeasonAction",
  "archiveIncompleteSeasonAction", "assignStandin", "autoDetectAction",
  "changeCaptain", "clearDiscordWebhook", "clearInhouseAlertWebhook",
  "clearInhouseWebhook", "createSeason", "deleteInhouseBoard", "deleteSeason",
  "discardWaitingDiscordPosts", "generateSchedule", "importGameAction",
  "pauseDraftAction", "postInhouseBoard", "promoteStandinToPlayer",
  "randomizeDraftOrder", "reactivateSeasonAction", "recordResult",
  "refreshPlayerData", "reinstateSignup", "reinstateTeam", "releasePlayer",
  "removeCaptain", "removeGame", "removeStandin", "renameSeason", "renameTeam",
  "reopenMatch", "resumeDraftAction", "returnToRegularSeasonAction",
  "revokeAllSessions", "setDiscordWebhook", "setDraftNight",
  "setDraftSettings", "setInhouseAlertWebhook", "setInhousePingRole",
  "setInhouseWebhook", "setLeagueId", "setMatchSchedule", "setMatchTime",
  "setMaxMmr", "setPlayerRank", "setRegistrationMmr", "setSeasonPhase",
  "setSeriesLengths", "setWeekNight", "signFreeAgent", "startDraft",
  "startPlayoffs", "syncLeagueAction", "testDiscordWebhook",
  "testInhouseWebhook", "transferCaptaincy", "undoLastSaleAction",
  "voidCurrentLotAction", "withdrawSignup", "withdrawTeam",
];

const NOT_AUTHORIZED = { error: "Not authorized" };

/**
 * The actions a moderator may use (staff-permissions.ts), spelled out: an
 * action opened to moderators by a slip of staffOrError fails here until
 * someone adds it on purpose. Who each may be done to is moderators.itest.ts.
 */
const MODERATOR_ACTIONS = [
  "approveMedalApproval", "approveStandinRequestAsAdmin", "banFromInhouse",
  "banFromLeague", "changeCaptain", "declineMedalApproval",
  "declineStandinRequestAsAdmin", "liftBanFromInhouse", "liftBanFromLeague",
  "promoteStandinToPlayer", "reinstateSignup", "releasePlayer",
  "removeMedalApprovalAction", "renameTeam", "setInhouseRating",
  "setPlayerRank", "setRegistrationMmr", "signFreeAgent", "transferCaptaincy",
  "withdrawSignup", "withdrawStandinRequestAsAdmin",
];

async function signInAs(role: "USER" | "ADMIN") {
  const user = await makeUser(role === "ADMIN" ? "League Admin" : "Player", role);
  await createSession(user.id);
  return user;
}

beforeEach(async () => {
  jar.clear();
  // Role comes from the stored row (no allowlist) in these tests.
  vi.stubEnv("ADMIN_STEAM_IDS", "");
  // Nothing past the auth gate may reach Discord, OpenDota or Steam. A
  // request here would mean an action ran for someone it should refuse.
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => {
      throw new Error("network is disabled in admin-auth.itest.ts");
    }),
  );
  // session-epoch caches in-process for 30s; a read stamped in the future
  // parks the cache on this database's epoch (0 after the reset).
  await getSessionEpoch(Date.now() + 120_000);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("every admin action refuses anyone who is not an admin", () => {
  it("covers every admin action module", () => {
    // A new "use server" module that calls requireAdmin or adminOrError (or
    // any admin-*.ts one) must be added to MODULES, or its actions would never
    // be called below. This used to glob only admin*.ts, and seven admin-only
    // modules outside that name sat here with no refusal coverage at all.
    const serverModules = adminServerModules();
    expect(serverModules.length).toBeGreaterThanOrEqual(12);
    expect(serverModules).toEqual(Object.keys(MODULES).sort());
    // A module listed here that exports nothing would add no calls and pass.
    for (const [path, mod] of Object.entries(MODULES)) {
      const actions = Object.values(mod).filter((v) => typeof v === "function");
      expect(actions.length, path).toBeGreaterThan(0);
    }
  });

  it("kept every action admin.ts exported, each in exactly one module", () => {
    const names = ACTIONS.map(([name]) => name);
    expect(new Set(names).size).toBe(names.length);
    for (const name of ADMIN_TS_EXPORTS) expect(names).toContain(name);
  });

  it("refuses a signed-out visitor", async () => {
    expect(ACTIONS.length).toBeGreaterThanOrEqual(ADMIN_TS_EXPORTS.length);
    for (const [name, action] of ACTIONS) {
      expect(await action(null, new FormData()), name).toEqual(NOT_AUTHORIZED);
    }
    expect(await prisma.adminAction.count()).toBe(0);
  });

  it("refuses a signed-in player without the admin role", async () => {
    await signInAs("USER");
    for (const [name, action] of ACTIONS) {
      expect(await action(null, new FormData()), name).toEqual(NOT_AUTHORIZED);
    }
    expect(await prisma.adminAction.count()).toBe(0);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("lets a moderator past the gate of their own few actions and no other", async () => {
    const user = await signInAs("USER");
    await prisma.user.update({ where: { id: user.id }, data: { moderatorAt: new Date() } });
    const open: string[] = [];
    for (const [name, action] of ACTIONS) {
      const result = await action(null, new FormData());
      if (result?.error !== NOT_AUTHORIZED.error) open.push(name);
    }
    expect(open.sort()).toEqual([...MODERATOR_ACTIONS].sort());
    expect(await prisma.adminAction.count()).toBe(0);
    expect(fetch).not.toHaveBeenCalled();
    // Removing them takes effect on their very next call, same cookie.
    await prisma.user.update({ where: { id: user.id }, data: { moderatorAt: null } });
    for (const name of MODERATOR_ACTIONS) {
      const action = ACTIONS.find(([n]) => n === name)![1];
      expect(await action(null, new FormData()), name).toEqual(NOT_AUTHORIZED);
    }
  });

  it("lets an admin past the same gate (so the refusals above are real)", async () => {
    // Positive control: the same jar and session path, with the admin role,
    // must reach the action's own checks. Renaming with a blank form stops at
    // the stale-form check and writes nothing.
    await signInAs("ADMIN");
    const result = await season.renameSeason(null, new FormData());
    expect(result).not.toEqual(NOT_AUTHORIZED);
    expect(result?.error).toMatch(/reload/i);
    // The same for a module gated by requireAdmin directly: a blank form
    // stops at the missing-game check.
    const voided = await inhouseAdmin.voidInhouseResult(null, new FormData());
    expect(voided).toEqual({ error: "Missing game" });
    expect(fetch).not.toHaveBeenCalled();
  });
});
