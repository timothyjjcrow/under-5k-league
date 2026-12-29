import { describe, expect, it } from "vitest";
import { readSavedScenario } from "./scenario-comparison";

const saved = {
  team: "My team", status: "Qualified", finish: "10 points", count: 2, champion: "",
  path: "/schedule?whatif=my-team&p=abcd.3a20&b=abc20",
};
describe("saved playoff comparisons", () => {
  it("reads back what the board saved", () => {
    expect(readSavedScenario(JSON.stringify(saved))).toEqual(saved);
  });
  it("rejects tampered links, invalid values and corrupt snapshots", () => {
    for (const path of ["//outside", "javascript:alert(1)", "/schedule?whatif=a&whatif=b", "/simulator?season=winter&team=a",
      saved.path + "#frag", saved.path + "&next=bad", saved.path + "1".repeat(650)]) {
      expect(readSavedScenario(JSON.stringify({ ...saved, path }))).toBeNull();
    }
    for (const raw of [null, "{", "null", JSON.stringify({ ...saved, count: -1 }), JSON.stringify({ ...saved, status: {} })]) {
      expect(readSavedScenario(raw)).toBeNull();
    }
  });
});
