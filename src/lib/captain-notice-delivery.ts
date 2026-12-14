import { loadSidePlayerIds } from "./availability-service";
import { checkinClosedReason, outBackPingThrottleKey, outPingThrottleKey } from "./availability";
import type { CaptainNotice } from "./captain-notices";
import { currentCheckinPost } from "./checkin-nudge-service";
import { SCRIM_STATUS, SEASON_STATUS, STANDIN_REQUEST_STATUS } from "./constants";
import { mentionsOf, mentionUsers } from "./discord-mentions";
import type { MentionAllowlist } from "./discord-payload";
import { matchLogisticsOpen, standinAssignmentOpen } from "./league-lifecycle";
import { prisma } from "./prisma";
import { getActiveSeason } from "./season";
import { availableScrimCaptains } from "./scrim-schedule-conflict";
import { loadStandinNeed } from "./standin-offer-service";

type Post = { content: string; mentions: MentionAllowlist | undefined };

const matchSelect = {
  id: true, seasonId: true, status: true, scheduleRevision: true,
  homeTeamId: true, awayTeamId: true,
  homeTeam: { select: { captainId: true, withdrawn: true } },
  awayTeam: { select: { captainId: true, withdrawn: true } },
  season: { select: { isActive: true, status: true, draft: { select: { status: true } } } },
} as const;

// Even on a retry, never add a recipient that the original action didn't
// explicitly authorize. This also drops unlinked and replaced Discord IDs.
async function restrictPost(post: Post, ids: string[]): Promise<Post> {
  if (!post.mentions?.users?.length) return { content: post.content, mentions: undefined };
  const current = new Set((await mentionUsers(ids))?.users);
  return {
    content: post.content,
    mentions: mentionsOf(post.mentions.users.filter((id) => current.has(id))),
  };
}

async function currentRsvpPost(
  notice: Extract<CaptainNotice, { kind: "rsvp" }>,
  post: Post,
  nowMs: number,
): Promise<Post | null> {
  const { matchId, userId, revision, status, teamId, releasedSeat } = notice;
  // OUT → IN → OUT can leave three rows in a stalled queue. Checking status
  // alone would send both OUTs. Only the current throttle claim may ring.
  const key = status === "IN"
    ? outBackPingThrottleKey(matchId, revision, userId)
    : outPingThrottleKey(matchId, revision, userId);
  const [claim, match] = await Promise.all([
    prisma.setting.findUnique({ where: { key }, select: { value: true } }),
    prisma.match.findUnique({
      where: { id: matchId },
      select: {
        ...matchSelect,
        scheduledAt: true,
        availability: { where: { userId, scheduleRevision: revision }, select: { status: true } },
        standins: { where: { standinUserId: userId }, select: { id: true } },
        standinRequests: {
          where: { teamId, replacingUserId: userId, status: STANDIN_REQUEST_STATUS.PENDING },
          select: { id: true },
        },
      },
    }),
  ]);
  if (!claim || Date.parse(claim.value) !== notice.nowMs ||
      !match?.season.isActive || match.scheduleRevision !== revision ||
      checkinClosedReason(match.season.status, match.season.draft?.status, match, nowMs)) return null;
  const team = match.homeTeamId === teamId ? match.homeTeam
    : match.awayTeamId === teamId ? match.awayTeam : null;
  if (!team || team.withdrawn) return null;
  if (releasedSeat) {
    // A standin handing back a booking has no RSVP row. Check the actual
    // opening, not just whether this team still needs somebody somewhere.
    if (match.standins.length) return null;
    const season = await getActiveSeason();
    const need = season && await loadStandinNeed(season, matchId, teamId);
    if (!need?.openSeats.some(({ player }) => (player?.userId ?? "-") === releasedSeat)) return null;
  } else {
    if (match.availability[0]?.status !== status ||
        (status === "OUT" && match.standinRequests.length) ||
        !(await loadSidePlayerIds(prisma, match, teamId)).has(userId)) return null;
  }
  return restrictPost(post, [team.captainId]);
}

/** Null is a closed or superseded request. A failed read must retry instead. */
export async function currentCaptainPost(
  notice: CaptainNotice,
  post: Post,
  nowMs: number,
): Promise<Post | null> {
  if (notice.kind === "rsvp") return currentRsvpPost(notice, post, nowMs);
  if (notice.kind === "checkin-nudge") {
    return currentCheckinPost(notice, post.mentions, nowMs);
  }
  if (notice.kind === "scrim-posted" || notice.kind === "scrim-claimed") {
    const slot = await prisma.scrim.findUnique({
      where: { id: notice.scrimId },
      select: {
        seasonId: true, hostTeamId: true, scheduledAt: true, status: true,
        season: { select: { isActive: true, status: true } },
        hostTeam: { select: { captainId: true, withdrawn: true } },
        opponentTeam: { select: { withdrawn: true } },
      },
    });
    if (!slot?.season.isActive || slot.season.status === SEASON_STATUS.COMPLETE ||
        slot.hostTeam.withdrawn) return null;
    if (notice.kind === "scrim-claimed") {
      if (slot.status !== SCRIM_STATUS.SCHEDULED || !slot.opponentTeam || slot.opponentTeam.withdrawn) return null;
      return restrictPost(post, [slot.hostTeam.captainId]);
    }
    if (slot.status !== SCRIM_STATUS.OPEN || slot.opponentTeam) return null;
    const captains = await availableScrimCaptains(
      prisma, slot.seasonId, slot.hostTeamId, slot.scheduledAt,
    );
    return captains.length ? restrictPost(post, captains.map((team) => team.captainId)) : null;
  }
  if (notice.kind === "standin-offer") {
    const season = await getActiveSeason();
    if (!season) return null;
    const need = await loadStandinNeed(season, notice.matchId, notice.teamId);
    if (!need || need.scheduleRevision !== notice.revision ||
        need.captainId !== notice.captainId ||
        !need.offerUserIds.includes(notice.volunteerId)) return null;
    return restrictPost(post, [need.captainId]);
  }
  if (notice.kind === "standin-request") {
    const request = await prisma.standinRequest.findUnique({
      where: { id: notice.requestId },
      select: { status: true, teamId: true, match: { select: matchSelect } },
    });
    if (request?.status !== STANDIN_REQUEST_STATUS.PENDING) return null;
    const { match } = request;
    const other = request.teamId === match.homeTeamId ? match.awayTeam : match.homeTeam;
    if (match.scheduleRevision !== notice.revision ||
        other.captainId !== notice.captainId || other.withdrawn ||
        !match.season.isActive ||
        !standinAssignmentOpen(match.season.status, match.season.draft?.status, match.status)) {
      return null;
    }
    return restrictPost(post, [other.captainId]);
  }
  if (notice.kind === "standin-booked" || notice.kind === "standin-removed") {
    const assignment = notice.kind === "standin-booked"
      ? await prisma.standinAssignment.findUnique({
          where: { id: notice.assignmentId },
          select: { teamId: true, standinUserId: true, match: { select: matchSelect } },
        })
      : {
          ...notice,
          match: await prisma.match.findFirst({
            where: {
              id: notice.matchId,
              standins: { none: { standinUserId: notice.standinUserId } },
            },
            select: matchSelect,
          }),
        };
    const match = assignment?.match;
    if (!assignment || !match?.season.isActive ||
        (notice.kind === "standin-booked" && match.scheduleRevision !== notice.revision) ||
        !standinAssignmentOpen(match.season.status, match.season.draft?.status, match.status)) return null;
    const team = assignment.teamId === match.homeTeamId ? match.homeTeam : match.awayTeam;
    return restrictPost(post, [team.captainId, assignment.standinUserId]);
  }

  // A replacement proposal closes the old one. A second lock makes the
  // first time obsolete. Neither should ring both rosters after an outage.
  const match = notice.kind === "ready-check"
    ? await prisma.rescheduleRequest.findUnique({
        where: { id: notice.requestId },
        select: { status: true, match: { select: matchSelect } },
      }).then((request) => request?.status === "PENDING" ? request.match : null)
    : await prisma.match.findUnique({
        where: { id: notice.matchId }, select: matchSelect,
      });
  if (!match?.season.isActive || match.homeTeam.withdrawn || match.awayTeam.withdrawn ||
      !matchLogisticsOpen(match.season.status, match.season.draft?.status, match.status) ||
      (notice.kind === "match-time" && match.scheduleRevision !== notice.revision)) return null;
  const [home, away] = await Promise.all([
    loadSidePlayerIds(prisma, match, match.homeTeamId),
    loadSidePlayerIds(prisma, match, match.awayTeamId),
  ]);
  return restrictPost(post, [match.homeTeam.captainId, match.awayTeam.captainId, ...home, ...away]);
}
