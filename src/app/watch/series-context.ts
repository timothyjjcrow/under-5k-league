import { prisma } from "@/lib/prisma";
import { getSeasonMatches } from "@/lib/queries";
import { getActiveSeason } from "@/lib/season";
import type { TvFixture } from "@/lib/tv-guide";

type PublicMember = { id: string; name: string; captain: boolean };
export type SeriesContext = {
  home: PublicMember[]; away: PublicMember[];
  history: { wins: number; draws: number; losses: number };
};

// Only active broadcasts need rosters. Resolve those teams together and
// reuse the request-cached season results behind the TV standings. No
// availability, readiness, private lineups or registration details.
export async function seriesContext(fixtures: TvFixture[]): Promise<Record<string, SeriesContext>> {
  if (!fixtures.length) return {};
  const season = await getActiveSeason();
  if (!season) return {};
  const teamIds = [...new Set(fixtures.flatMap(f => [f.home.id, f.away.id]))];
  const [members, matches] = await Promise.all([
    prisma.teamMember.findMany({
      where: { seasonId: season.id, teamId: { in: teamIds } },
      select: { teamId: true, isCaptain: true, user: { select: { id: true, name: true } } },
      orderBy: [{ isCaptain: "desc" }, { user: { name: "asc" } }],
    }),
    getSeasonMatches(season.id),
  ]);
  const roster = new Map<string, PublicMember[]>();
  for (const m of members) {
    const team = roster.get(m.teamId) ?? [];
    team.push({ id: m.user.id, name: m.user.name, captain: m.isCaptain });
    roster.set(m.teamId, team);
  }
  const history = new Map<string, SeriesContext["history"]>();
  for (const result of matches) {
    if (result.status !== "COMPLETED" || result.forfeit || result.homeScore + result.awayScore === 0) continue;
    const { homeTeamId: home, awayTeamId: away } = result;
    for (const [left, right] of [[home, away], [away, home]]) {
      const key = left + "/" + right;
      const record = history.get(key) ?? { wins: 0, draws: 0, losses: 0 };
      if (result.homeScore === result.awayScore) record.draws++;
      else if ((result.homeScore > result.awayScore) === (left === home)) record.wins++;
      else record.losses++;
      history.set(key, record);
    }
  }
  return Object.fromEntries(fixtures.map(({ id, home, away }) => [id, {
    home: roster.get(home.id) ?? [], away: roster.get(away.id) ?? [],
    history: history.get(home.id + "/" + away.id) ?? { wins: 0, draws: 0, losses: 0 },
  }]));
}
