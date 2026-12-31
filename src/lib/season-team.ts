import { fantasyPoints } from "./fantasy";
import type { GameStory } from "./game-story";
import { competitionRanks } from "./leader-ranking";
import { mvpGamesFloor } from "./leader-table";
import type { PlayerStat } from "./match-import";
import { DOTA_ROLES, parseRoles } from "./roles";

// The Team of the Season (the best player at each position) and the draft's
// best buys. Both rank by impact points per game, the season MVP's number.
// Pure: cached-queries.ts reads the season, season-team-card.tsx draws it.

export type SeasonTeamGame = {
  radiantWin: boolean;
  /** The game's trusted lines (trustedGamePlayers): complete 5v5 only. */
  lines: PlayerStat[];
  /** Its stored story, for the lanes; null when there is none yet. */
  story: Pick<GameStory, "heroes"> | null;
};

export type SeasonTeamPlayer = {
  userId: string;
  position: string;
  games: number;
  points: number;
};

export type DraftBuy = {
  userId: string;
  price: number;
  games: number;
  points: number;
  /** Place among the players bought, by price and by impact per game. */
  priceRank: number;
  playRank: number;
};

/**
 * The position each hero played, from the lanes at ten minutes: the richest
 * hero of a lane is its core (carry, mid, offlane), the others its supports
 * (hard support in the safe lane, soft support elsewhere, roaming included).
 * Empty unless the side reads as one of each, so a lane swap or a trilane
 * OpenDota can't settle names nobody.
 */
export function playedPositions(story: Pick<GameStory, "heroes"> | null): Map<number, string> {
  const played = new Map<number, string>();
  for (const radiant of [true, false]) {
    const heroes = (story?.heroes ?? []).filter((hero) => hero.radiant === radiant);
    if (heroes.length !== 5) continue;
    const safeLane = radiant ? 1 : 3;
    const found: [number, string][] = [];
    for (const lane of [1, 2, 3, null]) {
      const here = heroes.filter((hero) => hero.lane === lane).sort((a, b) => (b.gold10 ?? -1) - (a.gold10 ?? -1));
      if (lane !== null && here[0]?.gold10 == null) continue;
      here.forEach((hero, i) => found.push([hero.heroId,
        lane !== null && i === 0 ? (lane === 2 ? "2" : lane === safeLane ? "1" : "3") : lane === safeLane ? "5" : "4"]));
    }
    if (new Set(found.map(([, position]) => position)).size === 5) for (const [heroId, position] of found) played.set(heroId, position);
  }
  return played;
}

type Tally = { userId: string; games: number; tenths: number; positions: Map<string, number> };

function tallies(games: readonly SeasonTeamGame[]): Tally[] {
  const byUser = new Map<string, Tally>();
  for (const game of games) {
    const positions = playedPositions(game.story);
    for (const line of game.lines) {
      if (!line.userId) continue;
      const row = byUser.get(line.userId) ?? { userId: line.userId, games: 0, tenths: 0, positions: new Map() };
      row.games++;
      row.tenths += Math.round(fantasyPoints(line, line.isRadiant === game.radiantWin) * 10);
      const position = positions.get(line.heroId);
      if (position) row.positions.set(position, (row.positions.get(position) ?? 0) + 1);
      byUser.set(line.userId, row);
    }
  }
  return [...byUser.values()];
}

const average = (row: Tally) => row.tenths / row.games;
const shown = (row: Tally) => Math.round(average(row)) / 10;
const best = (a: Tally, b: Tally) => average(b) - average(a) || b.games - a.games || (a.userId < b.userId ? -1 : 1);

/**
 * Where someone mostly played. With no lanes stored, a signup that named one
 * position says it; one that named several says nothing.
 */
function mainPosition(row: Tally, roles: string | null | undefined): string | null {
  const [top] = [...row.positions].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  if (top) return top[0];
  const named = parseRoles(roles);
  return named.length === 1 ? named[0] : null;
}

/**
 * The best player at each position, from the season MVP's minimum of games
 * (half of what anyone has played). A position nobody qualifies for is left
 * out, and each player stands only where they mostly played. Nobody is named
 * until half the games have lanes: before that most positions come from
 * signups, which drops everyone who named several, and the best with them.
 */
export function teamOfTheSeason(games: readonly SeasonTeamGame[], rolesOf: ReadonlyMap<string, string>): SeasonTeamPlayer[] {
  const laned = games.filter((game) => playedPositions(game.story).size > 0).length;
  if (laned * 2 < games.length) return [];
  const rows = tallies(games);
  const floor = mvpGamesFloor(Math.max(0, ...rows.map((row) => row.games)));
  const ranked = rows.filter((row) => row.games >= floor).sort(best)
    .map((row) => ({ row, position: mainPosition(row, rolesOf.get(row.userId)) }));
  return DOTA_ROLES.flatMap(({ key }) => {
    const top = ranked.find(({ position }) => position === key)?.row;
    return top ? [{ userId: top.userId, position: key, games: top.games, points: shown(top) }] : [];
  });
}

/**
 * The players who beat their price: how many places higher they played than
 * they were bought. Captains weren't bought, so they don't count, and neither
 * does anyone under the MVP's minimum of games.
 */
export function bestDraftBuys(
  games: readonly SeasonTeamGame[],
  bought: readonly { userId: string; price: number }[],
  limit = 5,
): DraftBuy[] {
  const rows = tallies(games);
  const floor = mvpGamesFloor(Math.max(0, ...rows.map((row) => row.games)));
  const priceOf = new Map(bought.filter((player) => player.price > 0).map((player) => [player.userId, player.price]));
  const field = rows.filter((row) => row.games >= floor && priceOf.has(row.userId)).sort(best);
  const playRanks = competitionRanks(field.map((row) => average(row)));
  const prices = field.map((row) => priceOf.get(row.userId)!).sort((a, b) => b - a);
  const priceRanks = competitionRanks(prices);
  return field.map((row, i) => ({
    userId: row.userId, price: priceOf.get(row.userId)!, games: row.games, points: shown(row),
    playRank: playRanks[i], priceRank: priceRanks[prices.indexOf(priceOf.get(row.userId)!)],
  })).filter((buy) => buy.priceRank > buy.playRank)
    .sort((a, b) => b.priceRank - b.playRank - (a.priceRank - a.playRank) || a.playRank - b.playRank || (a.userId < b.userId ? -1 : 1))
    .slice(0, limit);
}
