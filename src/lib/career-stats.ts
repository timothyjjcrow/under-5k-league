import type { CareerRow } from "./career-data";
import { summarizePlayerGames, type HeroTally } from "./player-stats";
import { recordedAverage } from "./profile-history";
import { compareRecordChronology, leagueRecords, type PlayerRecord } from "./records";

/** Wins always belong to the profile player, including games against a rival. */
export type CareerPeer = { userId: string; games: number; wins: number };
export type CareerStats = {
  games: number;
  wins: number;
  losses: number;
  winRate: number | null;
  mvps: number;
  kills: number;
  deaths: number;
  assists: number;
  kda: number | null;
  heroes: number;
  signature: HeroTally | null;
  gpm: number | null;
  xpm: number | null;
  gpmGames: number;
  xpmGames: number;
  longestWinStreak: number | null;
  teammates: CareerPeer[];
  opponents: CareerPeer[];
};

function mostFrequent(peers: Map<string, CareerPeer>): CareerPeer[] {
  return [...peers.values()].sort(
    (a, b) => b.games - a.games || a.userId.localeCompare(b.userId),
  );
}

/** One player's trusted profileGameRows, newest game first. A season filter
 * applies before this fold so all the numbers describe the same games. */
export function careerStats(rows: readonly CareerRow[]): CareerStats {
  const summary = summarizePlayerGames(rows.map(({ game, stat }) => ({
    radiantWin: game.radiantWin,
    isRadiant: stat.isRadiant,
    kills: stat.kills,
    deaths: stat.deaths,
    assists: stat.assists,
    heroId: stat.heroId,
    gpm: stat.gpm,
  })));
  const teammates = new Map<string, CareerPeer>();
  const opponents = new Map<string, CareerPeer>();
  let mvps = 0;
  let run = 0;
  let longestWinStreak = 0;
  for (const { stat, parsed, won, mvp } of rows) {
    if (mvp) mvps++;
    run = won ? run + 1 : 0;
    longestWinStreak = Math.max(run, longestWinStreak);

    // A stand-in can play both with and against the same player in one
    // season. The box score gives the actual side even if a team id is absent.
    for (const { userId, isRadiant } of parsed) {
      if (!userId || userId === stat.userId) continue;
      const peers = isRadiant === stat.isRadiant ? teammates : opponents;
      const peer = peers.get(userId) ?? { userId, games: 0, wins: 0 };
      peer.games++;
      if (won) peer.wins++;
      peers.set(userId, peer);
    }
  }
  return {
    games: summary.games,
    wins: summary.wins,
    losses: summary.losses,
    winRate: summary.games ? summary.winRate : null,
    mvps,
    kills: summary.kills,
    deaths: summary.deaths,
    assists: summary.assists,
    kda: summary.games ? summary.kda : null,
    heroes: summary.topHeroes.length,
    signature: summary.topHeroes[0] ?? null,
    gpm: summary.avgGpm,
    xpm: recordedAverage(rows.map(({ stat }) => stat.xpm)),
    gpmGames: summary.gpmGames,
    xpmGames: rows.filter(({ stat }) => stat.xpm != null).length,
    // Undated imports count toward totals but cannot establish streaks.
    longestWinStreak: rows.every(({ game }) => game.startTime > 0) ? longestWinStreak : null,
    teammates: mostFrequent(teammates),
    opponents: mostFrequent(opponents),
  };
}

/** Reuse the book's metric rules and first-achiever tie order. Only the
 * selected player's already validated lines can earn these personal marks. */
export function careerBests(id: string, rows: readonly CareerRow[]): PlayerRecord[] {
  const games = rows
    .filter(({ stat }) => stat.userId === id)
    .sort((a, b) => compareRecordChronology(a.game, b.game))
    .map(({ game, stat }) => ({
      gameId: game.id,
      matchId: game.matchId,
      seasonId: game.match.seasonId,
      radiantWin: game.radiantWin,
      durationSecs: game.durationSecs,
      radiantScore: game.radiantScore,
      direScore: game.direScore,
      lines: [stat],
    }));
  return leagueRecords(games).players;
}
