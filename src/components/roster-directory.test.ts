import { describe, expect, it } from "vitest";
import { filterRosters } from "./roster-directory";

const rosters = [
  { names: ["Radiant", "Bóbr Kurwa", "Captain"], card: "a" },
  { names: ["Courier’s Crew", "Radiant Star", "阿明"], card: "b" },
];

describe("roster search", () => {
  it("looks up a team or a player without reordering the season", () => {
    expect(filterRosters(rosters, " radiant ")).toEqual(rosters);
    expect(filterRosters(rosters, "  BOBR   kurwa")).toEqual([rosters[0]]);
    expect(filterRosters(rosters, "couriers crew")).toEqual([rosters[1]]);
    expect(filterRosters(rosters, "阿明")).toEqual([rosters[1]]);
  });

  it("does not join unrelated names and clears back to all teams", () => {
    expect(filterRosters(rosters, "radiant bobr")).toEqual([]);
    expect(filterRosters(rosters, "  ")).toBe(rosters);
  });
});

describe("team directory order", () => {
  const teams = [
    { names: ["Team 10", "Ash"], card: "one", group: "A", mmr: 3200, kickoff: 150 },
    { names: ["Team 3", "Bolt"], card: "two", group: "B", mmr: 5400, live: true },
    { names: ["Team 2", "Ash II"], card: "three", group: "A", mmr: 3200, kickoff: 100 },
    { names: ["Aces", "Ash"], card: "four", group: "B", mmr: 0 },
  ];
  it("combines group and player filters and restores the original order", () => {
    expect(filterRosters(teams, "ash", "A", "name")).toEqual([teams[2], teams[0]]);
    expect(filterRosters(teams, "ash", "B")).toEqual([teams[3]]);
    expect(filterRosters(teams, "bolt", "A")).toEqual([]);
    expect(filterRosters(teams, "").map((t) => t.card)).toEqual(["one", "two", "three", "four"]);
  });

  it("puts live games before timed matches, leaving unknowns last", () => {
    expect(filterRosters(teams, "", "", "next")).toEqual([teams[1], teams[2], teams[0], teams[3]]);
  });

  it("sorts numeric values descending and preserves ties", () => {
    expect(filterRosters(teams, "", "", "mmr")).toEqual([teams[1], teams[0], teams[2], teams[3]]);
    const funded = teams.map((team, i) => ({ ...team, budget: [0, 35, 110, 35][i] }));
    expect(filterRosters(funded, "", "", "budget"))
      .toEqual([funded[2], funded[1], funded[3], funded[0]]);
  });
});
