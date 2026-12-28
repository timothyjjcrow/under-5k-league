import { describe, expect, it } from "vitest";
import { INHOUSE_BUSY_MIN_GAMES, inhouseBusyTimes } from "./inhouse-busy";

const PT = "America/Los_Angeles";
// Monday 7 Dec 2026, 00:00 Pacific (PST, UTC-8).
const monday = Date.UTC(2026, 11, 7, 8);
/** `n` games on that week's day (0 = Monday) at a Pacific hour. */
const games = (n: number, day: number, hour: number, minute = 20) =>
  Array.from({ length: n }, () => new Date(monday + ((day * 24 + hour) * 60 + minute) * 60_000));
const night = (starts: Date[], day: string) =>
  inhouseBusyTimes(starts, PT)!.nights.find((n) => n.day === day)!.games;

describe("inhouseBusyTimes", () => {
  it("waits for enough games to mean something", () => {
    expect(inhouseBusyTimes(games(INHOUSE_BUSY_MIN_GAMES - 1, 4, 20), PT)).toBeNull();
    expect(inhouseBusyTimes(games(INHOUSE_BUSY_MIN_GAMES, 4, 20), PT)).not.toBeNull();
  });

  it("counts a game past midnight for the night before", () => {
    const starts = [...games(40, 4, 21), ...games(10, 5, 1), ...games(5, 5, 6)];
    expect(night(starts, "Fri")).toBe(50);
    expect(night(starts, "Sat")).toBe(5);
  });

  it("names one busiest night or two, never a tie it would have to break", () => {
    const week = (...counts: number[]) =>
      inhouseBusyTimes(counts.flatMap((n, day) => games(n, day, 20)), PT)!.busiest;
    expect(week(13, 9, 17, 19, 39, 27, 16)).toBe("Fridays and Saturdays are busiest.");
    expect(week(27, 9, 17, 19, 16, 13, 39)).toBe("Mondays and Sundays are busiest.");
    expect(week(20, 9, 20, 19, 39, 5, 16)).toBe("Fridays are busiest.");
    expect(week(30, 1, 30, 1, 30, 1, 1)).toBeNull();
  });

  it("gives the shortest stretch most games start in, across midnight", () => {
    const starts = [
      ...games(4, 0, 12), ...games(10, 4, 21), ...games(20, 4, 22), ...games(20, 4, 23), ...games(6, 5, 0),
    ];
    const { hours } = inhouseBusyTimes(starts, PT)!;
    // 50 of 60 fall in 21:00–24:00; no two hours reach 45.
    expect(hours).toEqual({
      from: new Date(monday + (4 * 24 + 21) * 3_600_000),
      to: new Date(monday + 5 * 24 * 3_600_000),
    });
  });

  it("names no hours when games are spread over the day", () => {
    const starts = Array.from({ length: 24 }, (_, hour) => games(3, 4, hour)).flat();
    expect(inhouseBusyTimes(starts, PT)!.hours).toBeNull();
  });
});
