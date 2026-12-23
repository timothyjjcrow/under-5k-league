import { describe, expect, it, vi } from "vitest";
import { careerPath, careerSales, careerSeasons, careerView, type CareerData, type CareerGame } from "./career-data";
import { profileGameRows } from "./profile-games";
import type { ProfileSeasonRow } from "./profile-seasons";

vi.mock("./prisma", () => ({ prisma: {} }));

function team(seasonId: string, teamId: string, role: ProfileSeasonRow["role"]): ProfileSeasonRow {
  return {
    key: seasonId + teamId, teamId, teamName: teamId, seasonId, seasonName: seasonId,
    games: 0, series: null, role, stoodIn: 0, champion: true,
  };
}

function game(id: string, kills: number): CareerGame {
  const players = Array.from({ length: 10 }, (_, index) => ({
    isRadiant: index < 5, heroId: index + 1, kills: index ? 0 : kills, assists: 2, deaths: 1,
    userId: index ? "p" + index : "u",
  }));
  return {
    id, matchId: "m" + id, startTime: 1, radiantWin: true, players: JSON.stringify(players),
    match: { seasonId: id, season: { name: id } },
  } as CareerGame;
}
describe("career and season snapshots", () => {
  it("keeps a subsequent captain's auction sale, removes void sales and falls back to a known legacy price", () => {
    const sale = { acquisitionKind: "AUCTION", price: 19, teamId: "A", seasonId: "s1", endReason: null };
    expect(careerSales([
      ...["DRAFT_ABORT", "DRAFT_UNDO", "PRE_DRAFT_TEAM_REMOVED", "PRE_DRAFT_CAPTAIN_CHANGED"]
        .map(endReason => ({ ...sale, endReason, price: 22 })),
      sale, { ...sale, teamId: null }, { ...sale, acquisitionKind: "CAPTAIN_DESIGNATION" },
      { ...sale, seasonId: "s0" },
    ], [team("s1", "A", { kind: "captain" }), team("s2", "B", { kind: "drafted", price: 35 })]))
      .toEqual([{ seasonId: "s1", teamId: "A", price: 19 }, { seasonId: "s2", teamId: "B", price: 35 }]);
  });

  it("never substitutes a career for a missing season and scopes games, badges, records and titles together", () => {
    const data: CareerData = {
      player: { id: "u", name: "Player", avatarUrl: null },
      games: profileGameRows("u", [game("s3", 20), game("s2", 3)]),
      seasonRows: [team("s1", "A", null), team("s1", "B", null), team("s2", "C", null)],
      draftSales: [], teamLogos: new Map(),
    };
    expect(careerSeasons(data).map(s => s.id)).toEqual(["s1", "s2", "s3"]);
    expect(careerView(data, "other")).toBeNull();
    expect(careerView(data)).toMatchObject({ titles: 2, stats: { games: 2, kills: 23 } });
    expect(careerView(data, "s1")).toMatchObject({ titles: 1, bests: [], badges: [], stats: { games: 0 } });
    const season = careerView(data, "s2")!;
    expect(season.bests.find(m => m.key === "kills")).toMatchObject({ value: 3, gameId: "s2" });
    expect(season.stats.kills).toBe(3);
    expect(careerView(data, "s3")).toMatchObject({ titles: 0, teams: [], stats: { kills: 20 } });
    expect(careerPath("p", "s 3")).toBe("/players/p/career?season=s+3");
  });
});
