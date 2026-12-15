import { describe, expect, it } from "vitest";
import { DEFAULT_DOUBLE_SETTINGS } from "./double-elimination";
import { upcomingDoubleRoundNight } from "./double-round-night";

describe("the live double-elimination calendar", () => {
  const zone = "Europe/Berlin";
  const first = new Date("2026-10-03T18:00:00Z"); // 20:00 Berlin
  const opening = { week: 4, scheduledAt: new Date("2026-10-24T18:00:00Z") };
  const next = (round: number, fixtures = [opening], breaks: string[] = []) =>
    upcomingDoubleRoundNight(first, fixtures, round, DEFAULT_DOUBLE_SETTINGS, breaks, 0, zone);

  it("uses the actual opening after extra tiebreakers and skips a break across DST", () => {
    expect(next(1, [{ ...opening, week: 5 }], ["2026-11-07"])).toEqual({
      week: 6, scheduledAt: new Date("2026-11-14T19:00:00Z"),
    });
  });

  it("keeps the doubleheader together when the early series has to roll forward", () => {
    const semifinal = upcomingDoubleRoundNight(
      first, [opening], 3, DEFAULT_DOUBLE_SETTINGS, [], Date.parse("2026-11-15T00:00:00Z"), zone,
    );
    expect(semifinal).toEqual({ week: 7, scheduledAt: new Date("2026-11-21T15:00:00Z") });
    const final = next(4, [opening, semifinal]);
    expect(final).toEqual({ week: 7, scheduledAt: new Date("2026-11-21T19:00:00Z") });
    expect(next(5, [opening, semifinal, final]).scheduledAt)
      .toEqual(new Date("2026-11-28T19:00:00Z"));
  });

  it("leaves four hours after a moved semifinal, rolling past breaks if necessary", () => {
    const semifinal = { week: 7, scheduledAt: new Date("2026-11-14T16:00:00Z") };
    expect(next(4, [opening, semifinal], ["2026-11-21"])).toEqual({
      week: 7, scheduledAt: new Date("2026-11-28T19:00:00Z"),
    });
  });
});
