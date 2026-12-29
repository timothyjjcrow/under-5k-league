// The reads behind My Team (/my-team) and Home's "Waiting on you" card.
//
// Only reads live here. The page's controls are the existing cards and
// forms (the match page's Standins, Reschedule and lobby cards, the team
// identity form, the scrim forms), whose server actions re-check every rule.
// This file gathers what waits on the captain across ALL of their team's open
// matches (the match page's own list covers one match), and the state a
// control needs before it is drawn.

import { cache } from "react";
import { expectedSideSize, matchNightRoster, teamAvailability } from "./availability";
import { nextCheckinFixture } from "./captain-checkins";
import { captainTodos, type CaptainTodo } from "./captain-todos";
import { previewCheckinNudge, type CaptainNudge } from "./checkin-nudge-service";
import { MATCH_STATUS, STANDIN_REQUEST_STATUS } from "./constants";
import { postAuctionWorkOpen } from "./league-lifecycle";
import { prisma } from "./prisma";
import { getSeasonMatches } from "./queries";
import { loadReadyCheckView } from "./reschedule-ready-check-service";
import { loadSideNeeds } from "./standin-offer-service";
import { matchRoundLabel, playoffTotalRounds } from "./schedule";

/**
 * The team the viewer captains in this season, or null. `Team.captainId` is
 * the authority (a roster row's `isCaptain` is not), and `(seasonId,
 * captainId)` is unique. Request-cached: the layout's nav, Home's line and the
 * page may all ask.
 */
export const getCaptainTeam = cache(async function getCaptainTeam(
  seasonId: string,
  userId: string,
) {
  return prisma.team.findUnique({
    where: { seasonId_captainId: { seasonId, captainId: userId } },
    select: {
      id: true,
      name: true,
      logoUrl: true,
      withdrawn: true,
      captainId: true,
    },
  });
});

/**
 * The viewer's team this season: the one they captain, else the one whose
 * roster they are on. Null for everyone else, coaches and standins included.
 */
export async function getMyTeam(seasonId: string, userId: string) {
  const captained = await getCaptainTeam(seasonId, userId);
  if (captained) return captained;
  const seat = await prisma.teamMember.findFirst({
    where: { seasonId, userId },
    select: {
      team: {
        select: { id: true, name: true, logoUrl: true, withdrawn: true, captainId: true },
      },
    },
  });
  return seat?.team ?? null;
}

export type CaptainTodoRow = {
  matchId: string;
  /** "Week 3", "Semifinal", … (`matchRoundLabel`). */
  roundLabel: string;
  opponentName: string;
  todo: CaptainTodo;
};

/**
 * Everything waiting on this captain across their team's open matches,
 * earliest fixture first, each item decided by `captainTodos` exactly as the
 * match page decides it. Before the auction is done no match work is open,
 * so it reads nothing.
 */
export async function loadCaptainTodoRows({
  season,
  draftStatus,
  teamId,
  viewerId,
  nowMs,
}: {
  season: { id: string; status: string; isActive: boolean; teamSize: number };
  draftStatus: string | null;
  teamId: string;
  viewerId: string;
  nowMs: number;
}): Promise<CaptainTodoRow[]> {
  if (!season.isActive || !postAuctionWorkOpen(season.status, draftStatus)) {
    return [];
  }
  const [open, roster, allMatches] = await Promise.all([
    prisma.match.findMany({
      where: {
        seasonId: season.id,
        status: { not: MATCH_STATUS.COMPLETED },
        OR: [{ homeTeamId: teamId }, { awayTeamId: teamId }],
      },
      orderBy: [{ week: "asc" }, { scheduledAt: "asc" }, { id: "asc" }],
      select: {
        id: true,
        seasonId: true,
        week: true,
        phase: true,
        bracketSlot: true,
        bestOf: true,
        status: true,
        scheduledAt: true,
        scheduleRevision: true,
        homeTeamId: true,
        awayTeamId: true,
        homeTeam: { select: { name: true, captainId: true } },
        awayTeam: { select: { name: true, captainId: true } },
        standins: { select: { replacingUserId: true } },
        standinRequests: {
          where: { status: STANDIN_REQUEST_STATUS.PENDING },
          orderBy: [{ createdAt: "asc" }, { id: "asc" }],
          select: {
            teamId: true,
            replacingUserId: true,
            requestedBy: { select: { name: true } },
            standin: { select: { name: true } },
          },
        },
        reschedules: {
          // As loadReadyCheckView reads it: at most one is open.
          where: { status: "PENDING" },
          select: { id: true },
          take: 1,
        },
      },
    }),
    prisma.teamMember.findMany({
      where: { seasonId: season.id, teamId },
      orderBy: { createdAt: "asc" },
      select: { userId: true, user: { select: { name: true } } },
    }),
    // Request-cached: Home has usually read it already.
    getSeasonMatches(season.id),
  ]);
  if (open.length === 0) return [];
  const [outRows, readyChecks, sideNeeds] = await Promise.all([
    prisma.matchAvailability.findMany({
      where: {
        matchId: { in: open.map((m) => m.id) },
        status: "OUT",
      },
      select: { matchId: true, userId: true, scheduleRevision: true },
    }),
    // Only a match with a pending reschedule has a ready check to read.
    Promise.all(
      open.map((match) =>
        match.reschedules.length > 0
          ? loadReadyCheckView(
              { ...match, season },
              { id: viewerId, role: "USER" },
              nowMs,
            )
          : Promise.resolve(null),
      ),
    ),
    // The Standins page's own judgement of each side: empty seats and who
    // said they can play.
    loadSideNeeds(
      season,
      open.map((m) => m.id),
    ),
  ]);
  const revision = new Map(open.map((m) => [m.id, m.scheduleRevision]));
  const outByMatch = new Map<string, Set<string>>();
  for (const row of outRows) {
    // Check-ins count for the fixture's current time only.
    if (row.scheduleRevision !== revision.get(row.matchId)) continue;
    const set = outByMatch.get(row.matchId) ?? new Set<string>();
    set.add(row.userId);
    outByMatch.set(row.matchId, set);
  }
  const rounds = playoffTotalRounds(allMatches);
  const members = roster.map((m) => ({ userId: m.userId, name: m.user.name }));
  return open.flatMap((match, i) => {
    const home = match.homeTeamId === teamId;
    const opponentName = home ? match.awayTeam.name : match.homeTeam.name;
    const roundLabel = matchRoundLabel(match, rounds);
    return captainTodos({
      myTeamId: teamId,
      seasonStatus: season.status,
      draftStatus,
      match: {
        status: match.status,
        coveredUserIds: match.standins.flatMap((s) =>
          s.replacingUserId ? [s.replacingUserId] : [],
        ),
        standinRequests: match.standinRequests.map((r) => ({
          teamId: r.teamId,
          replacingUserId: r.replacingUserId,
          requestedByName: r.requestedBy.name,
          standinName: r.standin.name,
        })),
      },
      roster: members,
      outUserIds: outByMatch.get(match.id) ?? new Set(),
      cover: sideCover(sideNeeds.get(`${match.id}:${teamId}`)),
      readyCheck: readyChecks[i],
    }).map((todo) => ({ matchId: match.id, roundLabel, opponentName, todo }));
  });
}

/**
 * The captain's "Remind the N who haven't answered" for one match, exactly as
 * the match page's Matchup card decides it: only while check-in is open,
 * only when someone else on the side's match-night roster (standins in,
 * the players they cover out) owes an answer for the current kickoff, and
 * only when the league has a Discord channel. `sendCheckinNudge` re-checks
 * all of it when the button is pressed.
 */
export async function loadCaptainNudge({
  match,
  teamId,
  viewerId,
  checkinOpen,
  nowMs,
}: {
  match: { id: string; seasonId: string; scheduleRevision: number };
  teamId: string;
  viewerId: string;
  /** `matchCheckinOpen` for this match, and the series isn't live. */
  checkinOpen: boolean;
  nowMs: number;
}): Promise<CaptainNudge | null> {
  if (!checkinOpen) return null;
  const { answers } = await loadSideAnswers(match, teamId);
  return previewCheckinNudge(
    match,
    teamId,
    answers.unansweredUserIds.filter((id) => id !== viewerId),
    nowMs,
  );
}

/** One side's match-night roster (standins in) and its current answers. */
async function loadSideAnswers(
  match: { id: string; seasonId: string; scheduleRevision: number },
  teamId: string,
) {
  const [members, standins, rsvps] = await Promise.all([
    prisma.teamMember.findMany({
      where: { seasonId: match.seasonId, teamId },
      orderBy: [{ isCaptain: "desc" }, { price: "desc" }, { user: { name: "asc" } }],
      select: { userId: true, user: { select: { name: true } } },
    }),
    prisma.standinAssignment.findMany({
      where: { matchId: match.id, teamId },
      select: {
        standinUserId: true,
        replacingUserId: true,
        standin: { select: { name: true } },
      },
    }),
    prisma.matchAvailability.findMany({
      where: { matchId: match.id, scheduleRevision: match.scheduleRevision },
      select: { userId: true, status: true },
    }),
  ]);
  const roster = matchNightRoster(
    members.map((m) => m.userId),
    standins,
  );
  return {
    answers: teamAvailability(roster, rsvps),
    rosterSize: roster.length,
    names: new Map([
      ...members.map((m) => [m.userId, m.user.name] as const),
      ...standins.map((s) => [s.standinUserId, s.standin.name] as const),
    ]),
  };
}

export type CaptainCheckins = {
  matchId: string;
  roundLabel: string;
  opponentName: string;
  scheduledAt: Date;
  /** Who hasn't answered; the captain reads as "you". Never empty. */
  waiting: string[];
  /** The season's side size, as every check-in count is out of. */
  of: number;
  /** The Remind control, or null where a reminder couldn't be sent. */
  nudge: CaptainNudge | null;
};

/**
 * Who on the captain's side still owes a check-in for their next match, once
 * it is close enough to chase (`nextCheckinFixture`); null when nobody does.
 * Home's "Waiting on you" card and My Team both read it, so they agree.
 */
export async function loadCaptainCheckins({
  season,
  draftStatus,
  teamId,
  viewerId,
  nowMs,
}: {
  season: { id: string; status: string; isActive: boolean; teamSize: number };
  draftStatus: string | null;
  teamId: string;
  viewerId: string;
  nowMs: number;
}): Promise<CaptainCheckins | null> {
  if (!season.isActive || !postAuctionWorkOpen(season.status, draftStatus)) {
    return null;
  }
  const matches = await getSeasonMatches(season.id);
  const match = nextCheckinFixture(matches, teamId, season.status, draftStatus, nowMs);
  if (!match?.scheduledAt) return null;
  const { answers, rosterSize, names } = await loadSideAnswers(match, teamId);
  if (answers.unansweredUserIds.length === 0) return null;
  const [opponent, nudge] = await Promise.all([
    prisma.team.findUnique({
      where: { id: match.homeTeamId === teamId ? match.awayTeamId : match.homeTeamId },
      select: { name: true },
    }),
    previewCheckinNudge(
      match,
      teamId,
      answers.unansweredUserIds.filter((id) => id !== viewerId),
      nowMs,
    ),
  ]);
  return {
    matchId: match.id,
    roundLabel: matchRoundLabel(match, playoffTotalRounds(matches)),
    opponentName: opponent?.name ?? "TBD",
    scheduledAt: match.scheduledAt,
    waiting: answers.unansweredUserIds.map((id) =>
      id === viewerId ? "you" : (names.get(id) ?? "?"),
    ),
    of: expectedSideSize(season.teamSize, rosterSize),
    nudge,
  };
}

/** A side's need as the captain's to-dos read it (`captainTodos`' `cover`). */
export function sideCover(
  need: { emptySeats: number; offerCount: number } | undefined,
): { emptySeats: number; offers: number } | null {
  return need ? { emptySeats: need.emptySeats, offers: need.offerCount } : null;
}
