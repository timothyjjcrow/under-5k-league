import { describe, expect, it } from "vitest";
import { doubleEliminationOpeners, doubleEliminationRound } from "./double-elimination";
import { eliminatedTeamIds } from "./standin-elimination";

const playoffs = { isActive: true, status: "PLAYOFFS" };
const teams = ["a", "b", "c", "d", "missed", "withdrew"].map((id) => ({
  id,
  withdrawn: id === "withdrew",
}));
const first = {
  bracketSlot: "R0M0",
  phase: "PLAYOFF",
  status: "COMPLETED",
  homeTeamId: "a",
  awayTeamId: "d",
  winnerTeamId: "a",
};
const second = {
  bracketSlot: "R0M1",
  phase: "PLAYOFF",
  status: "SCHEDULED",
  homeTeamId: "b",
  awayTeamId: "c",
  winnerTeamId: null,
};

describe("playoff standin eligibility", () => {
  it("waits for a posted bracket, even after a regular loss or tiebreaker", () => {
    expect(eliminatedTeamIds(playoffs, teams, [])).toEqual(new Set());
    const beforePlayoffs = [
      { ...first, phase: "REGULAR" },
      { ...first, phase: "TIEBREAKER" },
    ];
    expect(eliminatedTeamIds(playoffs, teams, beforePlayoffs)).toEqual(new Set());
  });

  it.each([
    { isActive: false, status: "PLAYOFFS" },
    { isActive: true, status: "REGULAR_SEASON" },
    { isActive: true, status: "COMPLETE" },
  ])("ignores a leftover bracket in $status (active $isActive)", (season) => {
    expect(eliminatedTeamIds(season, teams, [first, second])).toEqual(new Set());
  });

  it("includes losers and non-qualifiers, excluding withdrawals and winners between rounds", () => {
    expect(eliminatedTeamIds(playoffs, teams, [first, second])).toEqual(new Set(["d", "missed"]));
    const decided = { ...second, status: "COMPLETED", winnerTeamId: "c" };
    expect(eliminatedTeamIds(playoffs, teams, [first, decided])).toEqual(
      new Set(["d", "b", "missed"]),
    );
  });

  it("recognizes a loss after a win regardless of fixture order", () => {
    const quarter = { ...first, bracketSlot: "R0M2", homeTeamId: "d", awayTeamId: "e", winnerTeamId: "d" };
    expect(eliminatedTeamIds(playoffs, teams, [{ ...first, bracketSlot: "R1M0" }, second, quarter])).toEqual(
      new Set(["d", "missed"]),
    );
  });

  it("follows corrections and requires a completed loss to the actual opponent", () => {
    const corrected = { ...first, winnerTeamId: "d" };
    expect(eliminatedTeamIds(playoffs, teams, [corrected, second])).toEqual(
      new Set(["a", "missed"]),
    );
    for (const undecided of [
      { ...first, status: "LIVE" },
      { ...first, status: "SCHEDULED" },
      { ...first, winnerTeamId: null },
      { ...first, winnerTeamId: "other" },
    ]) {
      expect(eliminatedTeamIds(playoffs, teams, [undecided, second])).toEqual(new Set(["missed"]));
    }
  });

  it("includes a third team in a final-only season until the final ends", () => {
    const three = teams.slice(0, 3);
    const final = { ...second, phase: "FINAL", bracketSlot: "R0M0" };
    expect(eliminatedTeamIds(playoffs, three, [final])).toEqual(new Set(["a"]));
    const complete = { ...final, status: "COMPLETED", winnerTeamId: "b" };
    expect(eliminatedTeamIds(playoffs, three, [complete])).toEqual(new Set());
  });
});

describe("double-elimination standins", () => {
  const seeds = ["A1", "B1", "A2", "B2", "A3", "B3", "A4", "B4"];
  const teams = seeds.map((id) => ({ id, withdrawn: false }));
  type Result = Parameters<typeof doubleEliminationRound>[0][number];
  const eligible = (games: Result[]) => eliminatedTeamIds(playoffs, teams, games);

  // Play each round in the actual draw, home side wins through the lower final.
  function through(round: number, reset = true) {
    const games: Result[] = [];
    for (let i = 0; i <= round; i++) {
      const pairs = i === 0
        ? doubleEliminationOpeners(seeds, reset)
        : doubleEliminationRound(games)!.pairings;
      for (const pair of pairs) {
        games.push({
          bracketSlot: pair.slot,
          phase: i >= 5 ? "FINAL" : "PLAYOFF",
          status: "COMPLETED",
          homeTeamId: pair.home,
          awayTeamId: pair.away,
          winnerTeamId: pair.home,
        });
      }
    }
    return games;
  }

  it("only opens the pool after a lower loss, even with no next round posted", () => {
    expect(eligible(through(0))).toEqual(new Set());
    const second = through(1);
    const last = second[second.length - 1];
    last.status = "LIVE";
    expect(eligible(second)).toEqual(new Set(["B1"]));
    expect(eligible(through(1))).toEqual(new Set(["B1", "B3"]));
    // The upper finalists sit out the lower semifinal. Both still have a route.
    expect(eligible(through(3))).toEqual(new Set(["B1", "B3", "B4", "B2", "A3"]));
  });

  it("keeps both finalists in through a pending reset and closes when the decider finishes", () => {
    const games = through(5);
    const final = games[games.length - 1];
    const out = new Set(["B1", "B3", "B4", "B2", "A3", "A2"]);
    expect(eligible(games)).toEqual(new Set());
    final.winnerTeamId = final.awayTeamId;
    expect(eligible(games)).toEqual(out);
    const [reset] = doubleEliminationRound(games)!.pairings;
    final.phase = "PLAYOFF";
    const decider = { ...final, phase: "FINAL", bracketSlot: reset.slot };
    expect(eligible([...games, { ...decider, status: "SCHEDULED", winnerTeamId: null }])).toEqual(out);
    expect(eligible([...games, decider])).toEqual(new Set());
  });

  it("closes on a lower winner when the draw uses a single final", () => {
    const games = through(5, false);
    const final = games[games.length - 1];
    final.winnerTeamId = final.awayTeamId;
    expect(eligible(games)).toEqual(new Set());
  });
});
