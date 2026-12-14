import { describe, it, expect } from "vitest";
import { crowdResults } from "./crowd-summary";

const fixture = {
  id: "a", week: 2, homeTeamId: "red", awayTeamId: "blue",
  status: "COMPLETED", winnerTeamId: "blue", scheduledAt: null,
};
const votes = (matchId: string) => ["red", "blue", "red"].map((pickedTeamId, i) =>
  ({ pickedTeamId, matchId, userId: String(i) }));

describe("Community picks", () => {
  it("never reveals open, locked, void or unpicked matches", () => {
    expect(crowdResults([
      { ...fixture, status: "SCHEDULED" }, { ...fixture, status: "LIVE" },
      { ...fixture, winnerTeamId: null }, { ...fixture, id: "unknown" },
    ], votes("a"))).toEqual([]);
  });

  it("keeps even splits out of upsets and reports actual votes in round order", () => {
    const rows = crowdResults([fixture, { ...fixture, id: "b", week: 3 }],
      [...votes("a"), ...votes("b").slice(0, 2)]);
    expect(rows).toMatchObject([
      { called: 1, total: 2, upset: false },
      { winner: "blue", loser: "red", called: 1, total: 3, upset: true },
    ]);
  });
});
