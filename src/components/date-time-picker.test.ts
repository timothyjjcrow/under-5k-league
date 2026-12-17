import { describe, expect, it } from "vitest";
import { clockLimits, fitClock, initialPicker, shiftDay, shiftMonth, skippedTime } from "./date-time-picker";

describe("calendar and quarter-hour picker", () => {
  const now = Date.parse("2026-12-31T22:56:00Z");
  const berlin = "Europe/Berlin";

  it("suggests the next quarter in the field's zone, rolling over at midnight only for times", () => {
    expect(initialPicker("datetime-local", "", "", "", now, berlin))
      .toMatchObject({ today: "2026-12-31", day: "2027-01-01", time: "00:00" });
    expect(initialPicker("date", "", "", "", now, berlin).day).toBe("2026-12-31");
    expect(initialPicker("datetime-local", "", "", "", now, "America/Los_Angeles"))
      .toMatchObject({ day: "2026-12-31", time: "15:00" });
  });

  it("keeps precise stored times when opened and never rounds a date-only value", () => {
    expect(initialPicker("datetime-local", "2028-02-29T18:56", "", "", now, berlin))
      .toMatchObject({ day: "2028-02-29", time: "18:56" });
    expect(initialPicker("time", "08:07", "", "", now, berlin).time).toBe("08:07");
    expect(initialPicker("date", "2028-02-29", "", "", now, berlin).day).toBe("2028-02-29");
  });

  it("keeps navigation on valid dates at month ends and in leap years", () => {
    expect(shiftMonth("2028-01-31", 1)).toBe("2028-02-29");
    expect(shiftMonth("2028-02-29", 12)).toBe("2029-02-28");
    expect(shiftMonth("2026-01-31", -1)).toBe("2025-12-31");
    expect(shiftDay("2026-03-29", 1)).toBe("2026-03-30");
    expect(shiftDay("9999-12-31", 1)).toBe("9999-12-31");
    expect(initialPicker("date", "10000-12-31", "", "", now, berlin).day).toBe("2026-12-31");
  });

  it("respects both edges, even when no whole quarter fits", () => {
    const min = "2027-01-03T19:04";
    const max = "2027-01-05T18:53";
    expect(initialPicker("datetime-local", "", min, max, now, berlin))
      .toMatchObject({ day: "2027-01-03", time: "19:15" });
    expect(clockLimits("2027-01-04", min, max)).toEqual({ first: "00:00", last: "23:59" });
    expect(clockLimits("2027-01-05", min, max)).toEqual({ first: "00:00", last: "18:53" });
    expect(fitClock("20:30", "00:00", "18:53")).toBe("18:45");
    expect(fitClock("13:30", "23:56", "23:59")).toBe("23:56");
    expect(fitClock("08:00", "08:02", "08:09")).toBe("08:02");
    expect(fitClock("08:07", "08:02", "08:09")).toBe("08:07");
  });

  it("flags missing local times and permits repeated ones", () => {
    expect(skippedTime("2026-03-29T02:15", berlin)).toBe(true);
    expect(skippedTime("2026-10-25T02:15", berlin)).toBe(false);
    expect(skippedTime("2026-03-08T02:45", "America/Los_Angeles")).toBe(true);
    expect(skippedTime("2026-03-08T02:45", berlin)).toBe(false);
  });
});
