import type { Prisma } from "@prisma/client";
import { highlightWindow, matchAcceptsHighlights } from "./highlight-eligibility";
import { weeklyNewsId } from "./news";
import { prisma } from "./prisma";

export type HighlightItem = {
  id: string;
  clipId: string;
  title: string;
  broadcaster: string;
  creator: string;
  duration: number;
  matchId: string;
  matchLabel: string;
  seasonId: string;
  gameNumber: number;
  clockSeconds: number | null;
  momentId: string;
  /** Includes this clip. Only approved angles count. */
  angleCount: number;
  votes: number;
  voted: boolean;
  owned: boolean;
  player: { id: string; name: string } | null;
  open: boolean;
};

export type HighlightFilter = {
  broadcasterId?: string;
  teamId?: string;
  gameNumber?: number;
  highlightId?: string;
  matchId?: string;
  seasonId?: string;
  phase?: string;
  week?: number;
  playerId?: string;
  viewerId?: string;
  momentId?: string;
  limit?: number;
  sort?: "top" | "recent";
  offset?: number;
};

// The earliest submission wins a tie, including when a week has no votes.
const topFirst: Prisma.HighlightOrderByWithRelationInput[] = [
  { votes: { _count: "desc" } },
  { createdAt: "asc" },
  { id: "asc" },
];

export async function getHighlights({
  broadcasterId, teamId, gameNumber, highlightId, matchId, seasonId, phase, week, playerId, viewerId, momentId,
  limit = 20, sort = "top", offset = 0,
}: HighlightFilter = {}): Promise<HighlightItem[]> {
  const rows = await prisma.highlight.findMany({
    where: {
      status: "APPROVED",
      id: highlightId, broadcasterId,
      matchId, gameNumber,
      match: { seasonId, phase, week, ...(teamId && { OR: [{ homeTeamId: teamId }, { awayTeamId: teamId }] }) },
      playerId,
      momentId,
    },
    take: Math.max(1, Math.min(100, limit)),
    skip: Math.max(0, offset),
    orderBy: sort === "recent" ? [{ createdAt: "desc" }, { id: "desc" }] : topFirst,
    select: {
      id: true,
      clipId: true,
      title: true,
      broadcaster: true,
      creator: true,
      duration: true,
      matchId: true,
      gameNumber: true,
      clockSeconds: true,
      momentId: true,
      player: { select: { id: true, name: true } },
      submittedById: true,
      _count: { select: { votes: true } },
      votes: viewerId ? { where: { userId: viewerId }, select: { highlightId: true } } : false,
      match: {
        select: {
          seasonId: true,
          homeTeam: { select: { name: true } },
          awayTeam: { select: { name: true } },
          ...highlightWindow,
        },
      },
    },
  });
  if (!rows.length) return [];

  // Count sibling angles beyond the current page and player filter, without
  // exposing any pending or withdrawn clip, even if it started the group.
  const groups = await prisma.highlight.groupBy({
    by: ["momentId"],
    where: {
      status: "APPROVED",
      momentId: { in: [...new Set(rows.map((row) => row.momentId))] },
    },
    _count: { _all: true },
  });
  const counts = new Map(groups.map((group) => [group.momentId, group._count._all]));
  const nowMs = Date.now();
  return rows.map(({ match, submittedById, _count, votes, ...clip }) => ({
    ...clip,
    matchLabel: `${match.homeTeam.name} vs ${match.awayTeam.name}`,
    seasonId: match.seasonId,
    angleCount: counts.get(clip.momentId) ?? 1,
    votes: _count.votes,
    voted: !!votes?.length,
    owned: submittedById === viewerId,
    open: matchAcceptsHighlights(match, nowMs),
  }));
}

type Edition = { seasonId: string; phase: string; week: number };
type WeeklyClip = Pick<HighlightItem, "title" | "id" | "votes" | "broadcaster">;

/** Keep shared links valid when votes change or a moderator removes a clip. */
export function weeklyHighlightsPath({ seasonId, phase, week }: Edition) {
  return "/highlights?" + new URLSearchParams({ season: seasonId, phase, week: String(week) });
}

/** One ranked query for every edition on a news page. Keep the projection
 * small and reuse the gallery's ordering so the two surfaces always agree. */
export async function getWeeklyHighlights(editions: Edition[]) {
  const winners = new Map<string, WeeklyClip>();
  if (!editions.length) return winners;

  const rows = await prisma.highlight.findMany({
    where: { status: "APPROVED", match: { OR: editions } },
    orderBy: topFirst,
    select: {
      title: true,
      id: true,
      broadcaster: true,
      _count: { select: { votes: true } },
      match: { select: { seasonId: true, phase: true, week: true } },
    },
  });
  for (const { match, _count, ...clip } of rows) {
    const key = weeklyNewsId(match.seasonId, match.phase, match.week);
    if (!winners.has(key)) winners.set(key, { ...clip, votes: _count.votes });
  }
  return winners;
}
