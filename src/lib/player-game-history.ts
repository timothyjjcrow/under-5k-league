import type { Prisma, Season } from "@prisma/client";
import { cache } from "react";
import { fetchGamesForPlayers } from "./game-participants";
import { prisma } from "./prisma";

// Metadata and the page share the same indexed/fallback read within a render.
// No viewer state or long-lived result cache is involved.
export const getPlayerGameFacts = cache((userId: string) => fetchGamesForPlayers([userId]));

const team = { select: { id: true, name: true, logoUrl: true } } as const;
const profileMatch = {
  id: true, seasonId: true, week: true, phase: true, status: true,
  bracketSlot: true, scheduledAt: true, bestOf: true, forfeit: true,
  homeTeamId: true, awayTeamId: true, homeScore: true, awayScore: true, winnerTeamId: true,
  homeTeam: team, awayTeam: team,
  season: { select: { id: true, name: true, createdAt: true } },
} as const;
type ProfileMatch = Prisma.MatchGetPayload<{ select: typeof profileMatch }>;

/** The standings already need this season's teams and fixtures. Attach them to
 * the participant reader's trusted games, fetching only missing fixture headers. */
export async function loadProfileFixtures(
  userId: string,
  season: Pick<Season, "id" | "name" | "createdAt"> | null,
) {
  const [seasonTeams, seasonMatches, facts] = await Promise.all([
    season ? prisma.team.findMany({ where: { seasonId: season.id } }) : [],
    season ? prisma.match.findMany({ where: { seasonId: season.id } }) : [],
    getPlayerGameFacts(userId),
  ]);
  const missing = new Set(facts.map(game => game.matchId));
  const fixtures = new Map<string, ProfileMatch>();
  if (season && missing.size) {
    const teams = new Map(seasonTeams.map(t => [t.id, t]));
    for (const match of seasonMatches) {
      if (!missing.has(match.id)) continue;
      const homeTeam = teams.get(match.homeTeamId);
      const awayTeam = teams.get(match.awayTeamId);
      if (!homeTeam || !awayTeam) continue;
      fixtures.set(match.id, { ...match, homeTeam, awayTeam, season });
      missing.delete(match.id);
    }
  }
  if (missing.size) {
    const matches = await prisma.match.findMany({
      where: { id: { in: [...missing] } },
      select: profileMatch,
    });
    for (const match of matches) fixtures.set(match.id, match);
  }
  // Keep the reader's newest-first order. A concurrent deletion can remove
  // a fixture between the game and match reads.
  const games = facts.flatMap(game => {
    const match = fixtures.get(game.matchId);
    return match ? [{ ...game, match }] : [];
  });
  return { seasonTeams, seasonMatches, games };
}
