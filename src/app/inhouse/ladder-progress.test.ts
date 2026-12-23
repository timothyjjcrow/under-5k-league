import { describe, expect, it } from "vitest";
import { ladderProgress } from "./ladder-progress";

describe("ladder progress", () => {
  const rows = [
    { games: 8, wins: 7, rating: 1109 },
    { games: 8, wins: 6, rating: 1071 },
    { games: 8, wins: 5, rating: 1071 },
    { games: 4, wins: 4, rating: 1080 },
  ];

  it("compares the leader against second and everyone else against the rank above", () => {
    expect(ladderProgress(rows[0], 1, rows, 3)).toBe("38 Elo ahead of #2");
    expect(ladderProgress(rows[1], 2, rows, 3)).toBe("38 Elo behind #1");
    expect(ladderProgress(rows[2], 3, rows, 3)).toBe("Same Elo as #2");
  });

  it("never compares a ranked player against a provisional one", () => {
    expect(ladderProgress(rows[0], 1, [rows[0], rows[3]], 1)).toBe("First ranked player");
    expect(ladderProgress(rows[3], null, rows, 3)).toBe("1 more game to rank");
  });

  it("uses wins and the shorter qualifying period on the monthly board", () => {
    const month = [{ games: 3, wins: 3 }, { games: 3, wins: 2 }, { games: 1, wins: 1 }];
    expect(ladderProgress(month[1], 2, month, 2)).toBe("1 win behind #1");
    expect(ladderProgress(month[2], null, month, 2)).toBe("2 more games to rank");
  });
});
