import { describe, expect, it } from "vitest";
import { inhouseCoachAppearances, type CoachLobby } from "./coach-inhouse";
import type { GameStory } from "./game-story";
import { HEROES } from "./heroes";
import type { InhouseBoxPlayer } from "./inhouse-box";
import {
  inhouseHeroGames, inhouseHeroMeta, inhouseLeaderTable, inhousePeers, inhousePositions, inhouseStatGame,
  type InhouseStatGame,
} from "./inhouse-stats-pages";

const known = new Set(HEROES.map((hero) => hero.id));
const heroes = HEROES.slice(0, 10).map((hero) => hero.id);

/** Ten lines: 0-4 Radiant (team 2), 5-9 Dire (team 1), richest first. */
const box = (change: (line: InhouseBoxPlayer, i: number) => Partial<InhouseBoxPlayer> = () => ({})): InhouseBoxPlayer[] =>
  heroes.map((heroId, i) => {
    const line: InhouseBoxPlayer = {
      userId: `u${i}`, name: `Player ${i}`, team: i < 5 ? 2 : 1, isRadiant: i < 5, heroId,
      kills: 4, deaths: 2, assists: 6, netWorth: 20_000 - (i % 5) * 3_000, gpm: 600 - (i % 5) * 80, lastHits: 200,
    };
    return { ...line, ...change(line, i) };
  });
const lobby = (id: string, lines: unknown, winnerTeam: number | null = 2) =>
  ({ id, winnerTeam, radiantTeam: 2, durationSecs: 2_400, boxScore: JSON.stringify(lines) });
const games = (n: number, lines = box()) =>
  Array.from({ length: n }, (_, i) => inhouseStatGame(lobby(`g${i}`, lines))!);

describe("which inhouse games count", () => {
  it("reads the winner by side, and drops a game the league's box-score rules refuse", () => {
    expect(inhouseStatGame(lobby("a", box()))).toMatchObject({ radiantWin: true, durationSecs: 2_400 });
    expect(inhouseStatGame(lobby("a", box(), 1))!.radiantWin).toBe(false);
    expect(inhouseStatGame(lobby("a", box(), null))).toBeNull();
    expect(inhouseStatGame(lobby("a", box().slice(1)))).toBeNull();
    expect(inhouseStatGame(lobby("a", box(() => ({ heroId: heroes[0] }))))).toBeNull();
    expect(inhouseStatGame(lobby("a", []))).toBeNull();
  });
});

const graded = (score: number): Partial<InhouseBoxPlayer> => ({ grade: {
  v: 1, score, letter: "B", role: "core", game: score, hero: null, mmr: null, areas: {}, counted: [], vsMmr: null, awards: [], partial: false,
} as unknown as InhouseBoxPlayer["grade"] });

describe("inhouse leaders", () => {
  it("ranks by grade where the league has impact points, from five games", () => {
    const lines = box((_, i) => (i < 2 ? graded(i ? 60 : 80) : {}));
    const table = inhouseLeaderTable(games(6, lines));
    expect(table.stats[0]).toMatchObject({ key: "grade", minimum: "Min 5 graded games" });
    expect(table.stats.map((stat) => stat.key)).not.toContain("impact");
    expect(table.stats.find((stat) => stat.key === "killsPerGame")!.minimum).toBe("Min 5 games");
    const row = table.rows.find((r) => r.id === "u0")!;
    expect(row.cells.grade).toMatchObject({ label: "80", ranked: true, sample: 6 });
    expect(row.cells.impact).toBeUndefined();
    expect(table.rows.find((r) => r.id === "u5")!.cells.grade).toBeUndefined();
  });

  it("leaves the grade out until a game has one, and ranks nobody below the floor", () => {
    const table = inhouseLeaderTable(games(4));
    expect(table.stats.map((stat) => stat.key)).not.toContain("grade");
    expect(table.rows[0].cells.killsPerGame!.ranked).toBe(false);
  });
});

describe("inhouse heroes", () => {
  it("gives one hero's games the record Hero meta shows", () => {
    const all: InhouseStatGame[] = [...games(3), inhouseStatGame(lobby("lost", box(), 1))!];
    const row = inhouseHeroMeta(all, known).rows.find((r) => r.heroId === heroes[0])!;
    const view = inhouseHeroGames(heroes[0], all, known);
    expect(row).toMatchObject({ picks: 4, wins: 3, losses: 1 });
    expect(view.rows.map((g) => [g.id, g.won])).toEqual([["g0", true], ["g1", true], ["g2", true], ["lost", false]]);
    expect(view.players).toEqual([{ userId: "u0", games: 4, wins: 3 }]);
    expect(inhouseHeroGames(heroes[0], all, new Set([heroes[0]])).rows).toEqual([]);
  });
});

describe("inhouse positions", () => {
  // Radiant: safe, mid and off cores, then an off-lane and a safe-lane support.
  const lanes = [1, 2, 3, 3, 1, 3, 2, 1, 1, 3];
  const laneOf = (heroId: number) => lanes[heroes.indexOf(heroId)] ?? null;
  it("reads farm and lane, from each side's own point of view", () => {
    expect(inhousePositions(box(), laneOf)).toEqual([1, 2, 3, 4, 5, 1, 2, 3, 4, 5]);
  });
  it("says nothing without a lane, or when two teammates would share one", () => {
    expect(inhousePositions(box(), () => null)).toEqual(Array(10).fill(null));
    lanes[1] = 1;
    expect(inhousePositions(box(), laneOf).slice(0, 5)).toEqual([null, null, 3, 4, 5]);
    lanes[1] = 2;
  });

  it("gives My coach the position, the queue MMR and only the replay facts an inhouse saves", () => {
    const story = { heroes: heroes.map((heroId, i) => ({ heroId, radiant: i < 5, lane: lanes[i], gold10: 4_000 + i })) } as unknown as GameStory;
    const row: CoachLobby = {
      ...lobby("a", box((_, i) => (i ? {} : { obsPlaced: 3, senPlaced: 2, wardsKilled: 4, stuns: 12, deadSeconds: 90 }))),
      dotaMatchId: "8800000001", radiantScore: 20, direScore: 20, startTime: 1_800_000_000,
      players: [{ userId: "u0", mmr: 3_100 }, { userId: "u1", mmr: 0 }],
    };
    const [me, other] = inhouseCoachAppearances(row, story);
    expect(me).toMatchObject({ position: 1, positionSource: "played", mmr: 3_100, won: true, teamKills: 20, href: "/inhouse/history?game=a#result-a" });
    expect(me.replay).toMatchObject({ gold10: 4_000, observerWards: 3, dewards: null, lastHits10: null });
    expect(other).toMatchObject({ mmr: null, replay: null });
    expect(inhouseCoachAppearances(row, null)[0]).toMatchObject({ position: null, positionSource: null });
  });
});

describe("inhouse teammates and opponents", () => {
  const played = (n: number, winnerTeam: number | null, mate: string, foe: string) => Array.from({ length: n }, () => ({
    winnerTeam, players: [{ userId: "me", team: 1 }, { userId: mate, team: 1 }, { userId: foe, team: 2 }, { userId: "bench", team: null }],
  }));
  it("ranks by the gap between wins and losses, from five games, on the side it belongs to", () => {
    const view = inhousePeers("me", [
      ...played(14, 1, "steady", "easy"), ...played(4, 2, "steady", "easy"),
      ...played(5, 1, "lucky", "x"), ...played(6, 2, "cursed", "nemesis"), ...played(4, 1, "new", "y"),
      ...played(3, 1, "even", "z"), ...played(3, 2, "even", "z"), ...played(9, null, "void", "void2"),
    ]);
    expect(view.bestWith).toEqual([{ userId: "steady", wins: 14, losses: 4 }, { userId: "lucky", wins: 5, losses: 0 }]);
    expect(view.worstWith).toEqual([{ userId: "cursed", wins: 0, losses: 6 }]);
    expect(view.beats.map((r) => r.userId)).toEqual(["easy", "x"]);
    expect(view.losesTo).toEqual([{ userId: "nemesis", wins: 0, losses: 6 }]);
  });
});
