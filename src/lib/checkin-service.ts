import { Prisma } from "@prisma/client";
import type { ActionResult } from "./action-result";
import {
  CHECKIN_REFUSAL_MESSAGE,
  checkinClosedReason,
  legacyOutPingThrottleKey,
  outBackPingThrottleKey,
  outPingThrottleKey,
  type AvailabilityStatus,
} from "./availability";
import {
  currentCheckinStatus,
  recordCheckin,
  releaseOwnStandinBooking,
  resolveCheckinSeat,
} from "./availability-service";
import { rsvpNoticeKey } from "./captain-notices";
import { MATCH_STATUS, RSVP_OUT_PING_THROTTLE_SECONDS } from "./constants";
import {
  playerBackInMessage,
  playerOutMessage,
  sendDiscordMessage,
  standinDroppedOutMessage,
} from "./discord";
import { mentionUsers } from "./discord-mentions";
import { isPlayoffPhase } from "./league-lifecycle";
import { roundLabelsForPost } from "./playoff-rounds";
import { prisma } from "./prisma";
import { isSerializationConflict } from "./prisma-errors";
import { singleActiveSeason } from "./season";
import { claimThrottle, claimThrottleAnswer, releaseUnsentThrottle } from "./settings";
import { standinReleasedToast } from "./standin-offer";
import { actionErrorMessage, UserFacingError } from "./user-facing-error";

/**
 * Save one player's answer for one kickoff and tell their captain when it
 * matters. The check-in buttons (`setAvailability`) and the buttons on an
 * Android phone alert (`POST /api/checkin`) both end here; each expires the
 * automation gate and the pages itself, as its kind of request must.
 */
export async function answerCheckin(
  user: { id: string; name: string },
  { matchId, status, expectedScheduleRevision }: {
    matchId: string;
    status: AvailabilityStatus;
    /** The kickoff they were looking at. */
    expectedScheduleRevision: number;
  },
): Promise<ActionResult> {
  // Match phase/status, current roster authority, standin cover and the prior
  // answer all belong to one write-time decision. Keeping these reads outside
  // the transaction let an RSVP land after the season archived, the match
  // finished, or this player's seat was replaced. SERIALIZABLE makes those state
  // changes contend with this write instead of accepting a stale snapshot.
  let committed;
  try {
    committed = await prisma.$transaction(
      async (tx) => {
        const [activeSeason, match] = await Promise.all([
          tx.season
            .findMany({
              where: { isActive: true },
              orderBy: { createdAt: "desc" },
              take: 2,
              select: {
                id: true,
                status: true,
                draft: { select: { status: true } },
              },
            })
            .then(singleActiveSeason),
          tx.match.findUnique({
            where: { id: matchId },
            select: {
              id: true,
              seasonId: true,
              week: true,
              phase: true,
              bracketSlot: true,
              status: true,
              scheduledAt: true,
              scheduleRevision: true,
              homeTeamId: true,
              awayTeamId: true,
              homeTeam: { select: { name: true, captainId: true, withdrawn: true } },
              awayTeam: { select: { name: true, captainId: true, withdrawn: true } },
            },
          }),
        ]);
        if (!match) throw new UserFacingError("Unknown match");
        if (match.scheduleRevision !== expectedScheduleRevision) throw new UserFacingError("The kickoff changed — reload before answering for the new time.");
        // An archived season's unplayed match still lists its rosters, and an
        // OUT here would ping a captain about a fixture nobody is playing.
        if (!activeSeason || match.seasonId !== activeSeason.id) {
          throw new UserFacingError(
            "That match belongs to an archived season",
          );
        }

        // The fixture half of the gate, then the player half — both shared
        // with markAwayRange so the range can never mark a fixture this
        // action would refuse.
        const closed = checkinClosedReason(
          activeSeason.status,
          activeSeason.draft?.status,
          match,
          Date.now(),
        );
        if (closed) throw new UserFacingError(CHECKIN_REFUSAL_MESSAGE[closed]);
        const [seat, priorStatus] = await Promise.all([
          resolveCheckinSeat(tx, match, user.id),
          currentCheckinStatus(tx, match, user.id),
        ]);
        if ("refusal" in seat) {
          throw new UserFacingError(CHECKIN_REFUSAL_MESSAGE[seat.refusal]);
        }

        // A booked standin who can't make it before the night gives the seat
        // back, so it is open again everywhere cover is found. Once the
        // series is under way the booking stays and the OUT is recorded.
        const released =
          status === "OUT" && seat.standin
            ? await releaseOwnStandinBooking(tx, match, user.id, seat.teamId)
            : null;
        if (!released && priorStatus !== status) {
          await recordCheckin(tx, match, user.id, status);
        }

        // Which side loses a player — the roster seat, or the team a standin
        // was covering for. This is who has to go find replacement cover.
        return {
          match,
          priorStatus,
          affectedCaptainId: seat.captainId,
          teamId: seat.teamId,
          released,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  } catch (error) {
    if (isSerializationConflict(error)) {
      return {
        error: "That match just changed — reload and try your RSVP again",
      };
    }
    return {
      error: actionErrorMessage(
        error,
        "Could not save that RSVP — reload and try again",
        "availability.set",
      ),
    };
  }

  const { match, priorStatus, affectedCaptainId, teamId, released } = committed;

  // An OUT demands a human response (standin hunt) — announce it the moment
  // it's declared instead of letting it hide until match night. Best-effort:
  // sendDiscordMessage never throws, so the RSVP itself can't fail here.
  //
  // The throttle backs up the was-it-already-OUT check: that one misses
  // OUT→IN→OUT, which is a duplicate line in the channel but a SECOND phone
  // buzz now that the message actually mentions the captain.
  //
  // An IN after an ANNOUNCED OUT closes the loop: the same captain hears the
  // player can make it after all, so they stop hunting for cover. It answers
  // the OUT ping's own throttle row (claimThrottleAnswer), so an OUT nobody
  // announced gets no answer. Answering deletes that row on purpose: a
  // captain just told "no need for cover" must hear a fresh OUT. So a player
  // flipping back and forth buzzes the captain at most three times per window
  // (OUT, "after all", OUT again), where the plain OUT throttle allowed one;
  // the answer's own throttle stops the fourth (availability.itest.ts pins it).
  try {
    const fixture = {
      playerName: user.name,
      homeName: match.homeTeam.name,
      awayName: match.awayTeam.name,
      week: match.week,
      isPlayoff: isPlayoffPhase(match.phase),
      isTiebreaker: match.phase === "TIEBREAKER",
      // Read after the commit, never inside the SERIALIZABLE check-in.
      roundLabel: isPlayoffPhase(match.phase)
        ? (await roundLabelsForPost([match])).get(match.id)
        : null,
      whenMs: match.scheduledAt?.getTime() ?? null,
      // The game on the Standins page: the mentioned captain lands on their
      // team's cover for it, and a standin on the game's accept card.
      matchId: match.id,
      teamId,
    };
    const goingOut = status === "OUT" && (priorStatus !== "OUT" || !!released);
    const comingBack = status === "IN" && priorStatus === "OUT";
    // Both messages are for the captain who has to find (or stop finding)
    // cover, so they go to that captain rather than to a channel and hope.
    // Nobody else is mentioned: a withdrawal is not the rest of the league's
    // problem. Never ping the captain about their OWN answer — they just
    // clicked the button and are looking at the toast. Resolved BEFORE any
    // throttle claim: a lookup that threw after the claim spent the window
    // on a ping that never went out.
    const mentions =
      goingOut || comingBack
        ? await mentionUsers([
            affectedCaptainId === user.id ? null : affectedCaptainId,
          ])
        : undefined;
    const revision = match.scheduleRevision;
    const nowMs = Date.now();
    let content: string | null = null;
    if (
      released &&
      (await claimThrottle(
        outPingThrottleKey(matchId, revision, user.id),
        RSVP_OUT_PING_THROTTLE_SECONDS,
        nowMs,
      ))
    ) {
      // A standin gave their seat back: the captain hears the seat is open
      // again, and the standins in the channel get the game's link.
      content = standinDroppedOutMessage({
        ...fixture,
        standinName: user.name,
        teamName:
          teamId === match.homeTeamId ? match.homeTeam.name : match.awayTeam.name,
        replacedName: released.replacedName,
      });
    } else if (
      !released &&
      goingOut &&
      (await claimThrottle(
        outPingThrottleKey(matchId, revision, user.id),
        RSVP_OUT_PING_THROTTLE_SECONDS,
        nowMs,
      ))
    ) {
      content = playerOutMessage(fixture);
    } else if (
      comingBack &&
      ((await claimThrottleAnswer(
        outPingThrottleKey(matchId, revision, user.id),
        outBackPingThrottleKey(matchId, revision, user.id),
        RSVP_OUT_PING_THROTTLE_SECONDS,
        nowMs,
      )) ||
        // An OUT announced before the key carried the revision.
        (await claimThrottleAnswer(
          legacyOutPingThrottleKey(matchId, user.id),
          outBackPingThrottleKey(matchId, revision, user.id),
          RSVP_OUT_PING_THROTTLE_SECONDS,
          nowMs,
        )))
    ) {
      content = playerBackInMessage(fixture);
    }
    if (content) {
      const queued = await sendDiscordMessage(content, mentions, {
        dedupeKey: rsvpNoticeKey({ matchId, teamId, revision, userId: user.id, status, nowMs, released }),
      });
      // An OUT that never reached the queue shouldn't prompt an "after all"
      // ping when the player changes their mind.
      if (!queued && goingOut) {
        await releaseUnsentThrottle(outPingThrottleKey(matchId, revision, user.id), nowMs);
      }
    }
  } catch {
    // The RSVP is already committed. A throttle-store or mention lookup
    // outage must not turn that successful write into a misleading 500 that
    // invites the player to submit it again.
  }

  if (released) {
    return { message: standinReleasedToast(affectedTeamName(match, teamId)) };
  }
  return {
    message:
      status === "IN"
        ? match.status === MATCH_STATUS.LIVE ? "You're ready for the next game ✓" : "You're confirmed for the match ✓"
        : "Marked as unavailable — your captain and the admin can line up a standin",
  };
}

/** The side's name, for a toast about the team a check-in answered for. */
function affectedTeamName(
  match: {
    homeTeamId: string;
    homeTeam: { name: string };
    awayTeam: { name: string };
  },
  teamId: string,
): string {
  return teamId === match.homeTeamId ? match.homeTeam.name : match.awayTeam.name;
}
