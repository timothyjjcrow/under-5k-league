"use server";

import { revalidatePath, updateTag } from "next/cache";
import { AUTOMATION_GATE_TAG } from "@/lib/automation-gate-constants";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { str } from "@/lib/form";
import { outPingThrottleKey, parseAvailabilityStatus } from "@/lib/availability";
import {
  awayRangeResult,
  parseAwayRange,
  parseSeenFixtures,
} from "@/lib/away-range";
import { markAwayRange } from "@/lib/availability-service";
import { playerAwayMessage, sendDiscordMessage } from "@/lib/discord";
import { mentionsOf } from "@/lib/discord-mentions";
import { claimThrottle } from "@/lib/settings";
import { RSVP_OUT_PING_THROTTLE_SECONDS } from "@/lib/constants";
import { isPlayoffPhase } from "@/lib/league-lifecycle";
import type { ActionResult } from "@/lib/action-result";
import { answerCheckin } from "@/lib/checkin-service";
import { actionErrorMessage } from "@/lib/user-facing-error";
import { isSerializationConflict } from "@/lib/prisma-errors";
import {
  checkinNudgeToast,
  sendCheckinNudge,
} from "@/lib/checkin-nudge-service";

/**
 * Record the signed-in player's match-night RSVP (IN | OUT) for a scheduled
 * match, or readiness for the remaining games of a live series.
 */
export async function setAvailability(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  let user;
  try {
    user = await requireUser();
  } catch {
    return { error: "Sign in required" };
  }

  const matchId = str(formData, "matchId");
  const status = parseAvailabilityStatus(str(formData, "status"));
  if (!status) return { error: "Invalid RSVP" };
  const revisionValue = formData.get("expectedScheduleRevision");
  const expectedScheduleRevision = typeof revisionValue === "string" && /^(0|[1-9]\d*)$/.test(revisionValue) ? Number(revisionValue) : NaN;
  if (!Number.isSafeInteger(expectedScheduleRevision)) return { error: "Reload the match to check in for its current kickoff." };

  const saved = await answerCheckin(user, { matchId, status, expectedScheduleRevision });
  if (saved?.error) return saved;
  updateTag(AUTOMATION_GATE_TAG);
  revalidatePath("/", "layout");
  return saved;
}

/**
 * "I'm away": mark the signed-in player OUT for every fixture of theirs whose
 * kickoff falls between two dates, in one go, and tell the captain(s) once.
 *
 * The dates arrive as browser-computed epochs (local midnight of each day —
 * the server's zone is UTC in production and must never read a raw date).
 * `seen` is the fixture list the page showed, with each one's
 * scheduleRevision: a fixture is only answered for the kickoff the player saw.
 */
export async function markAwayDates(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  let user;
  try {
    user = await requireUser();
  } catch {
    return { error: "Sign in required" };
  }

  const parsed = parseAwayRange(
    str(formData, "awayFromTs"),
    str(formData, "awayBackTs"),
    Date.now(),
  );
  if ("error" in parsed) return { error: parsed.error };
  const expectedSeasonId = str(formData, "expectedSeasonId");
  if (!expectedSeasonId) return { error: "Reload the page and try again." };

  let outcome;
  try {
    outcome = await markAwayRange({
      userId: user.id,
      expectedSeasonId,
      range: parsed.range,
      seen: parseSeenFixtures(str(formData, "seen")),
      nowMs: Date.now(),
    });
  } catch (error) {
    if (isSerializationConflict(error)) {
      return { error: "Your fixtures just changed. Reload and try again." };
    }
    return {
      error: actionErrorMessage(
        error,
        "Could not save your away dates. Reload and try again.",
        "availability.away",
      ),
    };
  }

  // ONE message for the whole range, after the write has committed. Each
  // fixture still claims the single-OUT throttle key, so a range followed by
  // a one-match OUT (or the reverse) can never ping twice for one match — and
  // a fixture that lost its claim is left out of the message entirely.
  // Best-effort like setAvailability: nothing here can undo the save.
  try {
    // Every captain who now has a seat to fill (a standin's bookings can span
    // teams), never the player themselves, who is a captain only when they
    // are the one reading the toast. Read BEFORE the claims, as in
    // setAvailability, so a failed lookup spends no captain's window.
    const captainIds = [
      ...new Set(
        outcome.marked.map((f) => f.captainId).filter((id) => id !== user.id),
      ),
    ];
    const discordIdOf = new Map(
      captainIds.length
        ? (
            await prisma.user.findMany({
              where: { id: { in: captainIds } },
              select: { id: true, discordId: true },
            })
          ).map((u) => [u.id, u.discordId])
        : [],
    );
    const announce = [];
    for (const fixture of outcome.marked) {
      if (
        await claimThrottle(
          outPingThrottleKey(fixture.matchId, fixture.scheduleRevision, user.id),
          RSVP_OUT_PING_THROTTLE_SECONDS,
          Date.now(),
        )
      ) {
        announce.push(fixture);
      }
    }
    if (announce.length) {
      await sendDiscordMessage(
        playerAwayMessage(
          user.name,
          announce.map((f) => ({
            homeName: f.homeName,
            awayName: f.awayName,
            week: f.week,
            isPlayoff: isPlayoffPhase(f.phase),
            isTiebreaker: f.phase === "TIEBREAKER",
            roundLabel: f.roundLabel,
            whenMs: f.whenMs,
            matchId: f.matchId,
            // The game's share link: the seat is on the Standins page now.
            teamId: f.teamId,
            released: f.released
              ? { teamName: f.teamName, replacedName: f.released.replacedName }
              : null,
          })),
        ),
        mentionsOf(announce.map((f) => discordIdOf.get(f.captainId))),
      );
    }
  } catch {
    // The OUTs are committed; a throttle or mention lookup outage must not
    // turn a saved range into an error that invites a second save.
  }

  if (outcome.marked.length) {
    updateTag(AUTOMATION_GATE_TAG);
    revalidatePath("/", "layout");
  }
  return awayRangeResult(outcome);
}

/**
 * A captain's optional "Remind the N who haven't answered": one Discord post
 * that @-mentions only their own team's players with no answer for this
 * match. The rules and the throttle live in checkin-nudge-service.ts.
 */
export async function remindUnansweredCheckins(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  let user;
  try {
    user = await requireUser();
  } catch {
    return { error: "Sign in required" };
  }
  let res;
  try {
    res = await sendCheckinNudge({
      matchId: str(formData, "matchId"),
      expectedAudience: str(formData, "expectedAudience"),
      captainId: user.id,
      nowMs: Date.now(),
    });
  } catch (error) {
    return {
      error: actionErrorMessage(
        error,
        "Could not send that reminder. Reload and try again.",
        "availability.nudge",
      ),
    };
  }
  if (!res.ok) return { error: res.error };
  // The match page swaps the button for "Reminder sent".
  revalidatePath("/", "layout");
  return { message: checkinNudgeToast(res.reminded, res.pinged) };
}
