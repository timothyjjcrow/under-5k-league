import {
  refreshCaptainRole,
  syncCaptainRoleFromWorker,
} from "./captain-role-service";
import {
  refreshStandinRole,
  syncStandinRoleFromWorker,
} from "./standin-role-service";

// Every Discord role the site keeps in step with the league, run together:
// Standin (standin-role-service.ts) and Captain (captain-role-service.ts),
// over the shared engine in league-role-service.ts. Hooks call these, never
// one role, so a new kept role joins every hook by being added here.

/**
 * A pass for each role after the response of the write that just committed
 * (each writes only its difference). `retryNow` skips the absentee wait for
 * these Discord ids (the OAuth callback's new account). Never throws.
 */
export async function refreshLeagueRoles(
  options: { retryNow?: string[] } = {},
): Promise<void> {
  await Promise.all([refreshStandinRole(options), refreshCaptainRole(options)]);
}

/**
 * The worker's look at each role, one after the other under the pass's
 * deadline. A role that throws doesn't skip the next; the first error is
 * rethrown after both ran, so the worker still logs it.
 */
export async function syncLeagueRolesFromWorker(
  changed: boolean,
  options: { nowMs?: number; deadlineAtMs?: number } = {},
): Promise<{ forbidden: boolean }> {
  let forbidden = false;
  let failure: unknown = null;
  for (const look of [syncStandinRoleFromWorker, syncCaptainRoleFromWorker]) {
    try {
      if (await look(changed, options) === "forbidden") forbidden = true;
    } catch (error) {
      failure ??= error;
    }
  }
  if (failure !== null) throw failure;
  return { forbidden };
}
