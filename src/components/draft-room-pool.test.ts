import { describe, expect, it } from "vitest";
import { draftPoolView } from "./draft-room-pool";

const all = [
  { userId: "a", name: "Ash", roles: "1", mmr: 2000, rankTier: 20 },
  { userId: "b", name: "Sky", roles: "1,2", mmr: 2600, rankTier: 24 },
  { userId: "c", name: "Sky Blue", roles: "2", mmr: 2300, rankTier: 22 },
];
const pins = ["unavailable", "a", "b"];
describe("season shortlist during a live auction", () => {
  it("never adds an unavailable player, including after a sale or undo", () => {
    const saved = { savedOnly: true };
    expect(draftPoolView(all, pins, saved).shown.map((p) => p.userId)).toEqual(["b", "a"]);
    const postSale = draftPoolView(all.slice(2), pins, saved);
    expect(postSale.savedCount).toBe(0);
    expect(postSale.shown).toEqual([]);
    expect(draftPoolView(all, pins, saved).savedCount).toBe(2);
  });
  it("intersects role and name searches without changing the unfiltered list", () => {
    const view = draftPoolView(all, pins, { savedOnly: true, role: "2", query: "SKY" });
    expect(view.shown).toEqual([all[1]]);
    expect(view.savedCount).toBe(2);
    expect(draftPoolView(all, pins, { savedOnly: false, sort: "name" }).shown).toEqual(all);
  });
});
