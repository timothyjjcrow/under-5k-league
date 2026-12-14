import { describe, expect, it } from "vitest";
import { computeStandings } from "@/lib/standings";
import { comparisonPath, selectPair, teamProgress, weeklyRecords } from "./compare-data";

const fixture = {
  id: "1", week: 1, phase: "REGULAR", status: "COMPLETED",
  homeTeamId: "a", awayTeamId: "b", homeScore: 2, awayScore: 0, winnerTeamId: "a",
};

describe("team comparison", () => {
  it("compares points with the team's own group, including byes and excluding other rounds", () => {
    const groups = [["a", "b", "c"], ["d", "e"]].map((ids, n) => ({
      title: n === 0 ? "Group A" : "Group B", standings: computeStandings(ids, []),
    }));
    const matches = [
      fixture,
      { ...fixture, id: "2", week: 2, homeTeamId: "c", winnerTeamId: "c" },
      { ...fixture, id: "3", week: 3, homeTeamId: "d", awayTeamId: "e", winnerTeamId: "d" },
      { ...fixture, id: "4", week: 4, phase: "PLAYOFF" },
    ];
    const progress = teamProgress("a", groups, matches);
    expect(progress?.weeks.map(row => row.points)).toEqual([3, 3]);
    expect(progress?.benchmark.name).toBe("Group A average");
    expect(progress?.benchmark.weeks).toEqual([{ week: 1, points: 1 }, { week: 2, points: 2 }]);
    expect(teamProgress("a", groups, [])).toBeNull();
    expect(teamProgress("c", groups, [fixture])).toBeNull();
  });

  it("keeps draws, rulings, bye weeks and multiple series accurate for both perspectives", () => {
    const matches = [
      fixture,
      { ...fixture, id: "2", week: 2, awayTeamId: "c", homeScore: 1, awayScore: 1, winnerTeamId: null },
      { ...fixture, id: "3", week: 2, awayTeamId: "c", forfeit: true },
      { ...fixture, week: 3, phase: "PLAYOFF" },
      { ...fixture, week: 4, status: "LIVE" },
      { ...fixture, week: 5, phase: "TIEBREAKER" },
    ];
    const standings = computeStandings(["a","b","c"], matches);
    const timeline = weeklyRecords([{ standings }], matches);
    expect(timeline.get("a")?.map(r => r.points)).toEqual([3, 7]);
    expect(timeline.get("b")?.[1]).toMatchObject({ series: [], points: 0, gameDiff: -2 });
    expect(timeline.get("c")?.[1]).toMatchObject({
      draws: 1, losses: 1, points: 1,
      series: [{ opponent: "a", score: "1–1" }, { score: "0–2", forfeit: true }],
    });
  });

  it("keeps the x axis aligned across groups, without counting other groups' results", () => {
    const groups = [["a","b"],["c","d"]].map(ids => ({ standings: computeStandings(ids, []) }));
    const timeline = weeklyRecords(groups, [fixture, { ...fixture, week: 2, awayTeamId: "c" }]);
    expect(timeline.get("a")?.map(r => r.points)).toEqual([3, 3]);
    expect(timeline.get("c")?.map(r => r.points)).toEqual([0, 0]);
    expect(weeklyRecords(groups, []).get("b")).toEqual([]);
  });

  it("honors explicit opponents, ignores stale or duplicate ids and always chooses distinct sides", () => {
    const teams = ["a","b","c"].map(id => ({ id }));
    const pair = (a: string | null, b: string | null) => selectPair(teams, a, b, ["z", "b"])?.map(t => t.id);
    expect(pair("c", "a")).toEqual(["c","a"]);
    expect(pair("b", "b")).toEqual(["b","a"]);
    expect(pair("old", "b")).toEqual(["a","b"]);
    expect(pair(null, null)).toEqual(["b","a"]);
    expect(selectPair([teams[0]], null, null)).toBeNull();
    const slate = [{id:"a",opponentId:"c"},teams[1],teams[2]];
    expect(selectPair(slate, null, null)?.[1].id).toBe("c");
    expect(selectPair(slate, null, null, ["a", "b"])?.[1].id).toBe("b");
    expect(comparisonPath("a", "b", 4)).toBe("/teams?compare=a&against=b&compareWeek=4#compare-teams");
    expect(comparisonPath("a&", "b#")).toBe("/teams?compare=a%26&against=b%23#compare-teams");
  });
});
