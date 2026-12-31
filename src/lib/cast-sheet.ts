import { comeback, type GameStory } from "./game-story";
import { compareSeriesOrder, resultFor, type SeriesOrderMatch } from "./team-matches";

/**
 * The caster sheet's talking points: short true sentences about the two teams
 * in one match, each from stored results. A line appears only when it is worth
 * saying on air, so most matches get a handful.
 */

export type CastTeam = { id: string; name: string };
export type CastPlayer = { userId: string; name: string; teamId: string };
export type CastMatch = SeriesOrderMatch & { homeScore: number; awayScore: number };
export type CastGame = {
  matchId: string;
  radiantTeamId: string | null;
  direTeamId: string | null;
  radiantWin: boolean;
  lines: { userId: string | null; heroId: number; isRadiant: boolean }[];
  story: GameStory | null;
};
/** An earlier season's seat on a team. */
export type PastSeat = { userId: string; teamId: string; teamName: string; seasonName: string };

const RUN = 2;
/** A comeback smaller than this is an ordinary game. */
const COMEBACK = 5_000;
const thousands = (gold: number) => `${(gold / 1_000).toFixed(1)}k`;

/** Consecutive series with this result, up to the latest one played. */
function runOf(result: "W" | "L", teamId: string, ordered: readonly CastMatch[]): number {
  let run = 0;
  for (const m of [...ordered].reverse()) {
    if (resultFor(teamId, m) !== result) break;
    run++;
  }
  return run;
}

export function castStorylines({ teams, players, matches, games, pastSeats, heroName }: {
  /** Home, then away. */
  teams: readonly [CastTeam, CastTeam];
  /** Everyone expected to play, standins included. */
  players: readonly CastPlayer[];
  /** The season's matches; only finished ones count. */
  matches: readonly CastMatch[];
  /** Both teams' games this season. */
  games: readonly CastGame[];
  pastSeats: readonly PastSeat[];
  heroName: (heroId: number) => string;
}): string[] {
  const lines: string[] = [];
  const done = matches.filter((m) => m.status === "COMPLETED").sort(compareSeriesOrder);
  const [home, away] = teams;

  for (const m of done.filter((m) => [m.homeTeamId, m.awayTeamId].includes(home.id) && [m.homeTeamId, m.awayTeamId].includes(away.id))) {
    const [a, b] = m.homeTeamId === home.id ? [m.homeScore, m.awayScore] : [m.awayScore, m.homeScore];
    lines.push(m.winnerTeamId === null
      ? `They drew ${a}–${b} in week ${m.week}.`
      : m.winnerTeamId === home.id
        ? `${home.name} beat ${away.name} ${a}–${b} in week ${m.week}.`
        : `${away.name} beat ${home.name} ${b}–${a} in week ${m.week}.`);
  }

  for (const team of teams) {
    const mine = done.filter((m) => m.homeTeamId === team.id || m.awayTeamId === team.id);
    const wins = runOf("W", team.id, mine);
    const losses = runOf("L", team.id, mine);
    if (wins >= RUN) lines.push(`${team.name} have won their last ${wins} series.`);
    if (losses >= RUN) lines.push(`${team.name} have lost their last ${losses} series.`);
  }

  // People who shared a team in an earlier season and now face each other.
  const byOldTeam = new Map<string, PastSeat[]>();
  for (const seat of pastSeats) byOldTeam.set(seat.teamId, [...(byOldTeam.get(seat.teamId) ?? []), seat]);
  const playerOf = new Map(players.map((p) => [p.userId, p]));
  for (const seats of byOldTeam.values()) {
    const back = seats.flatMap((seat) => playerOf.get(seat.userId) ?? []);
    const on = (teamId: string) => back.filter((p) => p.teamId === teamId).map((p) => p.name);
    const [h, a] = [on(home.id), on(away.id)];
    if (h.length && a.length) {
      lines.push(`${names([...h, ...a])} were teammates on ${seats[0].teamName} in ${seats[0].seasonName}, and now face each other.`);
    }
  }

  for (const team of teams) {
    let best = 0;
    for (const game of games) {
      const radiant = game.radiantTeamId === team.id ? true : game.direTeamId === team.id ? false : null;
      if (radiant === null || radiant !== game.radiantWin || !game.story) continue;
      best = Math.max(best, comeback(game.story, game.radiantWin)?.gold ?? 0);
    }
    if (best >= COMEBACK) lines.push(`${team.name} won a game this season from ${thousands(best)} gold behind.`);
  }

  for (const player of players) {
    const big = games.flatMap((game) => {
      const line = game.lines.find((l) => l.userId === player.userId);
      const hero = line && game.story?.heroes.find((h) => h.heroId === line.heroId);
      return hero && hero.multi >= 5 ? [hero.heroId] : [];
    });
    if (big.length) {
      lines.push(`${player.name} has ${big.length === 1 ? "a rampage" : `${big.length} rampages`} this season, on ${names([...new Set(big)].map(heroName))}.`);
    }
  }
  return lines;
}

/** "A", "A and B", "A, B and C". */
export function names(list: readonly string[]): string {
  return list.length < 2 ? (list[0] ?? "") : `${list.slice(0, -1).join(", ")} and ${list[list.length - 1]}`;
}
