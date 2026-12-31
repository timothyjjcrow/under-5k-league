import type { Season } from "@prisma/client";
import { AVAILABILITY, expectedSideSize, matchNightRoster, teamAvailability } from "./availability";
import { MATCH_STATUS, REGISTRATION_STATUS, SEASON_STATUS, STANDIN_REQUEST_STATUS, WEEK_REMINDER } from "./constants";
import { isPlayoffPhase, matchCheckinOpen, matchLogisticsOpen, matchResultsOpen, postAuctionWorkOpen } from "./league-lifecycle";
import { MATCH_ANCHOR, matchAnchorPath } from "./match-anchors";
import { nameList } from "./inhouse-end-reason";
import type { Notice, NotificationContext } from "./notification-types";
import { prisma } from "./prisma";
import { getSeasonDraftStatus } from "./queries";
import { parseRescheduleOptions, withProposerYes } from "./reschedule-ready-check";
import { seriesEstimateMinutes } from "./series-lengths";
import { loadEliminatedTeamIds } from "./standin-elimination";
import { STANDIN_BOARD_AHEAD_DAYS, standinHubPath, standinNeedLabel, standinOfferPath } from "./standin-offer";
import { loadSideNeeds, loadStandinBoard, loadStandinOfferViewer, standingOn } from "./standin-offer-service";

const HOUR = 3600_000;
const DAY = 24 * HOUR;
const personal = ["kickoff", "checkin", "scheduleChange", "reschedule", "standinBooked"] as const;
const duties = ["unavailable", "standinRequest", "standinOffer", "missingResult", "allCheckedIn"] as const;

// Only run the league-wide board for people who opted in and can actually
// offer. Reuse its eligibility check, including conflicts and playoff exits.
async function openings(season: Season, userId: string, now: number): Promise<Notice[]> {
  const viewer = await loadStandinOfferViewer(season.id, userId);
  if (!viewer.activeSignup || !viewer.mmr ||
      (viewer.seat && (!viewer.seat.playoffStandin || !viewer.seat.eliminated.has(viewer.seat.teamId)))) return [];
  const board = await loadStandinBoard(season, now);
  const notices: Notice[] = [];
  for (const need of board) {
    const standing = standingOn(need, viewer);
    if (standing.kind !== "open" || standing.outcome !== "book" || !need.scheduledAt) continue;
    const time = need.scheduledAt.getTime();
    notices.push({
      key: `standinOpening:${need.matchId}:${need.teamId}:${need.scheduleRevision}`,
      kind: "standinOpening", title: `${need.teamName} ${standinNeedLabel(need.seats)}`,
      detail: `Against ${need.opponentName} · Offer to play`,
      href: standinOfferPath(need.matchId, need.teamId), time,
      // An empty roster seat has no creation timestamp. Sort by the start
      // of its board window and display the actual kickoff.
      at: time - STANDIN_BOARD_AHEAD_DAYS * DAY, undated: true,
    });
  }
  return notices;
}

function fixtures({ userId, enabled }: NotificationContext, seasonId: string, teamId: string | undefined, captain: boolean) {
  const side = {
    select: {
      id: true, name: true, captainId: true,
      members: { where: { seasonId }, select: { userId: true } },
    },
  } as const;
  return prisma.match.findMany({
    where: {
      seasonId, season: { isActive: true }, forfeit: false,
      homeTeam: { withdrawn: false }, awayTeam: { withdrawn: false },
      status: { in: [MATCH_STATUS.SCHEDULED, MATCH_STATUS.LIVE] },
      OR: [
        ...(teamId ? [{ homeTeamId: teamId }, { awayTeamId: teamId }] : []),
        { standins: { some: { standinUserId: userId } } },
      ],
    },
    orderBy: [{ scheduledAt: "asc" }, { id: "asc" }], take: 48,
    select: {
      id: true, status: true, scheduledAt: true, scheduleRevision: true, kickoffChangedAt: true, phase: true,
      bestOf: true, createdAt: true, homeTeam: side, awayTeam: side,
      standins: {
        select: {
          id: true, teamId: true, standinUserId: true, replacingUserId: true, createdAt: true,
          standin: { select: {
            name: true,
            registrations: { where: { seasonId }, select: { status: true } },
            teamMemberships: { where: { seasonId }, select: { teamId: true } },
          } },
        },
      },
      availability: (enabled("checkin") || enabled("kickoff") || (captain && (enabled("unavailable") || enabled("allCheckedIn")))) && {
        where: captain ? {} : { userId },
        select: { userId: true, status: true, updatedAt: true, scheduleRevision: true },
      },
      standinOffers: captain && enabled("standinOffer") && {
        where: { teamId },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: { id: true, userId: true, createdAt: true, scheduleRevision: true },
      },
      standinRequests: captain && (enabled("standinRequest") || enabled("unavailable")) && {
        where: { status: STANDIN_REQUEST_STATUS.PENDING },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: { id: true, teamId: true, replacingUserId: true, createdAt: true },
      },
      reschedules: (enabled("reschedule") || enabled("scheduleChange")) && {
        where: { status: { in: [
          ...(enabled("reschedule") ? ["PENDING"] : []),
          ...(enabled("scheduleChange") ? ["ACCEPTED"] : []),
        ] } },
        // At most one PENDING proposal, then the latest ACCEPTED lock.
        orderBy: [{ status: "desc" }, { createdAt: "desc" }, { id: "desc" }], take: 2,
        select: {
          id: true, status: true, proposedById: true, createdAt: true, proposedTime: true, options: true, lockedAt: true,
        },
      },
    },
  });
}

type Fixture = Awaited<ReturnType<typeof fixtures>>[number];

// One batched vote read for pending proposals only. The proposer has an
// implicit yes for every option. Their next action is a lock, not a vote.
async function readyChecks(matches: Fixture[], userId: string, now: number): Promise<Notice[]> {
  const checks = matches.flatMap(match => {
    const request = match.reschedules.find(r => r.status === "PENDING");
    return request ? [{ match, request }] : [];
  });
  if (!checks.length) return [];
  const votes = await prisma.rescheduleVote.findMany({
    where: {
      requestId: { in: checks.map(c => c.request.id) },
      userId: { in: [userId, ...checks.flatMap(({ match: m }) => [m.homeTeam.captainId, m.awayTeam.captainId])] },
    },
    orderBy: { time: "asc" },
    select: { requestId: true, userId: true, time: true, ready: true, updatedAt: true },
  });
  const notices: Notice[] = [];
  for (const { match, request } of checks) {
    const options = parseRescheduleOptions(request.options, request.proposedTime).filter(t => t > now);
    const rows = votes.filter(v => v.requestId === request.id);
    const answers = withProposerYes(rows.map(v => ({ ...v, timeMs: v.time.getTime() })), request.proposedById, options);
    const opponent = match.homeTeam.captainId === userId ? match.awayTeam : match.homeTeam;
    const proposer = request.proposedById === userId;
    const captain = match.homeTeam.captainId === userId || match.awayTeam.captainId === userId;
    const lock = proposer && captain
      ? rows.find(v => v.userId === opponent.captainId && v.ready && options.includes(v.time.getTime()))
      : undefined;
    const toAnswer = options.filter(t => !answers.some(v => v.userId === userId && v.timeMs === t));
    const unanswered = toAnswer[0] as number | undefined;
    // An opposing captain who voted no everywhere still needs to close
    // the proposal or suggest alternatives, as on My Team.
    const decision = captain && !proposer && options.length > 0 && unanswered == null &&
      !answers.some(v => v.userId === userId && v.ready && options.includes(v.timeMs));
    if (!lock && unanswered == null && !decision) continue;
    notices.push({
      kind: "reschedule", key: `reschedule:${request.id}:${lock ? "lock" : "vote"}`,
      title: lock ? "You can lock in a new match time" : decision ? "Decline or suggest another time" : "Vote on a new match time",
      detail: `${match.homeTeam.name} vs ${match.awayTeam.name}`,
      href: matchAnchorPath(match.id, MATCH_ANCHOR.reschedule), action: true,
      at: (lock?.updatedAt ?? request.createdAt).getTime(), time: lock?.time.getTime() ?? unanswered,
      ...(!lock && toAnswer.length > 1 && { times: toAnswer }),
    });
  }
  return notices;
}

export async function matchNotices(ctx: NotificationContext): Promise<Notice[]> {
  const { season, userId, enabled, now } = ctx;
  if (!season?.isActive || season.status === SEASON_STATUS.COMPLETE ||
      (!personal.some(enabled) && !duties.some(enabled) && !enabled("roster") && !enabled("standinOpening"))) return [];

  const seasonId = season.id;
  const [team, draft] = await Promise.all([
    prisma.team.findFirst({
      where: { seasonId, OR: [{ captainId: userId }, { members: { some: { userId, seasonId } } }] },
      select: {
        id: true, captainId: true, name: true, withdrawn: true,
        members: { where: { seasonId }, select: {
          id: true, userId: true, createdAt: true, playoffStandin: true, user: { select: { name: true } },
        } },
      },
    }),
    season.status === SEASON_STATUS.DRAFT ? getSeasonDraftStatus(seasonId) : null,
  ]);
  if (team?.withdrawn) return [];
  const seat = team?.members.find(m => m.userId === userId);
  const captain = team?.captainId === userId;
  const notices: Notice[] = [];
  if (team && enabled("roster")) {
    const since = Math.max(now - 7 * DAY, seat?.createdAt.getTime() ?? 0);
    const joined = team.members.filter(m =>
      m.userId !== userId && m.createdAt.getTime() >= since && m.createdAt.getTime() <= now,
    ).sort((a, b) => +b.createdAt - +a.createdAt || b.id.localeCompare(a.id));
    const latest = joined[0];
    if (latest) notices.push({
      key: `roster:${latest.id}`, kind: "roster", at: latest.createdAt.getTime(),
      title: joined.length === 1 ? `${latest.user.name} joined ${team.name}` : `${joined.length} players joined ${team.name}`,
      detail: joined.length > 1 ? nameList(joined.map(m => m.user.name), 3) : undefined,
      href: `/teams/${encodeURIComponent(team.id)}`,
    });
  }
  if (!postAuctionWorkOpen(season.status, draft)) return notices;
  const [matches, board] = await Promise.all([
    personal.some(enabled) || (captain && duties.some(enabled)) ? fixtures(ctx, seasonId, team?.id, captain) : [],
    enabled("standinOpening") && (!team || seat?.playoffStandin) ? openings(season, userId, now) : [],
  ]);
  notices.push(...board);
  const withOffers = matches.filter(m => m.standinOffers?.some(o => o.scheduleRevision === m.scheduleRevision));
  const [needs, eliminated] = await Promise.all([
    loadSideNeeds(season, withOffers.map(m => m.id)),
    matches.some(m => m.standins.some(b => b.standin.teamMemberships.length))
      ? loadEliminatedTeamIds(prisma, season) : new Set<string>(),
  ]);
  const checks: Fixture[] = [];
  for (const match of matches) {
    const { id, homeTeam, awayTeam, scheduleRevision, status } = match;
    const booking = match.standins.find(b => b.standinUserId === userId);
    const side = [homeTeam, awayTeam].find(t => t.id === team?.id || t.id === booking?.teamId);
    if (!side) continue;
    const opponent = side.id === homeTeam.id ? awayTeam : homeTeam;
    const leads = captain && side.id === team?.id && side.captainId === userId;
    const roster = side.members.map(m => m.userId);
    const bookings = match.standins.filter(b => b.teamId === side.id);
    // Same seat rules as loadSidePlayerIds, in bulk. Leaving the playoff
    // pool doesn't invalidate a booking, but a reinstated team does.
    const players = matchNightRoster(roster, bookings).filter(player => {
      const cover = bookings.find(b => b.standinUserId === player);
      if (!cover) return true;
      const registration = cover.standin.registrations[0]?.status;
      const original = cover.standin.teamMemberships[0];
      if (!original) return !registration || registration === REGISTRATION_STATUS.ACTIVE;
      return registration === REGISTRATION_STATUS.ACTIVE && isPlayoffPhase(match.phase) && eliminated.has(original.teamId);
    });
    const playing = players.includes(userId);
    if (!playing && !leads) continue;
    const time = match.scheduledAt?.getTime();
    const href = `/matches/${encodeURIComponent(id)}`;
    const detail = `${side.name} vs ${opponent.name}`;
    const revision = `${id}:${scheduleRevision}`;
    const current = (match.availability ?? []).filter(r => r.scheduleRevision === scheduleRevision && players.includes(r.userId));
    const mine = current.find(r => r.userId === userId);
    const scheduled = matchLogisticsOpen(season.status, draft, status);
    const checkin = scheduled && matchCheckinOpen(season.status, draft, status, time, now);
    if (enabled("reschedule") && scheduled) checks.push(match);
    if (enabled("standinBooked") && playing && booking) {
      notices.push({
        key: `standinBooked:${booking.id}`, kind: "standinBooked", at: booking.createdAt.getTime(),
        title: `You’re standing in for ${side.name}`, detail: `Against ${opponent.name}`, href, time,
      });
    }
    if (enabled("scheduleChange") && scheduled && scheduleRevision > 0 && (time == null || time > now)) {
      const accepted = match.reschedules.find(r => r.status === "ACCEPTED");
      const lock = accepted?.proposedTime.getTime() === time ? accepted?.lockedAt : null;
      const changed = match.kickoffChangedAt ?? lock;
      // A move from before kickoffChangedAt existed has no date of its own.
      // Never show creation as the edit time.
      notices.push({
        key: `scheduleChange:${revision}`, kind: "scheduleChange", at: (changed ?? match.createdAt).getTime(),
        title: time == null ? "Match time to be confirmed" : "Match time updated",
        detail, href, time, undated: !changed,
      });
    }
    if (playing && checkin && time != null && time >= now) {
      const since = Math.max(match.createdAt.getTime(), booking?.createdAt.getTime() ?? seat?.createdAt.getTime() ?? 0);
      const unanswered = enabled("checkin") && !mine && time - now <= WEEK_REMINDER.AHEAD_HOURS * HOUR;
      // In the last hour one reminder handles both jobs. Answering the
      // check-in keeps the kickoff receipt, so the bell doesn't light again.
      if (enabled("kickoff") && mine?.status !== AVAILABILITY.OUT && time - now <= HOUR) {
        notices.push({
          key: `kickoff:${revision}`, kind: "kickoff", at: Math.max(since, time - HOUR),
          title: unanswered ? "Your match starts soon. Check in" : "Your match starts soon",
          action: unanswered, detail, href, time,
        });
      } else if (unanswered) {
        notices.push({
          key: `checkin:${revision}`, kind: "checkin", at: Math.max(since, time - WEEK_REMINDER.AHEAD_HOURS * HOUR),
          title: "Check in for your match", detail, href, time, action: true,
        });
      }
    }
    if (!leads) continue;
    const hub = standinHubPath(id);
    const requests = match.standinRequests ?? [];
    if (enabled("standinRequest")) {
      const other = requests.filter(r => r.teamId === opponent.id);
      if (other.length) notices.push({
        key: `standinRequest:${other[0].id}`,
        kind: "standinRequest", at: other[0].createdAt.getTime(),
        title: other.length === 1 ? "Review a stand-in request" : `Review ${other.length} stand-in requests`,
        detail, href: hub, time, action: true,
      });
    }
    if (enabled("standinOffer")) {
      const need = needs.get(`${id}:${side.id}`);
      const offers = match.standinOffers.filter(o => o.scheduleRevision === scheduleRevision &&
        need?.scheduleRevision === scheduleRevision && need.offerUserIds.includes(o.userId));
      if (offers.length) notices.push({
        key: `standinOffer:${offers[0].id}`,
        kind: "standinOffer", at: offers[0].createdAt.getTime(),
        title: offers.length === 1 ? "A player offered to stand in" : `${offers.length} players offered to stand in`,
        detail, href: hub, time, action: true,
      });
    }
    if (enabled("unavailable")) {
      const out = current.filter(r => r.status === AVAILABILITY.OUT && !requests.some(q => q.replacingUserId === r.userId));
      if (out.length) {
        const at = Math.max(...out.map(r => r.updatedAt.getTime()));
        const name = team?.members.find(m => m.userId === out[0].userId)?.user.name ??
          bookings.find(b => b.standinUserId === out[0].userId)?.standin.name;
        notices.push({
          key: `unavailable:${revision}:${at}`, kind: "unavailable", at, detail, time, action: true, href: hub,
          title: out.length > 1 ? `${out.length} players can’t play` : `${name ?? "A player"} can’t play`,
        });
      }
    }
    if (enabled("allCheckedIn") && checkin && time != null && time >= now &&
        teamAvailability(players, current).confirmed === expectedSideSize(season.teamSize, players.length)) {
      const at = Math.max(...current.map(r => r.updatedAt.getTime()));
      notices.push({
        key: `allCheckedIn:${revision}:${at}`, kind: "allCheckedIn", at, detail, href, time,
        title: "Your whole team has checked in",
      });
    }
    if (enabled("missingResult") && time != null && matchResultsOpen(season.status, match.phase)) {
      // Match the admin attention list's extra allowance for a series in progress.
      const due = time + seriesEstimateMinutes(match.bestOf) * 60_000 * (status === MATCH_STATUS.LIVE ? 2 : 1);
      if (now > due) notices.push({
        key: `missingResult:${revision}`, kind: "missingResult", at: due, time,
        title: "Match result still missing", detail, href: matchAnchorPath(id, MATCH_ANCHOR.report), action: true,
      });
    }
  }
  if (checks.length) notices.push(...await readyChecks(checks, userId, now));
  return notices;
}
