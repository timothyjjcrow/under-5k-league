import { careersFromFacts } from "@/lib/appearance-careers";
import { getCareerFacts } from "@/lib/cached-queries";
import { prisma } from "@/lib/prisma";

/**
 * Who played for each champion in its championship season, by season id.
 * Recorded appearances, never today's roster: a substitute who played is
 * named, and a title with no box scores names nobody.
 */
export async function titleContributors(
  titles: readonly { seasonId: string; teamId: string }[],
): Promise<Map<string, { id: string; name: string }[]>> {
  const bySeason = new Map<string, { id: string; name: string }[]>();
  if (titles.length === 0) return bySeason;
  const [facts, matches] = await Promise.all([
    getCareerFacts(),
    prisma.match.findMany({
      where: { seasonId: { in: titles.map((title) => title.seasonId) } },
      select: {
        id: true, seasonId: true, status: true, winnerTeamId: true,
        homeTeamId: true, awayTeamId: true,
      },
    }),
  ]);
  const winners = careersFromFacts(facts.appearances, matches, titles).rows
    .filter((row) => row.championshipContribution);
  const users = await prisma.user.findMany({
    where: { id: { in: [...new Set(winners.map((row) => row.userId))] } },
    select: { id: true, name: true },
  });
  const userOf = new Map(users.map((user) => [user.id, user]));
  for (const row of winners) {
    const user = userOf.get(row.userId);
    if (user) bySeason.set(row.seasonId, [...(bySeason.get(row.seasonId) ?? []), user]);
  }
  return bySeason;
}
