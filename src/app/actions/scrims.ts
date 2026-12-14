"use server";

import { revalidatePath, updateTag } from "next/cache";
import { AUTOMATION_GATE_TAG } from "@/lib/automation-gate-constants";
import { requireUser } from "@/lib/auth";
import { CAPTAINS_HREF } from "@/lib/captains";
import { clampInt, localDate, str } from "@/lib/form";
import { parseAccountId } from "@/lib/dota";
import type { ActionResult } from "@/lib/action-result";
import { actionErrorMessage } from "@/lib/user-facing-error";
import { sendDiscordMessage } from "@/lib/discord";
import { mentionUsers } from "@/lib/discord-mentions";
import {
  SCRIM_POST_PING_THROTTLE_SECONDS,
  scrimCancelledMessage,
  scrimClaimedMessage,
  scrimPostPingKey,
  scrimPostedMessage,
} from "@/lib/scrim-discord";
import { claimThrottle, releaseUnsentThrottle } from "@/lib/settings";
import { scrimBookedToast } from "@/lib/scrim-view";
import {
  addScrimGuest as addGuestInService,
  addTeamCoach as addCoachInService,
  cancelScrim as cancelInService,
  createScrim as createInService,
  endScrimSeries as endSeriesInService,
  joinScrim as joinInService,
  removeScrimGuest as removeGuestInService,
  removeTeamCoach as removeCoachInService,
} from "@/lib/scrim-service";
import {
  autoDetectScrimGames as detectInService,
  importScrimGame as importInService,
  removeScrimGame as removeGameInService,
} from "@/lib/scrim-result-service";

function refreshScrims(
  scrimId?: string,
  { feedWork = false }: { feedWork?: boolean } = {},
) {
  revalidatePath("/scrims");
  if (scrimId) revalidatePath(`/scrims/${scrimId}`);
  // The Captains page lists the team's scrims and draws the same controls.
  revalidatePath(CAPTAINS_HREF);
  // A booked scrim is automated work: the worker reads the league feed for
  // it (scrimFeedDueWhere). Booking, cancelling or finishing one moves that
  // work, so the cached automation gate must recompute its next wake.
  if (feedWork) updateTag(AUTOMATION_GATE_TAG);
}

/**
 * Ping exactly the captains who have to act — never a broadcast — after the
 * write has committed. Best-effort: a Discord hiccup must never turn a
 * booking that succeeded into an error toast. `mention: false` still posts
 * the message for them, without ringing anyone's phone.
 */
async function pingCaptains(
  content: string,
  userIds: string[],
  { mention = true, notice }: {
    mention?: boolean;
    notice?: { dedupeKey: string; expiresAt: Date };
  } = {},
) {
  if (userIds.length === 0) return;
  try {
    return await sendDiscordMessage(
      content,
      mention ? await mentionUsers(userIds) : undefined,
      notice,
    );
  } catch {
    // Never log the raw error: a database failure can carry a connection URL.
    console.error("[scrims] SCRIM_PING_FAILED");
  }
}

async function currentUser(): Promise<
  | { ok: true; user: Awaited<ReturnType<typeof requireUser>> }
  | { ok: false; result: ActionResult }
> {
  try {
    return { ok: true, user: await requireUser() };
  } catch {
    return { ok: false, result: { error: "Sign in required" } };
  }
}

export async function createScrim(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const auth = await currentUser();
  if (!auth.ok) return auth.result;
  const scheduledAt = localDate(formData, "scheduledAt", "scheduledAtTs");
  if (!scheduledAt) return { error: "Pick a valid date and time" };
  const bestOf = clampInt(formData, "bestOf", 1, 1, 5);
  try {
    const posted = await createInService(auth.user.id, scheduledAt, bestOf);
    refreshScrims();
    // A listing is public on the site either way. A quiet slot never
    // spends the team's mention window or sends an availability post.
    const announcement = formData.get("announcement");
    if (announcement === "site") {
      return { ok: true, message: "Scrim listed on the site. No Discord announcement." };
    }
    if (announcement === "disconnected") {
      return { ok: true, message: "Scrim availability posted — another captain can claim it." };
    }
    // If the throttle store is unavailable, keep the post quiet.
    const key = scrimPostPingKey(posted.hostTeam.id);
    const nowMs = Date.now();
    let mention = false;
    try {
      mention = announcement !== "channel" && posted.notifyUserIds.length > 0 &&
        await claimThrottle(key, SCRIM_POST_PING_THROTTLE_SECONDS, nowMs);
    } catch {
      mention = false;
    }
    // A second tab can still show the first slot's ping option. Keep its
    // listing but apply the current site-only default on the server too.
    if (announcement === "ping" && !mention && posted.notifyUserIds.length) {
      return { ok: true, message: "Scrim listed on the site. Captain pings are paused, so no announcement was sent." };
    }
    const queued = await pingCaptains(
      scrimPostedMessage({
        scrimId: posted.id,
        hostTeamName: posted.hostTeam.name,
        whenMs: posted.scheduledAt.getTime(),
        bestOf: posted.bestOf,
      }),
      posted.notifyUserIds,
      { mention, notice: { dedupeKey: `scrim-posted:${posted.id}`, expiresAt: posted.scheduledAt } },
    );
    if (mention && !queued) {
      await releaseUnsentThrottle(key, nowMs).catch(() => {
        console.error("[scrims] SCRIM_THROTTLE_RELEASE_FAILED");
      });
    }
    if (announcement === "ping" || announcement === "channel") {
      const delivery = queued
        ? mention ? "Discord announcement queued for available captains." : "Discord announcement queued without pings."
        : !posted.notifyUserIds.length ? "No other captains are available to notify." : "Discord announcement unavailable.";
      return { ok: true, message: `Scrim listed on the site. ${delivery}` };
    }
    return {
      ok: true,
      message: "Scrim availability posted — another captain can claim it.",
    };
  } catch (error) {
    return {
      error: actionErrorMessage(
        error,
        "Couldn't post that scrim — try again",
        "scrim.create",
      ),
    };
  }
}

export async function joinScrim(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const auth = await currentUser();
  if (!auth.ok) return auth.result;
  const scrimId = str(formData, "scrimId");
  try {
    const booked = await joinInService(auth.user.id, scrimId);
    refreshScrims(scrimId, { feedWork: true });
    const withdrawnBy = (teamId: string | undefined) =>
      booked.withdrawnOffers.filter((offer) => offer.teamId === teamId);
    const hostWithdrawn = withdrawnBy(booked.hostTeam.id);
    await pingCaptains(
      scrimClaimedMessage({
        scrimId: booked.id,
        hostTeamName: booked.hostTeam.name,
        opponentTeamName: booked.opponentTeam?.name ?? "",
        opponentCaptainName: booked.opponentTeam?.captainName ?? "",
        whenMs: booked.scheduledAt.getTime(),
        bestOf: booked.bestOf,
        withdrawnHostOffersMs: hostWithdrawn.map((offer) =>
          offer.scheduledAt.getTime(),
        ),
        hasLeagueTicket: booked.hasLeagueTicket,
      }),
      booked.notifyUserIds,
      { notice: { dedupeKey: `scrim-claimed:${booked.id}`, expiresAt: booked.scheduledAt } },
    );
    return {
      ok: true,
      message: scrimBookedToast({
        hostTeamName: booked.hostTeam.name,
        hostCaptainName: booked.hostTeam.captainName,
        ownWithdrawn: withdrawnBy(booked.opponentTeam?.id).length,
        hostWithdrawn: hostWithdrawn.length,
      }),
    };
  } catch (error) {
    return {
      error: actionErrorMessage(
        error,
        "Couldn't join that scrim — reload and try again",
        "scrim.join",
      ),
    };
  }
}

export async function cancelScrim(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const auth = await currentUser();
  if (!auth.ok) return auth.result;
  const scrimId = str(formData, "scrimId");
  try {
    const cancelled = await cancelInService(
      auth.user.id,
      auth.user.role === "ADMIN",
      scrimId,
    );
    refreshScrims(scrimId, { feedWork: true });
    await pingCaptains(
      scrimCancelledMessage({
        hostTeamName: cancelled.hostTeamName,
        opponentTeamName: cancelled.opponentTeamName,
        whenMs: cancelled.scheduledAt.getTime(),
        cancellerName: cancelled.byCaptain ? auth.user.name : null,
      }),
      cancelled.notifyUserIds,
    );
    return { ok: true, message: "Scrim cancelled." };
  } catch (error) {
    return {
      error: actionErrorMessage(
        error,
        "Couldn't cancel that scrim — reload and try again",
        "scrim.cancel",
      ),
    };
  }
}

export async function addScrimGuest(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const auth = await currentUser();
  if (!auth.ok) return auth.result;
  const scrimId = str(formData, "scrimId");
  const accountId = parseAccountId(str(formData, "accountRef"));
  if (accountId == null) {
    return { error: "Enter a valid Dota account ID, SteamID64, or profile URL" };
  }
  try {
    await addGuestInService(
      auth.user.id,
      auth.user.role === "ADMIN",
      scrimId,
      str(formData, "displayName"),
      accountId,
    );
    refreshScrims(scrimId);
    return {
      ok: true,
      message: "Guest added to this scrim only — no league signup required.",
    };
  } catch (error) {
    return {
      error: actionErrorMessage(
        error,
        "Couldn't add that guest — try again",
        "scrim.guest-add",
      ),
    };
  }
}

export async function removeScrimGuest(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const auth = await currentUser();
  if (!auth.ok) return auth.result;
  const scrimId = str(formData, "scrimId");
  try {
    await removeGuestInService(
      auth.user.id,
      auth.user.role === "ADMIN",
      str(formData, "participantId"),
    );
    refreshScrims(scrimId);
    return { ok: true, message: "Guest removed from this scrim." };
  } catch (error) {
    return {
      error: actionErrorMessage(
        error,
        "Couldn't remove that guest — reload and try again",
        "scrim.guest-remove",
      ),
    };
  }
}

export async function addTeamCoach(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const auth = await currentUser();
  if (!auth.ok) return auth.result;
  try {
    await addCoachInService(
      auth.user.id,
      auth.user.role === "ADMIN",
      str(formData, "coachRef"),
      str(formData, "teamId") || undefined,
    );
    refreshScrims();
    return { ok: true, message: "Coach added to the team." };
  } catch (error) {
    return {
      error: actionErrorMessage(
        error,
        "Couldn't add that coach — try again",
        "scrim.coach-add",
      ),
    };
  }
}

export async function removeTeamCoach(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const auth = await currentUser();
  if (!auth.ok) return auth.result;
  try {
    await removeCoachInService(
      auth.user.id,
      auth.user.role === "ADMIN",
      str(formData, "staffId"),
    );
    refreshScrims();
    return { ok: true, message: "Coach access removed." };
  } catch (error) {
    return {
      error: actionErrorMessage(
        error,
        "Couldn't remove that coach — reload and try again",
        "scrim.coach-remove",
      ),
    };
  }
}

export async function importScrimGame(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const auth = await currentUser();
  if (!auth.ok) return auth.result;
  const scrimId = str(formData, "scrimId");
  try {
    const result = await importInService(
      { id: auth.user.id, role: auth.user.role },
      scrimId,
      str(formData, "dotaMatchRef"),
    );
    if (!result.ok) return { error: result.error };
    refreshScrims(scrimId, { feedWork: true });
    return { ok: true, message: result.message };
  } catch (error) {
    return {
      error: actionErrorMessage(
        error,
        "Couldn't record that scrim game — try again",
        "scrim.import",
      ),
    };
  }
}

export async function autoDetectScrimGames(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const auth = await currentUser();
  if (!auth.ok) return auth.result;
  const scrimId = str(formData, "scrimId");
  try {
    const result = await detectInService(
      { id: auth.user.id, role: auth.user.role },
      scrimId,
    );
    if (!result.ok) return { error: result.error };
    refreshScrims(scrimId, { feedWork: true });
    return { ok: true, message: result.message };
  } catch (error) {
    return {
      error: actionErrorMessage(
        error,
        "Couldn't scan for that scrim — try again",
        "scrim.auto-detect",
      ),
    };
  }
}

export async function removeScrimGame(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const auth = await currentUser();
  if (!auth.ok) return auth.result;
  if (auth.user.role !== "ADMIN") return { error: "Not authorized" };
  const scrimId = str(formData, "scrimId");
  try {
    const result = await removeGameInService(
      { id: auth.user.id, role: auth.user.role },
      scrimId,
      str(formData, "scrimGameId"),
    );
    if (!result.ok) return { error: result.error };
    refreshScrims(scrimId, { feedWork: true });
    return { ok: true, message: result.message };
  } catch (error) {
    return {
      error: actionErrorMessage(
        error,
        "Couldn't remove that scrim game — try again",
        "scrim.game-remove",
      ),
    };
  }
}

export async function endScrimSeries(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const auth = await currentUser();
  if (!auth.ok) return auth.result;
  const scrimId = str(formData, "scrimId");
  try {
    const ended = await endSeriesInService(
      auth.user.id,
      auth.user.role === "ADMIN",
      scrimId,
    );
    refreshScrims(scrimId, { feedWork: true });
    return { ok: true, message: ended.message };
  } catch (error) {
    return {
      error: actionErrorMessage(
        error,
        "Couldn't end that series — reload and try again",
        "scrim.end-series",
      ),
    };
  }
}
