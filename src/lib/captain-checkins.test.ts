import { describe, expect, it } from "vitest";
import { CHASE_CHECKINS_HOURS, checkinsMissingLine, nextCheckinFixture } from "./captain-checkins";

const NOW = Date.UTC(2026, 11, 27, 12);
const HOUR = 3600_000;
const match = (id: string, hours: number | null, data = {}) => ({
  id,
  status: "SCHEDULED",
  scheduledAt: hours === null ? null : new Date(NOW + hours * HOUR),
  homeTeamId: "us",
  awayTeamId: "them",
  ...data,
});
const next = (matches: ReturnType<typeof match>[], status = "REGULAR_SEASON") =>
  nextCheckinFixture(matches, "us", status, "COMPLETE", NOW)?.id ?? null;

describe("nextCheckinFixture", () => {
  it("picks the team's soonest match inside the window, whatever the order", () => {
    expect(next([match("later", 60), match("soon", 20)])).toBe("soon");
    expect(next([match("away", 20, { homeTeamId: "them", awayTeamId: "us" })])).toBe("away");
  });

  it("waits until kickoff is close, and drops a match that is over", () => {
    expect(next([match("m", CHASE_CHECKINS_HOURS)])).toBe("m");
    expect(next([match("m", CHASE_CHECKINS_HOURS + 1)])).toBeNull();
    expect(next([match("m", -1)])).toBe("m");
    // Yesterday's unreported match must not hide tonight's.
    expect(next([match("old", -20), match("tonight", 6)])).toBe("tonight");
  });

  it("ignores other teams, untimed, live and finished matches, and other phases", () => {
    expect(next([match("m", 20, { homeTeamId: "x" })])).toBeNull();
    expect(next([match("m", null)])).toBeNull();
    expect(next([match("m", 1, { status: "LIVE" })])).toBeNull();
    expect(next([match("m", 1, { status: "COMPLETED" })])).toBeNull();
    expect(next([match("m", 20)], "SIGNUPS")).toBeNull();
  });
});

it("counts who hasn't checked in", () => {
  expect(checkinsMissingLine(3, 5)).toBe("3 of 5 haven't checked in");
  expect(checkinsMissingLine(1, 5)).toBe("1 of 5 hasn't checked in");
});
