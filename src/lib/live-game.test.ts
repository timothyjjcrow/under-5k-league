import { describe, expect, it } from "vitest";
import {
  goldLeadText, homeIsRadiant, keepGoldSample, LIVE_GOLD_DELAY_SECONDS, liveClock, liveGameView, readLiveGames,
  type GoldSample, type LiveFixture, type ValveLiveGame,
} from "./live-game";

const player = (n: number, worth: number) => ({
  account_id: n, hero_id: n, kills: n, death: 2, assists: 3, net_worth: worth, item0: 1, position_x: 5,
});
/** Accounts 1-5 on Radiant, 6-10 on Dire; Radiant is `lead` ahead. */
const valve = (clock: number, lead = 0, over: object = {}) => ({
  match_id: 9183719858, league_id: 77,
  players: [
    ...[1, 2, 3, 4, 5].map((n) => ({ account_id: n, team: 0, hero_id: n })),
    ...[6, 7, 8, 9, 10].map((n) => ({ account_id: n, team: 1, hero_id: n })),
    { account_id: 99, team: 4, hero_id: 0 },
  ],
  scoreboard: {
    duration: clock + 0.4,
    radiant: { score: 14, players: [1, 2, 3, 4, 5].map((n) => player(n, n === 1 ? 1000 + lead : 1000)) },
    dire: { score: 9, players: [6, 7, 8, 9, 10].map((n) => player(n, 1000)) },
  },
  ...over,
});
const read = (...args: Parameters<typeof valve>): ValveLiveGame =>
  readLiveGames({ result: { games: [valve(...args)] } }, 77)![0];
const team = (...ids: number[]) => new Map(ids.map((id) => [id, `P${id}`]));
const homeDire: LiveFixture = { matchId: "m", home: team(6, 7, 8, 9, 10), away: team(1, 2, 3, 4, 5) };

describe("readLiveGames", () => {
  it("keeps only our league's games and leaves out watchers", () => {
    const body = { result: { games: [valve(60), valve(60, 0, { league_id: 5 })] } };
    const games = readLiveGames(body, 77)!;
    expect(games).toHaveLength(1);
    expect(games[0]).toMatchObject({ dotaMatchId: "9183719858", clock: 60, radiant: { kills: 14 }, dire: { kills: 9 } });
    expect(games[0].seats).toHaveLength(10);
  });
  it("tells an answer with no games from one that isn't an answer", () => {
    expect(readLiveGames({ result: { games: [] } }, 77)).toEqual([]);
    for (const bad of [null, "x", {}, { result: {} }, { result: { games: null } }]) expect(readLiveGames(bad, 77)).toBeNull();
  });
  it("reads a lobby with no scoreboard yet as drafting", () => {
    const game = read(0, 0, { scoreboard: undefined });
    expect(liveGameView(game, homeDire, [])).toMatchObject({ drafting: true, gold: null });
    expect(liveClock({ clock: 0, drafting: true })).toBe("Drafting");
  });
});

describe("homeIsRadiant", () => {
  it("finds the sides from three known players each", () => {
    expect(homeIsRadiant(read(60), homeDire)).toBe(false);
    expect(homeIsRadiant(read(60), { matchId: "m", home: team(1, 2, 3), away: team(8, 9, 10) })).toBe(true);
  });
  it("claims no game that isn't this series", () => {
    expect(homeIsRadiant(read(60), { matchId: "m", home: team(1, 2), away: team(6, 7, 8) })).toBeNull();
    expect(homeIsRadiant(read(60), { matchId: "m", home: team(1, 2, 3), away: team(20, 21, 22) })).toBeNull();
  });
});

describe("the gold lead", () => {
  const samplesTo = (clocks: number[]) =>
    clocks.reduce<GoldSample[]>((kept, clock) => keepGoldSample(kept, read(clock, clock * 10)), []);

  it("is never younger than the delay, and turns to home's side", () => {
    const clocks = [300, 330, 360, 390, 420, 450, 480, 510, 540];
    for (const [i, clock] of clocks.entries()) {
      const view = liveGameView(read(clock, clock * 10), homeDire, samplesTo(clocks.slice(0, i + 1)))!;
      if (clock < 300 + LIVE_GOLD_DELAY_SECONDS) expect(view.gold).toBeNull();
      else expect(view.gold).toEqual({ clock: clock - LIVE_GOLD_DELAY_SECONDS, homeLead: -(clock - LIVE_GOLD_DELAY_SECONDS) * 10 });
    }
  });
  it("keeps no more readings than the delay needs, and forgets a clock that went back", () => {
    expect(samplesTo([10, 40, 70, 100, 130, 160, 190, 220, 250, 280]).map((s) => s.clock)).toEqual([100, 130, 160, 190, 220, 250, 280]);
    expect(samplesTo([300, 330, 20]).map((s) => s.clock)).toEqual([20]);
  });
  it("says nothing with a player missing from the board", () => {
    const game = read(600);
    expect(keepGoldSample([], { ...game, dire: { ...game.dire, players: game.dire.players.slice(1) } })).toEqual([]);
  });
  it("reads as a rounded lead, and nothing when it is level", () => {
    expect(goldLeadText({ clock: 840, homeLead: -3240 })).toEqual({ home: false, text: "+3.2k gold at 14:00" });
    expect(goldLeadText({ clock: 840, homeLead: 60 })).toBeNull();
    expect(goldLeadText(null)).toBeNull();
  });
});

it("sends a page no gold, items or places but the old lead", () => {
  const view = liveGameView(read(600, 4000), homeDire, [])!;
  expect(view.home.players[0]).toEqual({ name: "P6", heroId: 6, kills: 6, deaths: 2, assists: 3 });
  expect(JSON.stringify(view)).not.toMatch(/worth|item|position|account/i);
});
