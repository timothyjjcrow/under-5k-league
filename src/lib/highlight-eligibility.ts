import type { Prisma } from "@prisma/client";
import { decodeGamePlayers, trustedGamePlayers } from "./player-stats";
import { prisma } from "./prisma";

export const highlightWindow = {
  season: { select: { isActive: true, status: true } },
  scheduledAt: true, status: true, forfeit: true,
} as const;

type WindowMatch = Prisma.MatchGetPayload<{ select: typeof highlightWindow }>;

export function matchAcceptsHighlights(match: WindowMatch, nowMs: number): boolean {
  return match.season.isActive &&
    (match.season.status === "REGULAR_SEASON" || match.season.status === "PLAYOFFS") &&
    !match.forfeit &&
    (match.status === "LIVE" || match.status === "COMPLETED" ||
      (match.status === "SCHEDULED" && !!match.scheduledAt && match.scheduledAt.getTime() <= nowMs));
}

const optionsSelect = {
  ...highlightWindow,
  id: true, seasonId: true, homeTeamId: true, awayTeamId: true,
  homeTeam: { select: { captainId: true } },
  awayTeam: { select: { captainId: true } },
  bestOf: true, homeScore: true, awayScore: true,
  standins: { select: { standinUserId: true } },
  games: { select: { id: true, startTime: true, durationSecs: true, players: true } },
} as const;
type OptionsMatch = Prisma.MatchGetPayload<{ select: typeof optionsSelect }>;

export type SubmissionOption = {
  gameNumber: number;
  players: { id: string; name: string }[];
  durationSecs?: number;
};

/** The page can reuse loadMatch. A write always re-reads the match in its own transaction. */
export async function getSubmissionOptions(
  matchId: string, loaded?: OptionsMatch, db: Prisma.TransactionClient = prisma,
): Promise<SubmissionOption[]> {
  const match = loaded ?? await db.match.findUnique({ where: { id: matchId }, select: optionsSelect });
  if (!match || match.id !== matchId || !matchAcceptsHighlights(match, Date.now())) return [];

  // A best of five can finish in three. During play, imports often lag several games.
  const games = [...match.games].sort((a, b) => a.startTime - b.startTime || a.id.localeCompare(b.id));
  const count = Math.min(15, match.bestOf, match.status === "COMPLETED"
    ? Math.max(games.length, match.homeScore + match.awayScore) : match.bestOf);
  if (count < 1) return [];

  // Once we have the actual ten-player box score it outranks the current
  // roster, including for a standin who played only one game of the series.
  const actual = Array.from({ length: count }, (_, i) => {
    const game = games[i];
    const players = game && trustedGamePlayers(decodeGamePlayers(game.players));
    if (!players?.length) return null;
    return new Set(players.flatMap((p) => p.userId ? [p.userId] : []));
  });
  const roster = new Set<string>();
  if (actual.includes(null)) {
    const members = await db.teamMember.findMany({
      where: { seasonId: match.seasonId, teamId: { in: [match.homeTeamId, match.awayTeamId] } },
      select: { userId: true },
    });
    roster.add(match.homeTeam.captainId).add(match.awayTeam.captainId);
    for (const member of members) roster.add(member.userId);
    for (const entry of match.standins) roster.add(entry.standinUserId);
  }
  const ids = new Set(actual.flatMap((participants) => [...(participants ?? roster)]));
  const players = await db.user.findMany({
    where: { id: { in: [...ids] } }, select: { id: true, name: true },
    orderBy: [{ name: "asc" }, { id: "asc" }],
  });
  return actual.map((participants, i) => ({
    gameNumber: i + 1,
    players: players.filter((player) => (participants ?? roster).has(player.id)),
    durationSecs: games[i]?.durationSecs > 0 ? games[i].durationSecs : undefined,
  }));
}
