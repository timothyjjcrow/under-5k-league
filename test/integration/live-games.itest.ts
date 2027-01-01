import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "@/app/api/live/route";
import { effectiveDotaAccountId } from "@/lib/dota-account";
import { LIVE_GAME_REFRESH_MS, LIVE_GAME_STALE_MS } from "@/lib/live-game";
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
    const games = await getLiveGames(NOW);
    expect(Object.keys(games)).toEqual([match.id]);
    expect(games[match.id]).toMatchObject({ clock: 600, home: { kills: 14 }, away: { kills: 9 }, gold: null });
    expect(games[match.id].home.players[0].name).toBe("Home0");
    expect(peekLiveGames(NOW)).toEqual(games);
  });

  it("names a standin playing for a side", async () => {
    const { match, game, teams, accounts } = await series();
    const standin = await makeUser("Cover");
    await prisma.standinAssignment.create({ data: { matchId: match.id, teamId: teams[0].id, standinUserId: standin.id } });
    answer([game([effectiveDotaAccountId(standin)!, ...accounts[0].slice(1)])]);
    expect((await getLiveGames(NOW))[match.id].home.players[0].name).toBe("Cover");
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
    expect(await getLiveGames(NOW)).toEqual({});
    resetLiveGamesForTests();
    await prisma.match.update({ where: { id: match.id }, data: { scheduledAt: new Date(NOW), status: "COMPLETED" } });
    expect(await getLiveGames(NOW)).toEqual({});
    resetLiveGamesForTests();
    await prisma.match.update({ where: { id: match.id }, data: { status: "SCHEDULED" } });
    await prisma.season.update({ where: { id: season.id }, data: { dotaLeagueId: null } });
    expect(await getLiveGames(NOW)).toEqual({});
    vi.stubEnv("STEAM_API_KEY", "");
    resetLiveGamesForTests();
    expect(await getLiveGames(NOW)).toEqual({});
    expect(ask).not.toHaveBeenCalled();
  });

  it("keeps the last score through a short outage, then drops it, and never logs the key", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const { match, game } = await series();
    answer([game()]);
    await getLiveGames(NOW);
    ask.mockImplementation(async () => { throw new Error("https://x/?key=test-key"); });
    expect(await getLiveGames(NOW + LIVE_GAME_REFRESH_MS)).toHaveProperty(match.id);
    ask.mockImplementation(async () => new Response("no", { status: 503 }));
    expect(await getLiveGames(NOW + 2 * LIVE_GAME_REFRESH_MS)).toHaveProperty(match.id);
    expect(await getLiveGames(NOW + LIVE_GAME_STALE_MS + 1)).toEqual({});
    expect(log).not.toHaveBeenCalled();
  });

  it("clears the score once Valve answers without the game", async () => {
    const { game } = await series();
    answer([game()]);
    await getLiveGames(NOW);
    answer([]);
    expect(await getLiveGames(NOW + LIVE_GAME_REFRESH_MS)).toEqual({});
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
