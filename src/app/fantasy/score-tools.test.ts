import { describe, expect, it } from "vitest";
import { nextPickLimit } from "@/components/fantasy-picker";
import { rankedScorers, type LeaderBoardRow } from "@/components/leader-board";
import { boardResults } from "@/components/side-game-list";
import { compareLineups } from "./fantasy-standings";

describe("Fantasy scoring views", () => {
  function scorer(id: string, value: number, games: number, pickedPercentage: number): LeaderBoardRow {
    return {
      id, name: id, value, games, pickedPercentage, team: "Roshan’s Revenge",
      avatar: null, rankTier: null, bonus: null, isViewer: false, myPick: false, hasProfile: true,
    };
  }
  const rows = [scorer("A", 30.1, 3, 0), scorer("B", 10, 1, 45), scorer("Écho", -2, 1, 45)];

  it("ties visible per-game values, ranks ownership separately and retains negative scores", () => {
    expect(rankedScorers(rows, "average").map(row => [row.value, row.rank])).toEqual([[10, 1], [10, 1], [-2, 3]]);
    expect(rankedScorers(rows, "ownership").map(row => [row.id, row.rank])).toEqual([["B", 1], ["Écho", 1], ["A", 3]]);
    expect(rankedScorers(rows, "total").map(row => row.rank)).toEqual([1, 2, 3]);
  });

  it("searches names and teams together without changing ranks", () => {
    const ranked = rankedScorers(rows, "total");
    expect(boardResults(ranked, "  roshan's  ECHO ")).toEqual([ranked[2]]);
    expect(boardResults(ranked, "   ")).toEqual(ranked);
    expect(boardResults(ranked, "echo dire")).toEqual([]);
  });

  it("compares by player identity even when two aliases are identical", () => {
    const pick = (userId: string) => ({ userId, name: "Fox", points: 3, games: 1 });
    expect(compareLineups([pick("a"), pick("b")], [pick("c"), pick("a")])).toEqual({
      shared: [pick("a")], left: [pick("b")], right: [pick("c")],
    });
    expect(compareLineups([pick("a")], [pick("a")])).toEqual({ shared: [pick("a")], left: [], right: [] });
  });
});

describe("Fantasy pick budget", () => {
  const candidates = [50, 30, 100, 20, 10].map((mmr, index) => ({
    userId: String(index), mmr, released: index === 4,
  }));
  const picked = new Set(["1"]);

  it("reserves the remaining slots using distinct, unpicked, available players", () => {
    expect(nextPickLimit(candidates, picked, 3, 150)).toBe(100);
    expect(nextPickLimit(candidates, picked, 3, 100)).toBe(50);
    expect(nextPickLimit(candidates, picked, 2, 100)).toBe(70);
    expect(nextPickLimit(candidates, picked, 3, 99)).toBe(-1);
  });

  it("hides the suggestion without a cap, with no slots or with an invalid pool", () => {
    expect(nextPickLimit(candidates, picked, 3, 0)).toBeNull();
    expect(nextPickLimit(candidates, picked, 1, 50)).toBeNull();
    expect(nextPickLimit(candidates, picked, 5, 200)).toBeNull();
    expect(nextPickLimit(candidates, new Set(["4"]), 3, 100)).toBeNull();
  });
});
