import { describe, expect, it } from "vitest";
import { finderRanges } from "./list-finder";

describe("finding words inside a rule", () => {
  it("marks the original words including punctuation, accents and repeated words", () => {
    const rules = "Captain’s résumé · Captain’s choice";
    expect(finderRanges(rules, ["captains", "resume"]).map(([a, b]) => rules.slice(a, b)))
      .toEqual(["Captain’s", "résumé", "Captain’s"]);
  });

  it("combines overlaps and treats special characters literally", () => {
    expect(finderRanges("abcde .*", ["abc", "cde", ".*", ""])).toEqual([[0, 5], [6, 8]]);
  });
});
