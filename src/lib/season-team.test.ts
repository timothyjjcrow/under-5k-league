import { describe, expect, it } from "vitest";
import type { StoryHero } from "./game-story";
import type { PlayerStat } from "./match-import";
import { bestDraftBuys, playedPositions, teamOfTheSeason, type SeasonTeamGame } from "./season-team";

const hero = (heroId: number, radiant: boolean, lane: number | null, gold10: number | null): StoryHero =>
  ({ heroId, radiant, lane, gold10, multi: 0, streak: 0, observers: 0, sentries: 0, dewards: 0, stacks: 0 });
/** Heroes 1-5 on Radiant and 6-10 on Dire, each side in positions 1 to 5. */
const lanes = [
  hero(1, true, 1, 4000), hero(2, true, 2, 4500), hero(3, true, 3, 3500), hero(4, true, 3, 2000), hero(5, true, 1, 1500),
  hero(6, false, 3, 4000), hero(7, false, 2, 4500), hero(8, false, 1, 3500), hero(9, false, null, 2000), hero(10, false, 3, 1500),
];
/** `kills` sets who scores: everything else is equal, and nobody dies. */
const line = (n: number, kills: number, userId: string | null = `u${n}`) =>
  ({ userId, heroId: n, isRadiant: n <= 5, kills, deaths: 0, assists: 0, netWorth: 0, gpm: 0, xpm: 0, lastHits: 0 }) as unknown as PlayerStat;
const game = (kills: number[], over: Partial<SeasonTeamGame> = {}): SeasonTeamGame =>
  ({ radiantWin: true, lines: kills.map((k, i) => line(i + 1, k)), story: { heroes: lanes }, ...over });
const none = new Map<string, string>();

describe("playedPositions", () => {
  it("reads both sides, whose safe lanes are opposite, and a roamer as soft support", () => {
    expect([...playedPositions({ heroes: lanes })].sort((a, b) => a[0] - b[0]).map(([, position]) => position).join(""))
      .toBe("1234512345");
  });
  it("names nobody on a side it can't settle, and still reads the other", () => {
    const trilane = lanes.map((h) => (h.heroId === 3 ? { ...h, lane: 1 } : h));
    expect([...playedPositions({ heroes: trilane }).keys()].sort((a, b) => a - b)).toEqual([6, 7, 8, 9, 10]);
    const noGold = lanes.map((h) => ({ ...h, gold10: null }));
    expect(playedPositions({ heroes: noGold }).size).toBe(0);
    expect(playedPositions(null).size).toBe(0);
  });
});

describe("teamOfTheSeason", () => {
  it("takes the best at each position, in position order", () => {
    // Dire's players out-kill Radiant's by more than a win is worth.
    const team = teamOfTheSeason([game([1, 1, 1, 1, 1, 30, 1, 30, 1, 30])], none);
    expect(team.map((row) => [row.position, row.userId])).toEqual([["1", "u6"], ["2", "u2"], ["3", "u8"], ["4", "u4"], ["5", "u10"]]);
  });
  it("needs half the most games anyone played", () => {
    const three = [0, 1, 2].map(() => game([1, 1, 1, 1, 1, 1, 1, 1, 1, 1]));
    const cameo = { ...game([1, 1, 1, 1, 1, 1, 1, 1, 1, 1]), lines: [line(1, 90, "guest"), ...three[0].lines.slice(1)] };
    expect(teamOfTheSeason([...three, cameo], none).find((row) => row.position === "1")?.userId).toBe("u1");
  });
  it("falls back on a signup that named one position, never on one that named several", () => {
    // Radiant can't be settled, so its players have only their signups.
    const direOnly = { heroes: lanes.map((h) => (h.heroId === 3 ? { ...h, lane: 1 } : h)) };
    const half = [game([90, 50, 1, 1, 1, 1, 1, 1, 1, 1], { story: direOnly })];
    const mid = (roles: [string, string][]) => teamOfTheSeason(half, new Map(roles)).find((row) => row.position === "2")?.userId;
    expect(mid([["u1", "2,3"], ["u2", "2"]])).toBe("u2");
    expect(mid([["u1", "2"], ["u2", "2"]])).toBe("u1");
    expect(mid([["u1", "2,3"]])).toBe("u7");
    expect(teamOfTheSeason([], none)).toEqual([]);
  });
  it("names nobody until half the games have lanes", () => {
    const even = [1, 1, 1, 1, 1, 1, 1, 1, 1, 1], bare = game(even, { story: null });
    const signups = new Map([["u1", "1"], ["u2", "2"]]);
    expect(teamOfTheSeason([game(even), bare, bare], signups)).toEqual([]);
    expect(teamOfTheSeason([game(even), bare], signups)).toHaveLength(5);
  });
});

describe("bestDraftBuys", () => {
  const season = [game([20, 10, 5, 4, 3, 2, 1, 1, 1, 1])];
  it("ranks by places played above the price", () => {
    const buys = bestDraftBuys(season, [
      { userId: "u1", price: 1 }, { userId: "u2", price: 50 }, { userId: "u3", price: 40 }, { userId: "u4", price: 2 },
    ]);
    expect(buys.map((buy) => [buy.userId, buy.playRank, buy.priceRank])).toEqual([["u1", 1, 4]]);
  });
  it("gives equal prices one place, and leaves out captains and free signings", () => {
    const buys = bestDraftBuys(season, [{ userId: "u1", price: 3 }, { userId: "u2", price: 3 }, { userId: "u5", price: 90 }, { userId: "u3", price: 0 }]);
    expect(buys).toMatchObject([{ userId: "u1", playRank: 1, priceRank: 2, price: 3 }]);
  });
  it("stops at the limit and has nothing to say when price matched play", () => {
    expect(bestDraftBuys(season, [{ userId: "u1", price: 9 }, { userId: "u2", price: 8 }])).toEqual([]);
    expect(bestDraftBuys([], [{ userId: "u1", price: 9 }])).toEqual([]);
  });
});
