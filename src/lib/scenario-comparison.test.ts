import { describe, expect, it } from "vitest";
import { readSavedScenario } from "./scenario-comparison";

const saved = {
  team: "My team", status: "Qualified", finish: "10 points", count: 2, champion: "",
  path: "/simulator?season=winter&team=my-team&p=abcd.3a20&b=abc20",
};
describe("saved playoff comparisons", () => {
  it("isolates a saved snapshot by season", () => {
    const raw = JSON.stringify(saved);
    expect(readSavedScenario(raw, "winter")).toEqual(saved);
    expect(readSavedScenario(raw, "summer")).toBeNull();
  });
  it("rejects tampered links, invalid values and corrupt snapshots", () => {
    for (const path of ["//outside", "javascript:alert(1)", "/simulator?season=winter&team=a&team=b",
      saved.path + "#frag", saved.path + "&next=bad", saved.path + "1".repeat(650)]) {
      expect(readSavedScenario(JSON.stringify({ ...saved, path }), "winter")).toBeNull();
    }
    for (const raw of [null, "{", "null", JSON.stringify({ ...saved, count: -1 }), JSON.stringify({ ...saved, status: {} })]) {
      expect(readSavedScenario(raw, "winter")).toBeNull();
    }
  });
});
