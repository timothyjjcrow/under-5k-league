import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/live/route";
import { effectiveDotaAccountId } from "@/lib/dota-account";
import { LIVE_GAME_REFRESH_MS, LIVE_GAME_STALE_MS, NOTHING_LIVE } from "@/lib/live-game";
import { getLiveGames, peekLiveGames, resetLiveGamesForTests } from "@/lib/live-game-service";
import { prisma } from "@/lib/prisma";
import { makePlayer, makeSeason, makeTeam, makeUser, resetDb } from "./factories";

/** Live scores: which fixture Valve's game belongs to, and how often it is asked. */
const NOW = Date.UTC(2027, 0, 2, 22, 0);
const ask = vi.fn();
const answer = (games: unknown[]) => ask.mockImplementation(async () => Response.json({ result: { games } }));

beforeEach(async () => {
  await resetDb();
  resetLiveGamesForTests();
  ask.mockReset();
  vi.stubGlobal("fetch", ask);
  vi.stubEnv("STEAM_API_KEY", "test-key");
  vi.stubEnv("DOTA_INHOUSE_LEAGUE_ID", "88");
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.restoreAllMocks(); });

async function series(over: { dotaLeagueId?: string | null; kickoff?: number } = {}) {
  const season = await makeSeason({ status: "REGULAR_SEASON", dotaLeagueId: over.dotaLeagueId === undefined ? "77" : over.dotaLeagueId });
  const teams = [await makeTeam(season.id, "Home", 0), await makeTeam(season.id, "Away", 1)];
  const accounts: number[][] = [[], []];
  for (const [t, team] of teams.entries()) for (let i = 0; i < 5; i++) {
    const user = await makePlayer(season.id, `${team.name}${i}`, 3000);
    await prisma.teamMember.create({ data: { seasonId: season.id, teamId: team.id, userId: user.id } });
    accounts[t].push(effectiveDotaAccountId(user)!);
  }
  const match = await prisma.match.create({ data: {
    seasonId: season.id, week: 1, phase: "REGULAR", homeTeamId: teams[0].id, awayTeamId: teams[1].id,
    scheduledAt: new Date(over.kickoff ?? NOW - 20 * 60_000),
  } });
  const side = (ids: number[], score: number) => ({ score, players: ids.map((account_id, i) => ({ account_id, hero_id: i + 1, kills: 1, death: 0, assists: 2, net_worth: 1000 })) });
  /** Home plays Dire. */
  const game = (home = accounts[0]) => ({
    match_id: 9001, league_id: 77,
    players: [...accounts[1].map((account_id) => ({ account_id, team: 0 })), ...home.map((account_id) => ({ account_id, team: 1 }))],
    scoreboard: { duration: 600, radiant: side(accounts[1], 9), dire: side(home, 14) },
  });
  return { season, teams, accounts, match, game };
}

describe("getLiveGames", () => {
  it("puts Valve's game on its fixture, home side first", async () => {
    const { match, game } = await series();
    answer([game()]);
    const { games } = await getLiveGames(NOW);
    expect(Object.keys(games)).toEqual([match.id]);
    expect(games[match.id]).toMatchObject({ clock: 600, home: { kills: 14 }, away: { kills: 9 }, gold: null });
    expect(games[match.id].home.players[0].name).toBe("Home0");
    expect(peekLiveGames(NOW).games).toEqual(games);
  });

  it("names a standin playing for a side", async () => {
    const { match, game, teams, accounts } = await series();
    const standin = await makeUser("Cover");
    await prisma.standinAssignment.create({ data: { matchId: match.id, teamId: teams[0].id, standinUserId: standin.id } });
    answer([game([effectiveDotaAccountId(standin)!, ...accounts[0].slice(1)])]);
    expect((await getLiveGames(NOW)).games[match.id].home.players[0].name).toBe("Cover");
  });

  it("asks once however many people read, and again only after the interval", async () => {
    const { game } = await series();
    answer([game()]);
    await Promise.all(Array.from({ length: 20 }, () => getLiveGames(NOW)));
    await getLiveGames(NOW + LIVE_GAME_REFRESH_MS - 1);
    expect(ask).toHaveBeenCalledTimes(1);
    await getLiveGames(NOW + LIVE_GAME_REFRESH_MS);
    expect(ask).toHaveBeenCalledTimes(2);
  });

  it("asks Valve nothing with no series in its hours, no ticket or no key", async () => {
    const { match, season } = await series({ kickoff: NOW + 86_400_000 });
    expect(await getLiveGames(NOW)).toEqual(NOTHING_LIVE);
    resetLiveGamesForTests();
    await prisma.match.update({ where: { id: match.id }, data: { scheduledAt: new Date(NOW), status: "COMPLETED" } });
    expect(await getLiveGames(NOW)).toEqual(NOTHING_LIVE);
    resetLiveGamesForTests();
    await prisma.match.update({ where: { id: match.id }, data: { status: "SCHEDULED" } });
    await prisma.season.update({ where: { id: season.id }, data: { dotaLeagueId: null } });
    expect(await getLiveGames(NOW)).toEqual(NOTHING_LIVE);
    vi.stubEnv("STEAM_API_KEY", "");
    resetLiveGamesForTests();
    expect(await getLiveGames(NOW)).toEqual(NOTHING_LIVE);
    expect(ask).not.toHaveBeenCalled();
  });

  it("keeps the last score through a short outage, then drops it, and never logs the key", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { match, game } = await series();
    answer([game()]);
    await getLiveGames(NOW);
    ask.mockImplementation(async () => { throw new Error("https://x/?key=test-key"); });
    expect((await getLiveGames(NOW + LIVE_GAME_REFRESH_MS)).games).toHaveProperty(match.id);
    ask.mockImplementation(async () => new Response("no", { status: 503 }));
    expect((await getLiveGames(NOW + 2 * LIVE_GAME_REFRESH_MS)).games).toHaveProperty(match.id);
    expect(await getLiveGames(NOW + LIVE_GAME_STALE_MS + 1)).toEqual(NOTHING_LIVE);
    expect(log).not.toHaveBeenCalled();
  });

  it("clears the score once Valve answers without the game", async () => {
    const { game } = await series();
    answer([game()]);
    await getLiveGames(NOW);
    answer([]);
    expect(await getLiveGames(NOW + LIVE_GAME_REFRESH_MS)).toEqual(NOTHING_LIVE);
  });
});

it("GET /api/live answers with the games by match, uncached, and writes nothing", async () => {
  const { match, game } = await series({ kickoff: Date.now() - 60_000 });
  answer([game()]);
  const settings = await prisma.setting.count();
  const res = await GET();
  expect(res.headers.get("cache-control")).toBe("no-store");
  expect(Object.keys((await res.json()).games)).toEqual([match.id]);
  expect(await prisma.setting.count()).toBe(settings);
});

describe("inhouse games and 1v1s", () => {
  const people = (from: number, n: number) =>
    Promise.all(Array.from({ length: n }, (_, i) => makeUser(`In${from + i}`)));
  const id = (user: Parameters<typeof effectiveDotaAccountId>[0]) => effectiveDotaAccountId(user)!;
  const feed = (radiant: number[], dire: number[], over: object = {}) => {
    const side = (ids: number[], score: number) => ({
      score, players: ids.map((account_id, i) => ({ account_id, hero_id: i + 1, kills: i, death: 1, assists: 2, net_worth: 1000 })),
    });
    return {
      match_id: 9100, league_id: 88,
      players: [...radiant.map((account_id) => ({ account_id, team: 0 })), ...dire.map((account_id) => ({ account_id, team: 1 }))],
      scoreboard: { duration: 900, radiant: side(radiant, 20), dire: side(dire, 12) },
      ...over,
    };
  };
  async function lobby(status = "IN_PROGRESS") {
    const [one, two] = [await people(0, 5), await people(5, 5)];
    const row = await prisma.inhouseLobby.create({ data: {
      status, radiantTeam: 2, startedAt: new Date(NOW),
      players: { create: [...one.map((u) => ({ userId: u.id, team: 1 })), ...two.map((u) => ({ userId: u.id, team: 2 }))] },
    } });
    return { row, one, two };
  }

  it("scores a 5v5 with the side the room calls Radiant first", async () => {
    const { row, one, two } = await lobby();
    answer([feed(two.map(id), one.map(id))]);
    const { inhouse, games } = await getLiveGames(NOW);
    expect(games).toEqual({});
    expect(Object.keys(inhouse)).toEqual([row.id]);
    expect(inhouse[row.id]).toMatchObject({ clock: 900, drafting: false, kills: [20, 12], gold: null });
    expect(inhouse[row.id].players[two[3].id]).toEqual({ heroId: 4, kills: 3, deaths: 1, assists: 2 });
  });

  it("scores a 1v1 by its players, on the sides the card shows", async () => {
    const [a, b] = await people(0, 2);
    const duel = await prisma.inhouseDuel.create({ data: { status: "PLAYING", radiantUserId: a.id, direUserId: b.id, startedAt: new Date(NOW) } });
    answer([feed([id(b)], [id(a)])]);
    expect((await getLiveGames(NOW)).inhouse[duel.id]).toMatchObject({ kills: [12, 20] });
  });

  it("leaves out the other league's games on the shared ticket, and games on the season's ticket", async () => {
    await series(); // Puts the season's ticket, 77, in what is read.
    const { one, two } = await lobby();
    const strangers = (await people(20, 10)).map(id);
    answer([feed(strangers.slice(0, 5), strangers.slice(5)), feed(two.map(id), one.map(id), { league_id: 77, match_id: 9101 })]);
    expect(await getLiveGames(NOW)).toEqual(NOTHING_LIVE);
  });

  it("shows the rematch when the same ten are listed twice", async () => {
    const { row, one, two } = await lobby();
    const old = feed(two.map(id), one.map(id));
    answer([feed(two.map(id), one.map(id), { match_id: 9200, scoreboard: { duration: 0 } }), old]);
    expect((await getLiveGames(NOW)).inhouse[row.id]).toMatchObject({ drafting: true });
  });

  it("asks Valve nothing while nobody is in a game, or with no inhouse ticket", async () => {
    await lobby("DRAFTING");
    expect(await getLiveGames(NOW)).toEqual(NOTHING_LIVE);
    await prisma.inhouseLobby.updateMany({ data: { status: "IN_PROGRESS" } });
    vi.stubEnv("DOTA_INHOUSE_LEAGUE_ID", "");
    resetLiveGamesForTests();
    expect(await getLiveGames(NOW)).toEqual(NOTHING_LIVE);
    expect(ask).not.toHaveBeenCalled();
  });

  it("asks Valve once for a league night and an inhouse together", async () => {
    const { match, game } = await series();
    const { row, one, two } = await lobby();
    answer([game(), feed(two.map(id), one.map(id))]);
    const live = await getLiveGames(NOW);
    expect(Object.keys(live.games)).toEqual([match.id]);
    expect(Object.keys(live.inhouse)).toEqual([row.id]);
    expect(ask).toHaveBeenCalledTimes(1);
  });
});
