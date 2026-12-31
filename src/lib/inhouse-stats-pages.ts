// Inhouse games for the Stats pages' Inhouse side, the hero pages and My
// coach. League and inhouse are never added together: a page shows one or the
// other. Pure and DB-free (inhouse-stats-pages-service.ts loads the lobbies).
//
// A saved inhouse line is read through the league's own box-score rules
// (decodeGamePlayers): ten valid lines, five a side, no hero twice. A game
// that fails them counts nowhere, exactly as on the league side.

import { heroMeta, metaLines, toMetaGame, type HeroMeta } from "./hero-meta";
import type { HeroPlayerTally } from "./hero-games";
import { parseInhouseBox, type InhouseBoxPlayer } from "./inhouse-box";
import { buildLeaderTable, type LeaderCell, type LeaderTable } from "./leader-table";
import type { PlayerStat } from "./match-import";
import { assignRoles, letterFor, type GradeLetter } from "./player-grades";
import { decodeGamePlayers, trustedGamePlayers } from "./player-stats";

/** Games before an average ranks: the 5v5 ladder's own floor. */
export const INHOUSE_STATS_MIN_GAMES = 5;

export type InhouseStatLobby = {
  id: string;
  winnerTeam: number | null;
  radiantTeam: number;
  durationSecs: number | null;
  boxScore: string;
};

export type InhouseStatGame = {
  id: string;
  radiantWin: boolean;
  durationSecs: number;
  /** Trusted lines: all ten, or the game isn't here. */
  lines: PlayerStat[];
  /** The saved lines, in the same order as `lines`. */
  box: InhouseBoxPlayer[];
};

/** A finished lobby as a counted game, or null when its box score can't be. */
export function inhouseStatGame(lobby: InhouseStatLobby): InhouseStatGame | null {
  if (lobby.winnerTeam !== 1 && lobby.winnerTeam !== 2) return null;
  const box = parseInhouseBox(lobby.boxScore);
  const lines = trustedGamePlayers(decodeGamePlayers(JSON.stringify(
    box.map((line) => ({ ...line, personaname: line.name })),
  )));
  return lines.length === 0 ? null : {
    id: lobby.id,
    radiantWin: lobby.winnerTeam === lobby.radiantTeam,
    durationSecs: lobby.durationSecs ?? 0,
    lines,
    box,
  };
}

/**
 * The Leaders table for inhouse games. Impact points are the league's score;
 * an inhouse game is graded instead, so the grade takes their place.
 */
export function inhouseLeaderTable(games: readonly InhouseStatGame[]): LeaderTable {
  const table = buildLeaderTable(games, { minGames: INHOUSE_STATS_MIN_GAMES });
  const grades = new Map<string, number[]>();
  for (const game of games) {
    for (const line of game.box) {
      if (!line.userId || !line.grade) continue;
      grades.set(line.userId, [...(grades.get(line.userId) ?? []), line.grade.score]);
    }
  }
  const most = Math.max(1, ...[...grades.values()].map((scores) => scores.length));
  const floor = Math.min(INHOUSE_STATS_MIN_GAMES, most);
  const rows = table.rows.map((row) => {
    const { impact: _, ...cells } = row.cells;
    const scores = grades.get(row.id);
    if (!scores) return { ...row, cells };
    const average = scores.reduce((sum, score) => sum + score, 0) / scores.length;
    const shown = Math.round(average);
    const grade: LeaderCell = {
      value: average,
      rankValue: shown,
      label: `${shown}`,
      hint: `${letterFor(shown)} average over ${scores.length} graded ${scores.length === 1 ? "game" : "games"}`,
      sample: scores.length,
      ranked: scores.length >= floor,
    };
    return { ...row, cells: { ...cells, grade } };
  });
  const stats = table.stats.filter((stat) => stat.key !== "impact");
  return {
    rows,
    stats: grades.size === 0 ? stats : [{
      key: "grade",
      label: "Grade",
      title: "Best average grade",
      description: "The grade out of 100 each player gets after an inhouse game. Games from before grades have none.",
      unit: "average grade",
      minimum: `Min ${floor} graded ${floor === 1 ? "game" : "games"}`,
      scaleMax: 100,
    }, ...stats],
  };
}

const metaGame = (game: InhouseStatGame, known: ReadonlySet<number>) =>
  toMetaGame(game.radiantWin, metaLines(
    { players: game.lines, invalidLines: 0, malformed: false, completeRoster: true }, known,
  ));

/** Hero meta's own roll-up over inhouse games. */
export function inhouseHeroMeta(games: readonly InhouseStatGame[], known: ReadonlySet<number>): HeroMeta {
  return heroMeta(games.map((game) => metaGame(game, known)).filter((game) => game.lines.length > 0));
}

export type InhouseHeroGame = {
  id: string;
  won: boolean;
  durationSecs: number;
  userId: string | null;
  name: string | null;
  kills: number;
  deaths: number;
  assists: number;
  gpm: number | null;
  grade: { letter: GradeLetter; score: number; partial: boolean } | null;
};

/** One hero's inhouse games in the order given, and who plays it. */
export function inhouseHeroGames(heroId: number, games: readonly InhouseStatGame[], known: ReadonlySet<number>) {
  const rows: InhouseHeroGame[] = [];
  const players = new Map<string, HeroPlayerTally>();
  for (const game of games) {
    const line = game.box.find((candidate) => candidate.heroId === heroId);
    // The headline is Hero meta's row, so skip the games it skips.
    if (!line || metaGame(game, known).lines.length === 0) continue;
    const won = line.isRadiant === game.radiantWin;
    rows.push({
      id: game.id, won, durationSecs: game.durationSecs,
      userId: line.userId, name: line.name,
      kills: line.kills, deaths: line.deaths, assists: line.assists, gpm: line.gpm,
      grade: line.grade
        ? { letter: line.grade.letter, score: line.grade.score, partial: line.grade.partial } : null,
    });
    if (!line.userId) continue;
    const tally = players.get(line.userId) ?? { userId: line.userId, games: 0, wins: 0 };
    tally.games += 1;
    if (won) tally.wins += 1;
    players.set(line.userId, tally);
  }
  return {
    rows,
    players: [...players.values()].sort((a, b) =>
      b.games - a.games || b.wins - a.wins || a.userId.localeCompare(b.userId)),
  };
}

/**
 * Positions 1 to 5 in an inhouse game, which records none: cores and supports
 * by net worth (the grades' own rule), then the lane OpenDota saw them in.
 * Null where the lane is missing or two teammates would share a position, so
 * a guess never becomes a comparison.
 */
export function inhousePositions(
  lines: readonly InhouseBoxPlayer[],
  laneOf: (heroId: number) => number | null,
): (number | null)[] {
  const roles = assignRoles(lines);
  const guesses = lines.map((line, i) => {
    const lane = laneOf(line.heroId);
    if (lane === 2) return roles[i] === "core" ? 2 : null;
    if (lane !== 1 && lane !== 3) return null;
    // Lane 1 is the bottom of the map: Radiant's safe lane, Dire's off lane.
    const safe = (lane === 1) === line.isRadiant;
    return roles[i] === "core" ? (safe ? 1 : 3) : (safe ? 5 : 4);
  });
  return guesses.map((position, i) =>
    position !== null && guesses.some((other, j) =>
      j !== i && other === position && lines[j].isRadiant === lines[i].isRadiant) ? null : position);
}

export type InhousePeer = { userId: string; wins: number; losses: number };
/** Games together, or against each other, before a pairing says anything. */
export const PEER_MIN_GAMES = 5;
const PEERS_SHOWN = 3;

/**
 * Who a player wins and loses with, and against, over their finished inhouse
 * games. Ranked by wins minus losses, so 14-4 beats a lucky 5-0; a pairing
 * that breaks even is on neither side.
 */
export function inhousePeers(
  userId: string,
  games: readonly { winnerTeam: number | null; players: readonly { userId: string; team: number | null }[] }[],
) {
  const together = new Map<string, InhousePeer>();
  const against = new Map<string, InhousePeer>();
  for (const { winnerTeam, players } of games) {
    const team = players.find((p) => p.userId === userId)?.team;
    if (team == null || (winnerTeam !== 1 && winnerTeam !== 2)) continue;
    for (const other of players) {
      if (other.userId === userId || other.team == null) continue;
      const side = other.team === team ? together : against;
      const row = side.get(other.userId) ?? { userId: other.userId, wins: 0, losses: 0 };
      if (team === winnerTeam) row.wins += 1;
      else row.losses += 1;
      side.set(other.userId, row);
    }
  }
  const pick = (rows: Map<string, InhousePeer>, sign: 1 | -1) => [...rows.values()]
    .filter((r) => r.wins + r.losses >= PEER_MIN_GAMES && sign * (r.wins - r.losses) > 0)
    .sort((a, b) => sign * ((b.wins - b.losses) - (a.wins - a.losses)) ||
      (b.wins + b.losses) - (a.wins + a.losses) || a.userId.localeCompare(b.userId))
    .slice(0, PEERS_SHOWN);
  return {
    bestWith: pick(together, 1), worstWith: pick(together, -1),
    beats: pick(against, 1), losesTo: pick(against, -1),
  };
}
