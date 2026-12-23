import { describe, expect, it, vi } from "vitest";
import { matchAcceptsHighlights } from "./highlight-eligibility";
import { highlightClockSeconds, highlightId } from "./highlight-service";

vi.mock("./prisma", () => ({ prisma: {} }));

describe("highlight eligibility", () => {
  const season = { status: "REGULAR_SEASON", isActive: true };
  const match = { season, scheduledAt: new Date(1000), status: "SCHEDULED", forfeit: false };

  it("opens at kickoff, including play that started early", () => {
    expect(matchAcceptsHighlights(match, 999)).toBe(false);
    expect(matchAcceptsHighlights(match, 1000)).toBe(true);
    expect(matchAcceptsHighlights({ ...match, scheduledAt: null }, 2000)).toBe(false);
    for (const status of ["LIVE", "COMPLETED"]) {
      expect(matchAcceptsHighlights({ ...match, status, scheduledAt: null }, 999)).toBe(true);
    }
  });

  it("stays open through playoffs and closes on forfeits, archive and completion", () => {
    expect(matchAcceptsHighlights({ ...match, season: { ...season, status: "PLAYOFFS" } }, 2000)).toBe(true);
    expect(matchAcceptsHighlights({ ...match, forfeit: true }, 2000)).toBe(false);
    expect(matchAcceptsHighlights({ ...match, season: { ...season, isActive: false } }, 2000)).toBe(false);
    for (const status of ["SIGNUPS", "DRAFT", "COMPLETE", "UNKNOWN"]) {
      expect(matchAcceptsHighlights({ ...match, season: { ...season, status } }, 2000)).toBe(false);
    }
  });

  it("parses the Dota game clock, keeping 0:00 distinct from no clock", () => {
    expect(highlightClockSeconds("")).toBeNull();
    expect(highlightClockSeconds("0:00")).toBe(0);
    expect(highlightClockSeconds("04:05")).toBe(245);
    expect(highlightClockSeconds("999:59")).toBe(59999);
    for (const value of ["00:60", "02:4", "2:-1", "-1:12", "1:00:01", "1000:01", "00:31x"]) {
      expect(() => highlightClockSeconds(value)).toThrow(/game clock/);
    }
  });

  it("won't drop malformed optional ids or choose among repeated fields", () => {
    const data = new FormData();
    expect(highlightId(data, "angleOf", true)).toBe("");
    data.append("angleOf", "first");
    expect(highlightId(data, "angleOf", true)).toBe("first");
    data.append("angleOf", "second");
    expect(() => highlightId(data, "angleOf", true)).toThrow();
    data.set("angleOf", "../invalid");
    expect(() => highlightId(data, "angleOf", true)).toThrow();
  });
});
