import { buildCalendar } from "@/lib/ics";
import { LEAGUE_CONFIG } from "@/lib/league-config";
import { seriesEstimateMinutes } from "@/lib/series-lengths";
import { resolveSiteUrl } from "@/lib/site-url";
import type { MatchPageGame, MatchPageMatch } from "./load";

/** In a partial series the import order need not be the actual game number. */
export function boxScoreLabel(index: number, count: number, partial: boolean) {
  if (!partial) return `Game ${index + 1}`;
  return count === 1 ? "Imported game" : `Imported game ${index + 1} of ${count}`;
}

// Use the same event identity and revision as the subscription feed.
export function matchCalendar(
  match: Pick<MatchPageMatch, "id" | "createdAt" | "scheduleRevision" | "bestOf" | "scheduledAt">,
  roundLabel: string,
  home: string,
  away: string,
  season: string,
) {
  if (!match.scheduledAt) return null;
  const summary = `${roundLabel}: ${home} vs ${away}`;
  const file = buildCalendar(summary, [{
    uid: `${match.id}@${LEAGUE_CONFIG.calendarUidHost}`,
    stamp: match.createdAt,
    sequence: match.scheduleRevision,
    start: match.scheduledAt,
    durationMinutes: seriesEstimateMinutes(match.bestOf),
    summary,
    description: `${season} · best of ${match.bestOf}`,
    url: `${resolveSiteUrl()}/matches/${match.id}`,
  }]);
  return `data:text/calendar;charset=utf-8,${encodeURIComponent(file)}`;
}

type SeriesPlayer = {
  userId: string;
  wins: number;
  losses: number;
  kills: number;
  deaths: number;
  assists: number;
};

type GameLines = Pick<MatchPageGame,
  "radiantTeamId" | "direTeamId" | "radiantWin" | "parsed" | "completeRoster"
>;

export function teamNetWorth(game: Pick<GameLines, "parsed" | "completeRoster">) {
  if (!game.completeRoster) return null;
  let radiant = 0;
  let dire = 0;
  for (const line of game.parsed) {
    if (line.netWorth == null) return null;
    if (line.isRadiant) radiant += line.netWorth;
    else dire += line.netWorth;
  }
  return { radiant, dire };
}

/** Team sides can swap every game. Keep separate lines for a player who
 * stood in on different teams, and never merge unknown people by name. */
export function seriesPlayers(games: GameLines[], teamId: string, known: Map<string, string>) {
  // A series total would be misleading if it covered only some games.
  if (games.some((g) => !g.completeRoster)) return [];
  const totals = new Map<string, SeriesPlayer>();
  for (const game of games) {
    for (const line of game.parsed) {
      const id = line.userId;
      if (!id || !known.has(id)) continue;
      if ((line.isRadiant ? game.radiantTeamId : game.direTeamId) !== teamId) continue;
      const row = totals.get(id) ?? {
        userId: id,
        wins: 0, losses: 0,
        kills: 0, deaths: 0, assists: 0,
      };
      if (line.isRadiant === game.radiantWin) row.wins++;
      else row.losses++;
      row.kills += line.kills;
      row.deaths += line.deaths;
      row.assists += line.assists;
      totals.set(id, row);
    }
  }
  return [...totals.values()].sort((a, b) =>
    b.kills + b.assists - a.kills - a.assists || a.deaths - b.deaths,
  );
}

/** Missing game clocks and a 0–0 placeholder aren't useful stats. */
export function gameDuration(seconds: number) {
  return seconds > 0
    ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`
    : null;
}
