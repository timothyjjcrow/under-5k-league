import { describe, expect, it } from "vitest";
import { commitmentsFor, clashAt, nextFreeTime } from "./schedule-preview";

describe("captain scrim calendar", () => {
  const hour = 3_600_000;
  const match = { id: "game", homeTeamId: "b", awayTeamId: "a", status: "SCHEDULED", scheduledAt: new Date(0) };
  const booking = { id: "practice", hostTeamId: "b", opponentTeamId: "a", status: "SCHEDULED", scheduledAt: new Date(7 * hour) };
  const events = commitmentsFor("a", [match], [booking]);

  it("includes either side and only conflicts that actually reserve time", () => {
    expect(commitmentsFor("b", [match], [booking])).toEqual(events);
    expect(commitmentsFor("c", [match], [booking])).toEqual([]);
    expect(commitmentsFor("a", [
      { ...match, scheduledAt: null }, { ...match, status: "COMPLETED" },
    ], [
      { ...booking, status: "OPEN" }, { ...booking, status: "CANCELLED" },
      { ...booking, status: "COMPLETED" },
    ])).toEqual([]);
    expect(commitmentsFor("a", [{ ...match, status: "LIVE" }], [{ ...booking, status: "LIVE" }])).toEqual(events);
  });

  it("includes both endpoints and suggests a free quarter after adjacent blocks", () => {
    expect(clashAt(events, -4 * hour - 1)).toBeUndefined();
    expect(clashAt(events, -4 * hour)?.href).toBe("/matches/game");
    expect(clashAt(events, 11 * hour)?.href).toBe("/scrims/practice");
    const free = nextFreeTime(events, 0);
    expect(free).toBe(11.25 * hour);
    expect(clashAt(events, free)).toBeUndefined();
  });
});
