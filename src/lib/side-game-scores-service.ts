import type { Season } from "@prisma/client";
import { getSeasonGameScores } from "./cached-queries";
import { fantasyStandings, pointsByPlayer } from "./fantasy";
import { decodeGamePlayers, trustedGamePlayers } from "./player-stats";
import { postAuctionWorkOpen } from "./league-lifecycle";
import { partitionPickemMatches, pickemStandings } from "./pickem";
import { prisma } from "./prisma";
import { fantasyScoreLine, pickemScoreLine } from "./side-game-scores";

/** The viewer's Pick'em line, for the Fantasy page's bar. */
export async function loadPickemScoreLine(season: Season, viewerId: string | null, draftStatus?: string | null) {
  const [matches, predictions] = await Promise.all([
    prisma.match.findMany({
      where: { seasonId: season.id },
      select: { id: true, status: true, winnerTeamId: true, scheduledAt: true, completedAt: true },
    }),
    viewerId
      ? prisma.prediction.findMany({
          where: { match: { seasonId: season.id } },
          select: { userId: true, matchId: true, pickedTeamId: true },
        })
      : [],
  ]);
  const canPlay = season.isActive && postAuctionWorkOpen(season.status, draftStatus);
  const open = canPlay ? partitionPickemMatches(matches).open : [];
  const picked = new Set(predictions.filter((p) => p.userId === viewerId).map((p) => p.matchId));
  return pickemScoreLine({
    signedIn: !!viewerId,
    open: open.length,
    unpicked: open.filter((match) => !picked.has(match.id)).length,
    mine: pickemStandings(predictions, matches).find((row) => row.userId === viewerId) ?? null,
  });
}

/** The viewer's Fantasy line, for the Pick'em page's bar. */
export async function loadFantasyScoreLine(season: Season, viewerId: string | null, draftStatus?: string | null) {
  const [mine, gameCount] = await Promise.all([
    viewerId
      ? prisma.fantasyRoster.findUnique({
          where: { seasonId_userId: { seasonId: season.id, userId: viewerId } },
          select: { id: true },
        })
      : null,
    prisma.game.count({ where: { match: { seasonId: season.id } } }),
  ]);
  // The page's own lock rule. Other managers' fives stay unread until it.
  const locked = !season.isActive || !postAuctionWorkOpen(season.status, draftStatus) ||
    season.fantasyLockedAt != null || gameCount > 0;
  if (!locked || !mine) return fantasyScoreLine({ locked, entered: !!mine, mine: null });
  const [rosters, games] = await Promise.all([
    prisma.fantasyRoster.findMany({
      where: { seasonId: season.id },
      select: { userId: true, picks: { select: { userId: true } } },
    }),
    getSeasonGameScores(season.id),
  ]);
  const standings = fantasyStandings(
    rosters.map((r) => ({ managerId: r.userId, pickUserIds: r.picks.map((p) => p.userId) })),
    pointsByPlayer(games.map((g) => ({
      radiantWin: g.radiantWin,
      players: trustedGamePlayers(decodeGamePlayers(g.players)),
    }))),
  );
  return fantasyScoreLine({
    locked, entered: true, mine: standings.find((row) => row.managerId === viewerId) ?? null,
  });
}
