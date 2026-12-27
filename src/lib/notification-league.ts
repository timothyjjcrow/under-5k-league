import { createHash } from "node:crypto";
import {
  INHOUSE, INHOUSE_ACTIVE_STATUSES, MATCH_PHASE, MEDAL_APPROVAL_STATUS,
  REGISTRATION_STATUS, REGISTRATION_TYPE, SEASON_STATUS,
} from "./constants";
import { queuePresentCutoff } from "./inhouse";
import { activeInhouseBanWhere } from "./inhouse-ban-service";
import { nameList } from "./inhouse-end-reason";
import { inhouseNightPhase } from "./inhouse-night";
import { readInhouseNight } from "./inhouse-night-service";
import { LEAGUE_CONFIG } from "./league-config";
import { announcedMatchNight, pollCanDecideMatchNight, pollDecidesMatchNight } from "./match-night";
import { parseSlots, POLL_ANCHOR, slotKey } from "./match-night-poll";
import { approvedMedalMmr } from "./medal-approval";
import type { Notice, NotificationContext } from "./notification-types";
import { prisma } from "./prisma";
import { parseMatchNight, ROLL_CALL_ANCHOR, rollCallLive, rollCallPhase, sameMatchNight } from "./roll-call";
import { hasActiveLeagueParticipation } from "./visibility";
import { LEAGUE_LOCALE } from "./zoned-time";

const DAY = 86_400_000;
const recent = (now: number) => ({ gte: new Date(now - 7 * DAY), lte: new Date(now) });

// The poll and roll call on Home share the season, but stand-ins can vote
// and aren't on the roll call. Read only this viewer's answers and roles.
async function participation({ userId, season, enabled, now }: NotificationContext): Promise<Notice[]> {
  // Kept for as long as signups are open, unlike the week other news gets:
  // someone who asked to hear about them may not be back for a fortnight.
  const signup = enabled("registration") && season?.status === SEASON_STATUS.SIGNUPS;
  const roll = enabled("rollCall") && !!season?.rollCallOpenedAt && rollCallPhase(season.status);
  // A vote in progress can suspend roll call even for someone who muted polls.
  const poll = enabled("poll") || (roll && pollCanDecideMatchNight(season))
    ? await prisma.matchNightPoll.findFirst({
        where: { closesAt: { gt: new Date(now) } },
        orderBy: [{ closesAt: "desc" }, { id: "desc" }],
        select: {
          id: true, question: true, createdAt: true, closesAt: true, slots: true,
          _count: { select: { ballots: { where: { userId } } } },
        },
      })
    : null;
  const vote = enabled("poll") && poll && !poll._count.ballots && parseSlots(poll.slots).length > 0;
  if (!signup && !roll && !vote) return [];

  // Like votingSeason, use the latest season's electorate in the offseason.
  const roster = await prisma.season.findFirst({
    where: season ? { id: season.id } : { isActive: false },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: {
      registrations: { where: { userId }, select: { status: true, type: true, createdAt: true } },
      teams: { where: { captainId: userId }, select: { withdrawn: true } },
      _count: { select: { teamMembers: { where: { userId } } } },
      rollCallAnswers: roll ? { where: { userId }, select: { matchNight: true } } : false,
      matches: roll ? { select: { scheduledAt: true, status: true } } : false,
    },
  });
  if (!roster) return [];
  const [registration] = roster.registrations;
  const active = registration?.status === REGISTRATION_STATUS.ACTIVE;
  const member = roster._count.teamMembers > 0;
  const participating = hasActiveLeagueParticipation(active, member || roster.teams.length > 0);
  const notices: Notice[] = [];
  if (signup && season && !participating && !registration) {
    notices.push({
      kind: "registration", key: "registration:" + season.id, at: season.createdAt.getTime(),
      title: "Signups are open for " + season.name, href: "/me#profile-signup",
    });
  }
  if (vote && poll && participating) {
    notices.push({
      kind: "poll", key: "poll:" + poll.id, at: poll.createdAt.getTime(),
      title: "Vote on match night", detail: poll.question, time: poll.closesAt.getTime(),
      action: true, href: "/#" + POLL_ANCHOR,
    });
  }
  if (roll && season?.rollCallOpenedAt &&
    ((active && registration.type === REGISTRATION_TYPE.PLAYER) || member || roster.teams.some(t => !t.withdrawn))) {
    const night = announcedMatchNight(season, roster.matches);
    const answer = roster.rollCallAnswers[0];
    if (night && rollCallLive({
      status: season.status, openedAt: season.rollCallOpenedAt, night,
      pollDecidesNight: pollDecidesMatchNight(season, roster.matches, !!poll),
    }) && (!answer || !sameMatchNight(answer.matchNight, night, LEAGUE_CONFIG.timeZone, LEAGUE_LOCALE))) {
      // As with sameMatchNight, rewording a slot preserves its read receipt.
      const parsed = parseMatchNight(night, LEAGUE_CONFIG.timeZone, LEAGUE_LOCALE);
      const slot = parsed ? slotKey(parsed) :
        createHash("sha256").update(night.trim().replace(/\s+/g, " ").toLowerCase()).digest("hex").slice(0, 16);
      const opened = season.rollCallOpenedAt.getTime();
      notices.push({
        kind: "rollCall", key: `rollCall:${season.id}:${opened}:${slot}`,
        at: Math.max(opened, registration?.createdAt.getTime() ?? 0),
        title: answer ? "Match night changed. Confirm again" : "Answer roll call",
        detail: night, action: true, href: "/#" + ROLL_CALL_ANCHOR,
      });
    }
  }
  return notices;
}

async function drafted({ season, userId, now }: NotificationContext): Promise<Notice[]> {
  if (!season || (season.status !== SEASON_STATUS.DRAFT && season.status !== SEASON_STATUS.REGULAR_SEASON)) return [];
  // A roster addition alone can be a free agent or captain. Use the actual
  // winning lot and exclude reversals, aborted runs and departed players.
  const lot = await prisma.draftLot.findFirst({
    where: {
      nominatedUserId: userId, status: "SOLD", soldAt: recent(now),
      run: { seasonId: season.id, status: { not: "ABORTED" } },
      tenure: { closedAt: null },
      soldTeam: { withdrawn: false, members: { some: { userId } } },
    },
    orderBy: { soldAt: "desc" },
    select: { id: true, soldAt: true, soldTeam: { select: { id: true, name: true } } },
  });
  return lot?.soldAt && lot.soldTeam ? [{
    kind: "drafted", key: "drafted:" + lot.id, at: lot.soldAt.getTime(),
    title: lot.soldTeam.name + " drafted you", href: "/teams/" + encodeURIComponent(lot.soldTeam.id),
  }] : [];
}

async function bracket({ season, now }: NotificationContext): Promise<Notice[]> {
  if (season?.status !== SEASON_STATUS.PLAYOFFS) return [];
  // A later round must not announce the entire bracket again.
  const first = await prisma.match.findFirst({
    where: { seasonId: season.id, phase: { in: [MATCH_PHASE.PLAYOFF, MATCH_PHASE.FINAL] } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true, createdAt: true },
  });
  if (!first || first.createdAt.getTime() < now - 7 * DAY) return [];
  return [{
    kind: "bracket", key: "bracket:" + first.id, at: first.createdAt.getTime(),
    title: "The playoff bracket is live", detail: season.name, href: "/schedule#playoff-bracket",
  }];
}

async function announcements({ now }: NotificationContext): Promise<Notice[]> {
  const posts = await prisma.newsPost.findMany({
    where: { pinned: true, createdAt: recent(now) },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }], take: 3,
    select: { id: true, title: true, createdAt: true },
  });
  return posts.map(post => ({
    kind: "announcement", key: "announcement:" + post.id, at: post.createdAt.getTime(),
    title: post.title, detail: "Pinned league announcement", href: "/news?" + new URLSearchParams({ post: post.id }),
  }));
}

async function medal({ userId, now }: NotificationContext): Promise<Notice[]> {
  const review = await prisma.medalApproval.findFirst({
    where: { userId, decidedAt: recent(now) },
    select: { id: true, status: true, decidedAt: true, reason: true, mmr: true },
  });
  if (!review?.decidedAt) return [];
  const mmr = approvedMedalMmr(review);
  if (!mmr && review.status !== MEDAL_APPROVAL_STATUS.DECLINED) return [];
  const at = review.decidedAt.getTime();
  // The review card itself can disappear if the player's rank changes.
  return [{
    kind: "medal", key: `medal:${review.id}:${at}`, at, href: "/me",
    title: mmr ? "Your request was approved at " + mmr.toLocaleString(LEAGUE_LOCALE) + " MMR"
      : "Your eligibility request was declined",
  }];
}

async function queue({ userId, follows, enabled, now }: NotificationContext): Promise<Notice[]> {
  const players = new Map(follows.filter(row =>
    enabled("queuedPlayer") && row.userId === userId && row.kind === "player" && row.subjectId !== userId,
  ).map(row => [row.subjectId, row]));
  if (!enabled("queue") && !players.size) return [];
  const waiting = await prisma.inhouseQueueEntry.findMany({
    where: {
      ...(enabled("queue") ? {} : { userId: { in: [...players.keys()] } }),
      lastSeenAt: { gte: queuePresentCutoff(now) },
      OR: [
        { idleExpiresAt: { gte: new Date(now) } },
        { idleExpiresAt: null, joinedAt: { gte: new Date(now - INHOUSE.QUEUE_IDLE_HOURS * 3_600_000) } },
      ],
    },
    orderBy: [{ joinedAt: "asc" }, { id: "asc" }],
    select: { id: true, userId: true, joinedAt: true },
  });
  const notices: Notice[] = [];
  const href = "/inhouse#live-room";
  const threshold = waiting[INHOUSE.QUEUE_PING_AT - 1];
  if (enabled("queue") && threshold && waiting.length < INHOUSE.LOBBY_SIZE &&
    !waiting.some(row => row.userId === userId)) {
    const available = await prisma.user.findFirst({
      where: {
        id: userId, inhouseBans: { none: activeInhouseBanWhere(new Date(now)) },
        inhouseLobbies: { none: { lobby: { status: { in: INHOUSE_ACTIVE_STATUSES } } } },
      },
      select: { id: true },
    });
    if (available) notices.push({
      kind: "queue", key: "queue:" + threshold.id, at: threshold.joinedAt.getTime(), href,
      title: `${waiting.length} of ${INHOUSE.LOBBY_SIZE} players queued for inhouses`,
    });
  }
  const queued = waiting.flatMap(row => {
    const player = players.get(row.userId);
    return player && player.updatedAt <= row.joinedAt ? [{ ...row, label: player.label }] : [];
  }).reverse();
  if (queued.length) notices.push({
    kind: "queuedPlayer", key: "queuedPlayer:" + queued[0].id, at: queued[0].joinedAt.getTime(), href,
    title: nameList(queued.map(row => row.label), 2) + (queued.length === 1 ? " is" : " are") + " in the inhouse queue",
  });
  return notices;
}

async function inhouseNight({ userId, now }: NotificationContext): Promise<Notice[]> {
  const { night } = await readInhouseNight();
  if (!night || inhouseNightPhase(night, now) !== "upcoming" || night.startsAtMs - now > DAY) return [];
  const rsvp = await prisma.inhouseNightRsvp.findUnique({
    where: { nightId_userId: { nightId: night.id, userId } }, select: { createdAt: true },
  });
  return rsvp ? [{
    kind: "inhouseNight", key: `inhouseNight:${night.id}:${night.startsAtMs}`,
    at: Math.max(night.startsAtMs - DAY, rsvp.createdAt.getTime()), time: night.startsAtMs,
    title: "Your inhouse night is coming up", href: "/inhouse#inhouse-night",
  }] : [];
}

export async function leagueNotices(ctx: NotificationContext): Promise<Notice[]> {
  return (await Promise.all([
    participation(ctx),
    ctx.enabled("drafted") ? drafted(ctx) : [],
    ctx.enabled("bracket") ? bracket(ctx) : [],
    ctx.enabled("announcement") ? announcements(ctx) : [],
    ctx.enabled("medal") ? medal(ctx) : [],
    ctx.enabled("queue") || ctx.enabled("queuedPlayer") ? queue(ctx) : [],
    ctx.enabled("inhouseNight") ? inhouseNight(ctx) : [],
  ])).flat();
}
