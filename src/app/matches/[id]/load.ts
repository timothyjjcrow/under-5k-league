import { cache } from "react";
import type { SessionUser } from "@/lib/auth";
import { getRecordWatchBook } from "@/lib/cached-queries";
import { GAME_VIEW_COLUMNS } from "@/lib/game-participants";
import { prisma } from "@/lib/prisma";
import { decodeGamePlayers } from "@/lib/player-stats";
import { getSeasonDraftStatus } from "@/lib/queries";
import { SEASON_FORMAT_SELECT } from "@/lib/season-format";
import { STANDIN_REQUEST_STATUS } from "@/lib/constants";
import { STANDIN_REQUEST_VIEW } from "@/lib/standin-service";

/**
 * The match page's shared reads. The page loads the match once, with its
 * teams, games, standin bookings and requests, and season, and passes it and the viewer to
 * every card; no card reads the season or the match again.
 *
 * The reads only some cards need (the draft status, both teams' rosters and
 * the OUT check-ins) are request-cached with React cache(): cards streaming
 * inside their own Suspense boundaries still share one query each, and a page
 * that renders none of those cards never runs them.
 */
export const loadMatch = cache(async function loadMatch(id: string) {
  return prisma.match.findUnique({
    where: { id },
    include: {
      _count: { select: { broadcasts: true } },
      // Each captain's name for the scoreboard's lobby host line
      // (matchLobbyHosts): the home captain hosts, the away one is backup.
      homeTeam: { include: { captain: { select: { id: true, name: true } } } },
      awayTeam: { include: { captain: { select: { id: true, name: true } } } },
      // The shown columns only: the participant index's copy of each box
      // score stays in the database.
      games: { orderBy: { startTime: "asc" }, select: GAME_VIEW_COLUMNS },
      // Cover cards need contact details and the booking lock checks Dota
      // identity. Neither needs a player's pub history.
      standins: {
        include: {
          standin: {
            select: {
              id: true, name: true, discordName: true, discordId: true,
              steamId: true, dotaAccountIdV2: true, legacyDotaAccountId: true,
            },
          },
          replaced: { select: { id: true, name: true } },
        },
      },
      // Bookings waiting for the other captain's OK (the MMR rule): the
      // Standins card, Captain to-dos and Admin tools show them.
      standinRequests: {
        where: { status: STANDIN_REQUEST_STATUS.PENDING },
        include: STANDIN_REQUEST_VIEW,
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      },
      season: {
        select: {
          isActive: true,
          status: true,
          name: true,
          championTeamId: true,
          dotaLeagueId: true,
          // The Standins card's open seats and the reschedule form's deadline
          // (week 1's night and the breaks).
          teamSize: true,
          firstMatchNight: true,
          breakDates: true,
          // The playoff places on the preview's tables and stakes.
          ...SEASON_FORMAT_SELECT,
        },
      },
    },
  });
});

export type MatchPageMatch = NonNullable<Awaited<ReturnType<typeof loadMatch>>>;

/** The signed-in viewer (getSessionUser), or null when signed out. */
export type MatchViewer = SessionUser | null;

/** The match's games in play order, each with its box score decoded. */
export function parseMatchGames(match: MatchPageMatch) {
  return match.games.map((g) => {
    // Keep readable individual lines for inspection and identity repairs.
    // Aggregates need ten distinct players with valid side assignments.
    const { players, completeRoster } = decodeGamePlayers(g.players);
    return { ...g, parsed: players, completeRoster };
  });
}

export type MatchPageGame = ReturnType<typeof parseMatchGames>[number];

/**
 * The playoff bracket's fixtures, for the round label, the "what this series
 * decides" line and the champion badge. Only a playoff or final needs them.
 */
export const loadPostseason = cache(async function loadPostseason(match: { seasonId: string; phase: string }) {
  if (match.phase !== "PLAYOFF" && match.phase !== "FINAL") return [];
  return prisma.match.findMany({
    where: {
      seasonId: match.seasonId,
      phase: { in: ["PLAYOFF", "FINAL"] },
    },
    select: {
      id: true,
      week: true,
      phase: true,
      bracketSlot: true,
      status: true,
      winnerTeamId: true,
      homeTeamId: true,
      awayTeamId: true,
      // Names for the playoff context line's next opponent.
      homeTeam: { select: { name: true } },
      awayTeam: { select: { name: true } },
    },
  });
});

export type MatchPostseason = Awaited<ReturnType<typeof loadPostseason>>;

/**
 * The record book as the Record watch card reads it: the cached book the
 * profile reads too, mapped as /records maps it, so the three always agree.
 * The page awaits it in its body, and only for an upcoming fixture of the
 * active season, never inside a card's Suspense, where the cached read once
 * hung.
 */
export async function loadRecordWatchBook() {
  return getRecordWatchBook();
}

/** The season's auction status; null before its Draft row exists. */
export function loadDraftStatus(match: { seasonId: string }) {
  return getSeasonDraftStatus(match.seasonId);
}

const rosters = cache(async function rosters(
  seasonId: string,
  homeTeamId: string,
  awayTeamId: string,
) {
  return prisma.teamMember.findMany({
    where: { seasonId, teamId: { in: [homeTeamId, awayTeamId] } },
    include: {
      user: {
        select: {
          id: true,
          name: true,
          avatar: true,
          rankTier: true,
          discordName: true,
          discordId: true,
          pubStats: true,
          pubStatsAt: true,
        },
      },
    },
    orderBy: { createdAt: "asc" },
  });
});

/**
 * Both teams' roster rows, in signing order (the captain's cards list their
 * own side in that order; the Matchup card re-sorts by draft price).
 */
export function loadRosters(match: {
  seasonId: string;
  homeTeamId: string;
  awayTeamId: string;
}) {
  return rosters(match.seasonId, match.homeTeamId, match.awayTeamId);
}

export type MatchRosterMember = Awaited<ReturnType<typeof loadRosters>>[number];

const outUserIds = cache(async function outUserIds(
  matchId: string,
  scheduleRevision: number,
): Promise<ReadonlySet<string>> {
  const rows = await prisma.matchAvailability.findMany({
    where: { matchId, status: "OUT", scheduleRevision },
    select: { userId: true },
  });
  return new Set(rows.map((r) => r.userId));
});

/**
 * Who has said they can't make this match night (this schedule revision's
 * OUT check-ins). The captain's to-do line and the Standins card both need
 * it.
 */
export function loadOutUserIds(match: { id: string; scheduleRevision: number }) {
  return outUserIds(match.id, match.scheduleRevision);
}

const declinedStandinIds = cache(async function declinedStandinIds(
  matchId: string,
  teamId: string,
): Promise<ReadonlySet<string>> {
  const rows = await prisma.standinRequest.findMany({
    where: { matchId, teamId, status: STANDIN_REQUEST_STATUS.DECLINED },
    select: { standinUserId: true },
  });
  return new Set(rows.map((r) => r.standinUserId));
});

/**
 * Standins the other captain declined for this team in this match: the
 * server refuses to ask for them again, so the captain's picker greys them
 * out (`standinPickerBlock`).
 */
export function loadDeclinedStandinIds(match: { id: string }, teamId: string) {
  return declinedStandinIds(match.id, teamId);
}
