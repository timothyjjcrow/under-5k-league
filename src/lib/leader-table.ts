// /leaders as one table: every player's season line under every stat the
// page ranks. Pure and DB-free. The page decodes the season's box scores
// once, this module decides each stat's value, its minimum and who may rank,
// and the explorer (leaders-explorer.tsx) only sorts and filters what it is
// handed.
//
// Every stat ranks what the PLAYER did (Tim's decision, 2026-09-27): no wins,
// no win rate. Kills and assists are per game with the flat
// PER_GAME_MIN_GAMES; the other averages cap their floor at the most-played
// count so they aren't empty in a season's first weeks; "Most games" stays as
// the one count.

import { careerReportCard, percentLabel } from "./benchmarks";
import { fantasyPoints } from "./fantasy";
import { killParticipationByPlayer } from "./leader-ranking";
import type { PlayerStat } from "./match-import";
import {
  PER_GAME_MIN_GAMES,
  summarizePlayerGames,
  type PlayerGameLine,
} from "./player-stats";
import { formatNetWorth } from "./utils";

/** Display order: the tiles, the table's columns and a player's stat card. */
export const LEADER_STAT_KEYS = [
  "impact",
  "kda",
  "killsPerGame",
  "assistsPerGame",
  "participation",
  "healing",
  "gpm",
  "netWorth",
  "games",
  "report",
] as const;

type LeagueStatKey = (typeof LEADER_STAT_KEYS)[number];
/** "grade" is the inhouse table's own column (inhouse-stats-pages.ts). */
export type LeaderStatKey = LeagueStatKey | "grade";

export type LeaderStat = {
  key: LeaderStatKey;
  /** The tile and column label. */
  label: string;
  /** The ranking's full name. */
  title: string;
  /** One sentence on what it measures. */
  description: string;
  /** Printed under a value: "kills / game". */
  unit: string;
  /** What a player needs to rank ("Min 3 games"); null for a plain count. */
  minimum: string | null;
  /** Fixed top of the bar's scale; unset compares to the leader. */
  scaleMax?: number;
};

export type LeaderCell = {
  value: number;
  /** The value at the precision shown, so equal labels share a rank. */
  rankValue: number;
  label: string;
  /** The line under a player's name when this stat ranks the table. */
  hint: string;
  /** Breaks equal values: the bigger sample ranks first. */
  sample: number;
  /** Meets the stat's minimum. An unranked value is shown dimmed. */
  ranked: boolean;
};

export type LeaderTableRow = {
  id: string;
  games: number;
  cells: Partial<Record<LeaderStatKey, LeaderCell>>;
  /** Most-played heroes, at most three. */
  heroes: { heroId: number; games: number; wins: number }[];
};

export type LeaderTable = {
  /** The stats with something to rank, in display order. */
  stats: LeaderStat[];
  rows: LeaderTableRow[];
};

export type LeaderGame = {
  radiantWin: boolean;
  /** The game's trusted lines (trustedGamePlayers): complete 5v5 only. */
  lines: PlayerStat[];
};

const HEROES_SHOWN = 3;
const number = new Intl.NumberFormat("en-US");
const plural = (count: number, word: string, many = `${word}s`) =>
  `${number.format(count)} ${count === 1 ? word : many}`;

/**
 * The season MVP's floor (awards.ts): half the most games anyone has played,
 * so the "MVP race" ranking names who the award would crown today.
 */
export function mvpGamesFloor(maxGames: number): number {
  return Math.max(1, Math.ceil(maxGames / 2));
}

/**
 * The floor of the average boards that follow the season: PER_GAME_MIN_GAMES,
 * capped at the most-played count so they fill in from week one.
 */
export function rateGamesFloor(maxGames: number, minGames = PER_GAME_MIN_GAMES): number {
  return Math.min(minGames, Math.max(1, maxGames));
}

export function buildLeaderTable(
  games: readonly LeaderGame[],
  /** The averages' floor; an all-time table asks for more than a season's. */
  { minGames = PER_GAME_MIN_GAMES }: { minGames?: number } = {},
): LeaderTable {
  const linesByUser = new Map<string, PlayerGameLine[]>();
  const rawByUser = new Map<string, PlayerStat[]>();
  // Summed per-game impact points in whole tenths (fantasyPoints is rounded
  // to 0.1), so equal averages compare equal, as the MVP award counts them.
  const pointsTenths = new Map<string, number>();
  for (const game of games) {
    for (const line of game.lines) {
      if (!line.userId) continue;
      const lines = linesByUser.get(line.userId) ?? [];
      lines.push({
        isRadiant: line.isRadiant,
        radiantWin: game.radiantWin,
        kills: line.kills,
        deaths: line.deaths,
        assists: line.assists,
        heroId: line.heroId,
        netWorth: line.netWorth,
        gpm: line.gpm,
      });
      linesByUser.set(line.userId, lines);
      const raw = rawByUser.get(line.userId) ?? [];
      raw.push(line);
      rawByUser.set(line.userId, raw);
      pointsTenths.set(
        line.userId,
        (pointsTenths.get(line.userId) ?? 0) +
          Math.round(
            fantasyPoints(line, line.isRadiant === game.radiantWin) * 10,
          ),
      );
    }
  }

  const summaries = [...linesByUser].map(([id, lines]) => ({
    id,
    summary: summarizePlayerGames(lines),
  }));
  const maxGames = Math.max(1, ...summaries.map((row) => row.summary.games));
  const rateFloor = rateGamesFloor(maxGames, minGames);
  const mvpFloor = mvpGamesFloor(maxGames);
  const participation = killParticipationByPlayer([...games]);

  const rows: LeaderTableRow[] = summaries.map(({ id, summary }) => {
    const cells: LeaderTableRow["cells"] = {};
    const put = (key: LeaderStatKey, cell: LeaderCell) => {
      // A zero is no performance to rank (the boards never listed one).
      if (cell.value > 0) cells[key] = cell;
    };

    const tenths = pointsTenths.get(id) ?? 0;
    const impact = tenths / summary.games / 10;
    put("impact", {
      value: impact,
      rankValue: Math.round(impact * 10),
      label: impact.toFixed(1),
      hint: `${number.format(Math.round(tenths / 10))} points in ${plural(summary.games, "game")}`,
      sample: summary.games,
      ranked: summary.games >= mvpFloor,
    });
    put("kda", {
      value: summary.kda,
      rankValue: summary.kda,
      label: summary.kda.toFixed(1),
      hint: `${summary.avgKills}/${summary.avgDeaths}/${summary.avgAssists}`,
      sample: summary.games,
      ranked: summary.games >= rateFloor,
    });
    put("killsPerGame", {
      value: summary.avgKills,
      rankValue: summary.avgKills,
      label: summary.avgKills.toFixed(1),
      hint: `${plural(summary.kills, "kill")} in ${plural(summary.games, "game")}`,
      sample: summary.games,
      ranked: summary.games >= minGames,
    });
    put("assistsPerGame", {
      value: summary.avgAssists,
      rankValue: summary.avgAssists,
      label: summary.avgAssists.toFixed(1),
      hint: `${plural(summary.assists, "assist")} in ${plural(summary.games, "game")}`,
      sample: summary.games,
      ranked: summary.games >= minGames,
    });
    put("games", {
      value: summary.games,
      rankValue: summary.games,
      label: `${summary.games}`,
      // Words, not a bare "8–0": a score beside a games count read as one.
      hint: `${plural(summary.wins, "win")}, ${plural(summary.losses, "loss", "losses")}`,
      sample: summary.games,
      ranked: true,
    });
    if (summary.avgGpm != null) {
      put("gpm", {
        value: summary.avgGpm,
        rankValue: summary.avgGpm,
        label: `${summary.avgGpm}`,
        hint: plural(summary.gpmGames, "reported game"),
        sample: summary.games,
        ranked: summary.gpmGames >= rateFloor,
      });
    }
    if (summary.avgNetWorth != null) {
      put("netWorth", {
        value: summary.avgNetWorth,
        rankValue: Math.round(summary.avgNetWorth / 100),
        label: formatNetWorth(summary.avgNetWorth),
        hint: plural(summary.netWorthGames, "reported game"),
        sample: summary.games,
        ranked: summary.netWorthGames >= rateFloor,
      });
    }

    const shared = participation.get(id);
    if (shared) {
      put("participation", {
        value: shared.rate,
        rankValue: Math.round(shared.rate),
        label: `${Math.round(shared.rate)}%`,
        hint: `${number.format(shared.involved)} of ${number.format(shared.teamKills)} team kills · ${plural(shared.scoredGames, "scored game")}`,
        sample: shared.scoredGames,
        ranked: shared.scoredGames >= rateFloor,
      });
    }

    // Healing is an optional provider field: a missing value is never a zero.
    const raw = rawByUser.get(id) ?? [];
    const healing = raw.flatMap((line) =>
      line.heroHealing == null ? [] : [line.heroHealing],
    );
    if (healing.length > 0) {
      const total = healing.reduce((sum, value) => sum + value, 0);
      const average = total / healing.length;
      put("healing", {
        value: average,
        rankValue: Math.round(average),
        label: number.format(Math.round(average)),
        hint: `${number.format(Math.round(total))} total · ${plural(healing.length, "reported game")}`,
        sample: healing.length,
        ranked: healing.length >= rateFloor,
      });
    }

    const report = careerReportCard(raw);
    if (report.avgPct != null) {
      put("report", {
        value: report.avgPct,
        rankValue: Math.round(report.avgPct * 100),
        label: percentLabel(report.avgPct).replace(" percentile", ""),
        hint: `${plural(report.graded, "graded game")}${report.best ? ` · best: ${report.best.label.toLowerCase()}` : ""}`,
        sample: report.graded,
        ranked: report.graded >= rateFloor,
      });
    }

    return {
      id,
      games: summary.games,
      cells,
      heroes: summary.topHeroes.slice(0, HEROES_SHOWN),
    };
  });

  const games_ = (count: number) => plural(count, "game");
  const catalogue: Record<LeagueStatKey, LeaderStat> = {
    impact: {
      key: "impact",
      label: "Impact",
      title: "MVP race",
      description:
        "Impact points per game, the Player of the Week score. The season MVP is whoever leads this when the season ends.",
      unit: "points / game",
      minimum: `Min ${games_(mvpFloor)}: half the most anyone has played`,
    },
    kda: {
      key: "kda",
      label: "KDA",
      title: "Best KDA",
      description: "Kills plus assists for each death.",
      unit: "KDA ratio",
      minimum: `Min ${games_(rateFloor)}`,
    },
    killsPerGame: {
      key: "killsPerGame",
      label: "Kills",
      title: "Kills per game",
      description: "Enemy heroes taken down, averaged over games played.",
      unit: "kills / game",
      minimum: `Min ${games_(minGames)}`,
    },
    assistsPerGame: {
      key: "assistsPerGame",
      label: "Assists",
      title: "Assists per game",
      description: "Kills set up for teammates, averaged over games played.",
      unit: "assists / game",
      minimum: `Min ${games_(minGames)}`,
    },
    participation: {
      key: "participation",
      label: "Kill share",
      title: "Kill involvement",
      description: "The share of team kills each player scored or assisted.",
      unit: "of team kills",
      minimum: `Min ${plural(rateFloor, "scored game")}`,
      scaleMax: 100,
    },
    healing: {
      key: "healing",
      label: "Healing",
      title: "Team sustain",
      description:
        "Hero healing per reported game; box scores without it are left out.",
      unit: "healing / game",
      minimum: `Min ${plural(rateFloor, "reported game")}`,
    },
    gpm: {
      key: "gpm",
      label: "GPM",
      title: "Best avg GPM",
      description: "Gold earned per minute, averaged over reported games.",
      unit: "gold / min",
      minimum: `Min ${plural(rateFloor, "reported game")}`,
    },
    netWorth: {
      key: "netWorth",
      label: "Net worth",
      title: "Richest (avg net worth)",
      description: "Final net worth averaged over reported games.",
      unit: "avg net worth",
      minimum: `Min ${plural(rateFloor, "reported game")}`,
    },
    games: {
      key: "games",
      label: "Games",
      title: "Most games",
      description: "Players who showed up most often.",
      unit: "games played",
      minimum: null,
    },
    report: {
      key: "report",
      label: "Report card",
      title: "Best report card",
      description:
        "Each performance graded against worldwide Dota benchmarks, as an average percentile.",
      unit: "percentile",
      minimum: `Min ${plural(rateFloor, "graded game")}`,
      scaleMax: 1,
    },
  };
  // These three depend on optional data: a ranking nobody is on is left out
  // (the boards were). The rest always show, and say who qualifies.
  const optional = new Set<LeaderStatKey>(["participation", "healing", "report"]);
  const stats = LEADER_STAT_KEYS.filter(
    (key) => !optional.has(key) || rows.some((row) => row.cells[key]?.ranked),
  ).map((key) => catalogue[key]);

  return { stats, rows };
}

export type TeamLeaderGame = LeaderGame & {
  /** The team on each side; both null when the game never settled them. */
  radiantTeamId: string | null;
  direTeamId: string | null;
};

/**
 * The same table for teams: what the five players did together each game. It
 * keeps the league's rule that a ranking is play, not results, so no wins or
 * win rate (Schedule's table has those). Standins count for the team they
 * played for, because a line belongs to its side, not to a roster.
 */
export function buildTeamTable(games: readonly TeamLeaderGame[]): LeaderTable {
  type Totals = {
    games: number; kills: number; deaths: number; assists: number;
    gpm: number[]; netWorth: number[]; healing: number[];
    heroes: Map<number, { games: number; wins: number }>;
  };
  const totals = new Map<string, Totals>();
  const sum = (values: (number | null | undefined)[]) =>
    // One missing figure would make the team's total too small.
    values.length > 0 && values.every((value) => value != null)
      ? values.reduce<number>((total, value) => total + (value ?? 0), 0)
      : null;
  for (const game of games) {
    for (const [teamId, radiant] of [[game.radiantTeamId, true], [game.direTeamId, false]] as const) {
      const lines = game.lines.filter((line) => line.isRadiant === radiant);
      if (!teamId || lines.length === 0) continue;
      const row: Totals = totals.get(teamId) ?? {
        games: 0, kills: 0, deaths: 0, assists: 0,
        gpm: [], netWorth: [], healing: [], heroes: new Map(),
      };
      row.games += 1;
      for (const line of lines) {
        row.kills += line.kills;
        row.deaths += line.deaths;
        row.assists += line.assists;
        const hero = row.heroes.get(line.heroId) ?? { games: 0, wins: 0 };
        hero.games += 1;
        if (game.radiantWin === radiant) hero.wins += 1;
        row.heroes.set(line.heroId, hero);
      }
      const gpm = sum(lines.map((line) => line.gpm));
      const netWorth = sum(lines.map((line) => line.netWorth));
      const healing = sum(lines.map((line) => line.heroHealing));
      if (gpm != null) row.gpm.push(gpm);
      if (netWorth != null) row.netWorth.push(netWorth);
      if (healing != null) row.healing.push(healing);
      totals.set(teamId, row);
    }
  }

  const maxGames = Math.max(1, ...[...totals.values()].map((row) => row.games));
  const floor = rateGamesFloor(maxGames);
  const average = (values: number[]) =>
    values.reduce((total, value) => total + value, 0) / values.length;
  const rows: LeaderTableRow[] = [...totals].map(([id, row]) => {
    const cells: LeaderTableRow["cells"] = {};
    const put = (key: LeaderStatKey, value: number, label: string, hint: string, sample: number, rankValue: number) => {
      if (value > 0) {
        cells[key] = { value, rankValue, label, hint, sample, ranked: key === "games" || sample >= floor };
      }
    };
    const perGame = (count: number) => count / row.games;
    const kda = (row.kills + row.assists) / Math.max(1, row.deaths);
    put("kda", kda, kda.toFixed(1), `${perGame(row.kills).toFixed(1)}/${perGame(row.deaths).toFixed(1)}/${perGame(row.assists).toFixed(1)}`, row.games, Math.round(kda * 10));
    put("killsPerGame", perGame(row.kills), perGame(row.kills).toFixed(1), `${plural(row.kills, "kill")} in ${plural(row.games, "game")}`, row.games, Math.round(perGame(row.kills) * 10));
    put("assistsPerGame", perGame(row.assists), perGame(row.assists).toFixed(1), `${plural(row.assists, "assist")} in ${plural(row.games, "game")}`, row.games, Math.round(perGame(row.assists) * 10));
    put("games", row.games, `${row.games}`, "With complete box scores", row.games, row.games);
    if (row.gpm.length) {
      const value = Math.round(average(row.gpm));
      put("gpm", value, number.format(value), plural(row.gpm.length, "reported game"), row.gpm.length, value);
    }
    if (row.netWorth.length) {
      const value = average(row.netWorth);
      put("netWorth", value, formatNetWorth(value), plural(row.netWorth.length, "reported game"), row.netWorth.length, Math.round(value / 100));
    }
    if (row.healing.length) {
      const value = Math.round(average(row.healing));
      put("healing", value, number.format(value), plural(row.healing.length, "reported game"), row.healing.length, value);
    }
    return {
      id,
      games: row.games,
      cells,
      heroes: [...row.heroes]
        .map(([heroId, hero]) => ({ heroId, ...hero }))
        .sort((a, b) => b.games - a.games || b.wins - a.wins || a.heroId - b.heroId)
        .slice(0, HEROES_SHOWN),
    };
  });

  const minimum = `Min ${plural(floor, "game")}`;
  const catalogue: Partial<Record<LeaderStatKey, LeaderStat>> = {
    killsPerGame: { key: "killsPerGame", label: "Kills", title: "Team kills per game", description: "Enemy heroes the five took down, averaged over games played.", unit: "kills / game", minimum },
    kda: { key: "kda", label: "KDA", title: "Best team KDA", description: "The team's kills plus assists for each death.", unit: "KDA ratio", minimum },
    assistsPerGame: { key: "assistsPerGame", label: "Assists", title: "Team assists per game", description: "Every player's assists added up, averaged over games played.", unit: "assists / game", minimum },
    healing: { key: "healing", label: "Healing", title: "Team healing", description: "Hero healing by the five; box scores without it are left out.", unit: "healing / game", minimum },
    gpm: { key: "gpm", label: "GPM", title: "Team gold per minute", description: "The five players' GPM added up, averaged over reported games.", unit: "gold / min", minimum },
    netWorth: { key: "netWorth", label: "Net worth", title: "Richest team", description: "The five players' final net worth added up, averaged over reported games.", unit: "avg net worth", minimum },
    games: { key: "games", label: "Games", title: "Most games", description: "Games with a complete box score.", unit: "games played", minimum: null },
  };
  const stats = (["killsPerGame", "kda", "assistsPerGame", "healing", "gpm", "netWorth", "games"] as const)
    .filter((key) => rows.some((row) => row.cells[key]?.ranked))
    .flatMap((key) => catalogue[key] ?? []);
  return { stats, rows };
}
