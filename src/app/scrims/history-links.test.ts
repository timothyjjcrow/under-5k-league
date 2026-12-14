import { describe, expect, it } from "vitest";
import { scrimHistoryHref, scrimResultHref, scrimReturnHref } from "./history-links";

describe("scrim archive navigation", () => {
  it("preserves both teams and the current page after reviewing a head-to-head result", () => {
    const detail = new URL(scrimResultHref("game", "home", 2, "A&B"), "https://example.org");
    expect(scrimReturnHref("s1", Object.fromEntries(detail.searchParams))).toBe(
      "/scrims?season=s1&team=home&opponent=A%26B&historyPage=2#history",
    );
  });
  it("reopens the same season, filtered team and page", () => {
    const result = new URL(scrimResultHref("game", "A&B", 3), "https://example.org");
    expect(result.pathname).toBe("/scrims/game");
    const target = scrimReturnHref("s1", Object.fromEntries(result.searchParams));
    expect(target).toBe("/scrims?season=s1&team=A%26B&historyPage=3#history");
    expect(target).toBe(scrimHistoryHref("s1", "A&B", 3));
  });

  it("ignores ambiguous inputs and returns direct links to the whole season", () => {
    expect(scrimReturnHref("s1", { team: "abc" })).toBe("/scrims?season=s1");
    expect(scrimReturnHref("s1", { team: ["a", "b"], historyPage: ["1", "2"] }))
      .toBe("/scrims?season=s1#history");
  });
});
