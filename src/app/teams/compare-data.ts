import { computeStandings, type MatchLike } from "@/lib/standings";
import type { StandingsSection } from "@/lib/season-groups";

type Result = MatchLike & { id: string; week: number };

export type ComparisonTeam = {
  id: string;
  name: string;
  logoUrl: string | null;
  place: string | null;
  mmr: number;
  withdrawn: boolean;
  opponentId?: string;
};

export type WeeklyRecord = {
  week: number;
  points: number;
  wins: number;
  draws: number;
  losses: number;
  gameDiff: number;
  series: { id: string; opponent: string; score: string; forfeit: boolean }[];
};

/** Weeks are the official fixture weeks, even after a postponement. Compare
 * cumulative points within each table, never mix playoff or tiebreaker games
 * into the regular season. Only send public totals and result links. */
export function weeklyRecords(
  groups: Pick<StandingsSection, "standings">[],
  matches: Result[],
) {
  const results = matches.filter(m => m.status === "COMPLETED" && m.phase === "REGULAR");
  const weeks = [...new Set(results.map(m => m.week))].sort((a, b) => a - b);
  const records = new Map<string, WeeklyRecord[]>();
  for (const group of groups) {
    const ids = group.standings.map(team => team.teamId);
    const mine = results.filter(m => ids.includes(m.homeTeamId) && ids.includes(m.awayTeamId));
    for (const id of ids) records.set(id, []);
    for (const week of weeks) {
      const throughWeek = computeStandings(ids, mine.filter(m => m.week <= week));
      const fixtures = mine.filter(m => m.week === week);
      for (const { teamId, points, wins, draws, losses, gameDiff } of throughWeek) {
        const series = fixtures.flatMap(m => {
          const home = teamId === m.homeTeamId;
          if (!home && teamId !== m.awayTeamId) return [];
          return [{
            id: m.id,
            opponent: home ? m.awayTeamId : m.homeTeamId,
            score: home ? `${m.homeScore}–${m.awayScore}` : `${m.awayScore}–${m.homeScore}`,
            forfeit: !!m.forfeit,
          }];
        });
        records.get(teamId)!.push({ week, points, wins, draws, losses, gameDiff, series });
      }
    }
  }
  return records;
}

/** Compare to the same table the team plays in. Each club counts once,
 * including teams on a bye. The mean is descriptive, never a playoff cutoff. */
export function teamProgress(
  id: string,
  sections: Pick<StandingsSection, "standings" | "title">[],
  matches: Result[],
) {
  const section = sections.find(s => s.standings.some(t => t.teamId === id));
  if (!section || section.standings.length < 2) return null;
  const members = new Set(section.standings.map(t => t.teamId));
  const records = weeklyRecords([section], matches.filter(m =>
    members.has(m.homeTeamId) && members.has(m.awayTeamId),
  ));
  const weeks = records.get(id);
  if (!weeks?.some(w => w.series.length)) return null;
  return {
    weeks,
    benchmark: {
      id: "table-mean",
      name: (section.title ?? "League") + " average",
      weeks: weeks.map(({ week }, i) => ({
        week,
        points: [...records.values()].reduce((sum, rows) => sum + rows[i].points, 0) / records.size,
      })),
    },
  };
}

export function selectPair<T extends { id: string; opponentId?: string }>(
  teams: T[], first: string | null, second: string | null, preferred: string[] = [],
) {
  const favorites = preferred.map(id => teams.find(t => t.id === id));
  const priority = [...favorites, ...teams];
  const left = teams.find(t => t.id === first) ?? priority.find(t => t && t.id !== second);
  const right = teams.find(t => t.id === second && t !== left)
    ?? favorites.find(t => t && t !== left)
    ?? teams.find(t => t.id === left?.opponentId && t !== left)
    ?? teams.find(t => t !== left);
  return left && right ? [left, right] as const : null;
}

export function comparisonPath(first = "auto", second?: string, week?: number) {
  const params = new URLSearchParams({ compare: first });
  if (second) params.set("against", second);
  if (week != null) params.set("compareWeek", String(week));
  return "/teams?" + params + "#compare-teams";
}
