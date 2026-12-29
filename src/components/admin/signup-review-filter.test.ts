import { describe, expect, it } from "vitest";
import { signupReview } from "./signup-review-filter";

const rows = [
  { name: "Ally", linked: false, flagged: true, volunteered: true, needsReview: true, mmr: 0, team: "Red" },
  { name: "Zeke", linked: true, flagged: false, volunteered: true, needsReview: false, mmr: 1500, freeAgent: true },
  { name: "Ana", linked: true, flagged: true, volunteered: false, needsReview: true, mmr: 2600, team: "Red" },
];

describe("admin signup review", () => {
  it("combines search and one task, counting a player once even when they have several flags", () => {
    const result = signupReview(rows, "review", "reD al", "default");
    expect([...result.visible]).toEqual([rows[0]]);
    expect(result.counts.map(c => c.count)).toEqual([3, 2, 2, 0, 3, 1, 0, 1, 2, 0]);
    expect([...signupReview(rows, "free", "", "default").visible]).toEqual([rows[1]]);
  });
  it("does not imply the player volunteered when they only have an MMR or link issue", () => {
    expect([...signupReview(rows, "volunteer", "", "name").visible]).toEqual(rows.slice(0, 2));
  });
  it("keeps a removed signup out of every queue that asks for work", () => {
    const gone = { ...rows[0], kind: "removed" as const };
    const { counts } = signupReview([...rows, gone], "all", "", "default");
    expect(counts.filter(c => ["review", "unlinked", "flagged"].includes(c.id)).map(c => c.count)).toEqual([2, 1, 2]);
    expect([...signupReview([...rows, gone], "removed", "", "default").visible]).toEqual([gone]);
  });
  it("falls back to all when the last matching issue is resolved", () => {
    expect(signupReview(rows.slice(1), "unlinked", "", "default").active).toBe("all");
  });
  it("sorts known ratings first without reordering the original list", () => {
    for (const mode of ["low", "high"] as const) {
      expect(signupReview(rows, "all", "", mode).ordered.at(-1)?.name).toBe("Ally");
    }
    expect(rows[0].name).toEqual("Ally");
  });
});
