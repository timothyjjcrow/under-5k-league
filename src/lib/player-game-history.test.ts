import { beforeEach, describe, expect, it, vi } from "vitest";
import { loadProfileFixtures } from "./player-game-history";

const db = vi.hoisted(() => ({ games: vi.fn(), matches: vi.fn(), teams: vi.fn() }));
vi.mock("./prisma", () => ({ prisma: {
  game: { fields: { players: "Game.players" }, findMany: db.games },
  team: { findMany: db.teams },
  match: { findMany: db.matches },
} }));

const season = { id: "current", name: "Season 2", createdAt: new Date(2000) };
const homeTeam = { id: "a", name: "Alpha", logoUrl: null };
const awayTeam = { id: "b", name: "Bravo", logoUrl: null };
const match = { id: "current-series", seasonId: season.id, homeTeamId: "a", awayTeamId: "b" };

function game(id: string, matchId: string, playerId = "me") {
  const players = JSON.stringify(Array.from({ length: 10 }, (_, index) => ({
    userId: index === 0 ? playerId : null,
    isRadiant: index < 5, heroId: index + 1, kills: 1, deaths: 2, assists: 3,
  })));
  return { id, matchId, players, radiantWin: true };
}

beforeEach(() => {
  vi.resetAllMocks();
  db.teams.mockResolvedValue([homeTeam, awayTeam]);
  db.matches.mockResolvedValue([match]);
  db.games.mockResolvedValue([]);
});

describe("loadProfileFixtures", () => {
  it("reuses standings rows and the trusted game payload without another game or match read", async () => {
    const played = game("g", match.id);
    db.games.mockResolvedValue([
      played, game("other", "other-series", "someone-else"),
      { ...game("bad", "bad-series"), players: "[]" },
    ]);
    const result = await loadProfileFixtures("me", season);
    expect(result).toEqual({
      seasonTeams: [homeTeam, awayTeam], seasonMatches: [match],
      games: [{ ...played, match: { ...match, homeTeam, awayTeam, season } }],
    });
    expect(db.games).toHaveBeenCalledTimes(1);
    expect(db.teams).toHaveBeenCalledTimes(1);
    expect(db.matches).toHaveBeenCalledTimes(1);
    expect(db.matches).toHaveBeenCalledWith({ where: { seasonId: season.id } });
  });

  it("batches distinct missing fixture IDs, keeps game order and skips a deleted match", async () => {
    const past = { ...match, id: "past", seasonId: "old", homeTeam, awayTeam };
    db.matches.mockResolvedValueOnce([match]).mockResolvedValueOnce([past]);
    db.games.mockResolvedValue([
      game("g4", match.id), game("g3", "past"), game("g2", "gone"), game("g1", "past"),
    ]);
    const { games } = await loadProfileFixtures("me", season);
    expect(db.games).toHaveBeenCalledTimes(1);
    expect(db.matches).toHaveBeenCalledTimes(2);
    expect(db.matches.mock.calls[1][0].where).toEqual({ id: { in: ["past", "gone"] } });
    expect(db.matches.mock.calls[1][0].select).not.toHaveProperty("games");
    expect(games.map(g => [g.id, g.match.id])).toEqual([
      ["g4", match.id], ["g3", "past"], ["g1", "past"],
    ]);
  });

  it("preserves offseason history and skips all fixture reads without games or a season", async () => {
    expect(await loadProfileFixtures("me", null)).toEqual({
      games: [], seasonTeams: [], seasonMatches: [],
    });
    expect(db.matches).not.toHaveBeenCalled();
    const played = game("g", match.id);
    db.games.mockResolvedValue([played]);
    const result = await loadProfileFixtures("me", null);
    expect(result.games).toEqual([{ ...played, match }]);
    expect(db.teams).not.toHaveBeenCalled();
    expect(db.matches).toHaveBeenCalledTimes(1);
  });
});
