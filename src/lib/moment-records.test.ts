import { expect, it } from "vitest";
import { momentRecords, type MomentGame } from "./moment-records";
import type { GameStory, StoryHero } from "./game-story";

const HEROES = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const line = (heroId: number, i: number) => ({
  accountId: 100 + i, personaname: `p${i}`, userId: heroId === 10 ? null : `u${heroId}`, teamId: i < 5 ? "home" : "away",
  isRadiant: i < 5, heroId, kills: 5, deaths: 5, assists: 5, netWorth: 100, gpm: 100, lastHits: 10,
});
const hero = (heroId: number, extra: Partial<StoryHero> = {}): StoryHero => ({
  heroId, radiant: heroId <= 5, multi: 0, streak: 0, lane: null, gold10: null,
  observers: 0, sentries: 0, dewards: 0, stacks: 0, ...extra,
});
const game = (id: string, startTime: number, story: Partial<GameStory>, over: Partial<MomentGame> = {}): MomentGame => ({
  id, matchId: `m-${id}`, seasonId: "s", radiantWin: true, startTime, players: JSON.stringify(HEROES.map(line)),
  story: JSON.stringify({ draft: [], gold: [0, 500], events: [], heroes: [], firstBlood: null, ...story }), ...over,
});
const row = (games: MomentGame[], key: string) => momentRecords(games).rows.find((r) => r.key === key);

it("lists every rampage, the first one first, then falls back to the top five", () => {
  const games = Array.from({ length: 7 }, (_, i) => game(`g${i}`, 100 - i, { heroes: [hero(1, { multi: 5 }), hero(2, { multi: 4 })] }));
  const marks = row(games, "multi")!.marks;
  expect(marks).toHaveLength(7);
  expect(marks[0]).toEqual({ value: "Rampage", gameId: "g6", matchId: "m-g6", seasonId: "s", userId: "u1", heroId: 1 });
  expect(row(games.slice(0, 1), "multi")!.marks.map((m) => m.value)).toEqual(["Rampage", "Ultra kill"]);
});

it("gives no record to a player with no league account", () => {
  expect(row([game("a", 1, { heroes: [hero(10, { observers: 30 })] })], "wards")).toBeUndefined();
});

it("ranks the earliest first blood and the winners' deepest deficit", () => {
  const games = [
    game("a", 1, { firstBlood: { at: 90, heroId: 1, radiant: true }, gold: [0, -9400, 100] }),
    game("b", 2, { firstBlood: { at: -20, heroId: 6, radiant: false }, gold: [0, -20000, 0] }, { radiantWin: false }),
  ];
  expect(row(games, "firstBlood")!.marks.map((m) => [m.value, m.userId])).toEqual([["-0:20", "u6"], ["1:30", "u1"]]);
  expect(row(games, "comeback")!.marks).toEqual([
    { value: "9.4k", gameId: "a", matchId: "m-a", seasonId: "s", userId: null, heroId: null },
  ]);
});

it("skips games whose replay isn't read or whose box score is incomplete", () => {
  const unread = game("a", 1, { gold: [], draft: [{ heroId: 1, radiant: true, pick: true }], heroes: [hero(1, { streak: 9 })] });
  const partial = game("b", 1, { heroes: [hero(1, { streak: 9 })] }, { players: "[]" });
  expect(momentRecords([unread, partial])).toEqual({ rows: [], games: 0 });
});
