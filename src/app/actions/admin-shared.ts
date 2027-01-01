// Helpers shared by the admin action modules (admin-season.ts,
// admin-captains-draft.ts, admin-roster.ts, admin-schedule-results.ts and
// admin-discord.ts).
//
// Deliberately NOT a "use server" module: every export of one becomes a
// Server Action anyone can call, and none of these is an action. The
// error classes are shared so an `instanceof` check matches the class the
// transaction threw, whichever module threw it. They are thrown from inside a
// `$transaction` callback when a precondition checked OUTSIDE it has since
// stopped holding: they must be throws, never returns, because a resolved
// callback COMMITS.

import { revalidatePath, updateTag } from "next/cache";
import { requireAdmin, requireStaff, type SessionUser } from "@/lib/auth";
import type { StaffCapability } from "@/lib/staff-permissions";
import { AUTOMATION_GATE_TAG } from "@/lib/automation-gate-constants";
import { refreshLeagueStatus } from "@/lib/league-status-service";
import { refreshLeagueRoles } from "@/lib/discord-league-roles";

/**
 * The signed-in admin, or the refusal every admin action returns as it is.
 * Each action opens with:
 *
 *   const admin = await adminOrError();
 *   if ("error" in admin) return admin;
 *
 * A signed-out visitor and a signed-in player without the admin role get the
 * same answer. test/integration/admin-auth.itest.ts calls every exported admin
 * action both ways.
 */
export async function adminOrError(): Promise<SessionUser | { error: string }> {
  try {
    return await requireAdmin();
  } catch {
    return { error: "Not authorized" };
  }
}

/**
 * adminOrError for the few actions moderators share (staff-permissions.ts).
 * The action must then ask staffRefusal about the people and teams it is done
 * to: the capability alone says nothing about those. admin-auth.itest.ts pins
 * the exact list of actions that open this way.
 */
export async function staffOrError(
  capability: StaffCapability,
): Promise<SessionUser | { error: string }> {
  try {
    return await requireStaff(capability);
  } catch {
    return { error: "Not authorized" };
  }
}

export class ActiveSeasonChangedError extends Error {}

export class ResultsLandedError extends Error {}

export class DraftAlreadyStartedError extends Error {}

export class DraftSetupLockedError extends Error {}

export class CaptainStateChangedError extends Error {}

export class ResultWriteError extends Error {}

export function refresh() {
  updateTag(AUTOMATION_GATE_TAG);
  revalidatePath("/", "layout");
  // Every admin write may move the #schedule status card. It repaints after
  // the response and only when what it says changed (league-status-service).
  void refreshLeagueStatus();
  // And who holds the Discord Standin and Captain roles (a signing, a
  // release, a removed signup, a captain change, a phase change): after the
  // response, writing only the difference (discord-league-roles.ts).
  void refreshLeagueRoles();
}

// Game imports/edits also invalidate the cached all-games stat scans
// (src/lib/cached-queries.ts, tagged "games") so leaders / meta / records /
// hall-of-fame / player profiles reflect the change immediately instead of
// after the 60s TTL. revalidatePath alone does NOT clear unstable_cache tags.
export function refreshGames() {
  // Server Actions need read-your-own-writes semantics: updateTag expires the
  // entry immediately, while revalidateTag(..., "max") would deliberately
  // serve the first reader stale data and refresh in the background.
  updateTag("games");
  updateTag(AUTOMATION_GATE_TAG);
  revalidatePath("/", "layout");
  void refreshLeagueStatus();
  // A recorded final can end the season, which takes the Standin and Captain
  // roles off.
  void refreshLeagueRoles();
}
