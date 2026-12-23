import { describe, expect, it } from "vitest";
import { availableFor, emptyPlayTimes, hasCurrentPlayTimes, hasPlayTimes, parsePlayTimes, previewPlayTimes, rankPlayTimes } from "./play-times";
import { MAX_TIME_EXCEPTIONS, type PlayTimes } from "./play-time-types";

const MINUTE = 60_000;
const DAY = 1440 * MINUTE;
const at = (iso: string) => Date.parse(iso + "Z");
const block = (start = 0, end = 1440) => ({ start, end });
function everyDay(start = 0, end = 1440, zone = "UTC"): PlayTimes {
  const schedule = emptyPlayTimes(zone);
  schedule.week = schedule.week.map(() => [block(start, end)]);
  return schedule;
}

describe("private playing hours", () => {
  it("validates each timezone, including browser aliases, and keeps empty days independent", () => {
    const schedule = emptyPlayTimes("Asia/Katmandu");
    schedule.week[0].push(block());
    expect(schedule.week[1]).toEqual([]);
    expect(parsePlayTimes(schedule)).toEqual(schedule);
    for (const zone of [null, undefined, 4, " ", "America/Invalid", "+02:00", "UTC\n", "a".repeat(99)]) {
      expect(parsePlayTimes({ ...schedule, zone })).toBeNull();
    }
    expect(emptyPlayTimes("bogus").zone).toBe("UTC");
  });

  it("keeps available exception-only schedules, but ignores completely empty ones", () => {
    const schedule = emptyPlayTimes("UTC");
    expect(hasPlayTimes(schedule)).toBe(false);
    schedule.exceptions.push({ date: "2100-03-01", ranges: [] });
    expect(hasPlayTimes(schedule)).toBe(false);
    schedule.exceptions.push({ date: "2000-02-29", ranges: [block()] });
    expect(hasPlayTimes(schedule)).toBe(true);
    expect(parsePlayTimes(schedule)?.exceptions[0].date).toBe("2000-02-29");
    expect(schedule.exceptions[0].date).toBe("2100-03-01");
  });

  it("sorts adjacent windows without mutating the input, disallows overlap and non-grid times", () => {
    const schedule = emptyPlayTimes("UTC");
    schedule.week[3] = [block(720, 1440), block(0, 30), block(30, 720)];
    expect(parsePlayTimes(schedule)?.week[3]).toEqual([block(0, 30), block(30, 720), block(720, 1440)]);
    expect(schedule.week[3][0].start).toBe(720);
    for (const rows of [
      [block(30, 90), block(60, 120)], [block(30, 30)], [block(60, 30)], [block(-30, 90)],
      [block(1, 120)], [block(0, 61)], [block(0, NaN)], [block(0, 1470)], [block(1.5, 60)],
      [{ start: "0", end: 60 }], [{ start: 0, end: 120, note: "private" }], [null],
      Array.from({ length: 5 }, (_, i) => block(30 * i, 30 * (i + 1))),
    ]) {
      expect(parsePlayTimes({ ...schedule, week: [rows, [], [], [], [], [], []] })).toBeNull();
    }
  });

  it("rejects malformed profiles, duplicate dates and invalid or oversized exception sets", () => {
    const schedule = emptyPlayTimes("UTC");
    for (const raw of [null, "{}", [], { ...schedule, userId: "x" }, { ...schedule, week: [] },
      { ...schedule, week: Array(7) }, { ...schedule, exceptions: null }]) expect(parsePlayTimes(raw)).toBeNull();
    for (const date of ["1999-12-31", "2101-01-01", "2100-02-29", "2028-13-10", "2028-1-03", "2028-03-00"]) {
      expect(parsePlayTimes({ ...schedule, exceptions: [{ date, ranges: [] }] })).toBeNull();
    }
    const exceptions = Array.from({ length: MAX_TIME_EXCEPTIONS }, (_, i) => ({
      date: new Date(Date.UTC(2028, 0, i + 1)).toISOString().slice(0, 10), ranges: [],
    }));
    expect(parsePlayTimes({ ...schedule, exceptions })).toBeTruthy();
    expect(parsePlayTimes({ ...schedule, exceptions: [...exceptions, { date: "2029-01-01", ranges: [] }] })).toBeNull();
    expect(parsePlayTimes({ ...schedule, exceptions: [exceptions[0], exceptions[0]] })).toBeNull();
    expect(parsePlayTimes({ ...schedule, exceptions: [{ date: "2028-01-01", ranges: [block(90, 45)] }] })).toBeNull();
  });
});

describe("elapsed match duration in each player's own timezone", () => {
  it("requires the entire interval, including a partial last minute and a local date override", () => {
    const schedule = everyDay(1080, 1200);
    const ts = at("2026-12-15T18:00");
    expect(availableFor(schedule, ts, 120)).toBe(true);
    expect(availableFor(schedule, ts + 1, 120)).toBe(false);
    expect(availableFor(schedule, ts, 121)).toBe(false);
    schedule.exceptions.push({ date: "2026-12-15", ranges: [block(1080, 1110), block(1140, 1200)] });
    expect(availableFor(schedule, ts, 120)).toBe(false);
    expect(availableFor(schedule, ts, 30)).toBe(true);
    expect(availableFor(schedule, ts + DAY, 120)).toBe(true);
    expect(availableFor(schedule, ts, Infinity)).toBe(false);
    expect(availableFor(schedule, ts, 0)).toBe(false);
    expect(availableFor(schedule, NaN, 30)).toBe(false);
  });

  it("follows Sunday into Monday across consecutive blocks and honors all-day exceptions", () => {
    const schedule = emptyPlayTimes("Asia/Kathmandu");
    schedule.week[0] = [block(1380, 1410), block(1410, 1440)];
    schedule.week[1] = [block(0, 30)];
    const ts = at("2026-12-13T17:15"); // 23:00 on Sunday in Nepal
    expect(availableFor(schedule, ts, 90)).toBe(true);
    expect(availableFor(schedule, ts, 91)).toBe(false);
    schedule.exceptions.push({ date: "2026-12-14", ranges: [] });
    expect(availableFor(schedule, ts, 60)).toBe(true);
    expect(availableFor(schedule, ts, 61)).toBe(false);
  });

  it("does not count a missing hour as playing time in the US spring transition", () => {
    const schedule = everyDay(60, 240, "America/Los_Angeles");
    const ts = at("2026-03-08T09:00"); // 01:00 PST to 04:00 PDT is two real hours.
    expect(availableFor(schedule, ts, 120)).toBe(true);
    expect(availableFor(schedule, ts, 121)).toBe(false);
  });

  it("counts both copies of a repeated European hour, including a gap during the second copy", () => {
    const schedule = everyDay(120, 180, "Europe/Berlin");
    const ts = at("2026-10-25T00:00");
    expect(availableFor(schedule, ts, 120)).toBe(true);
    expect(availableFor(schedule, ts, 121)).toBe(false);
    schedule.week[0] = [block(150, 210)];
    expect(availableFor(schedule, ts + 30 * MINUTE, 60)).toBe(false);
    expect(availableFor(schedule, ts + 90 * MINUTE, 60)).toBe(true);
  });
});

const base = {
  home: [everyDay(), everyDay()], away: [everyDay(), everyDay()], seats: 10,
  minutes: 150, nowMs: at("2026-12-15T12:00"), kickoffMs: null, zone: "UTC",
  allowed: () => true,
};
describe("combined scheduling suggestions", () => {
  it("reveals nothing for a single side, fewer than four shared profiles or too few players", () => {
    expect(rankPlayTimes({ ...base, away: [] })).toEqual([]);
    expect(rankPlayTimes({ ...base, home: [everyDay(), emptyPlayTimes("UTC")] })).toEqual([]);
    expect(rankPlayTimes({ ...base, away: [everyDay(0, 30), everyDay(0, 60)] })).toEqual([]);
    expect(rankPlayTimes({ ...base, home: [everyDay(), everyDay(0, 30), everyDay(0, 60)],
      away: [everyDay(), everyDay(60, 90)] })).toEqual([]);
    expect(rankPlayTimes({ ...base, seats: 3 })).toEqual([]);
  });

  it("excludes expired date-only schedules from the privacy floor in each player’s own zone", () => {
    const nowMs = at("2026-12-16T02:00");
    const oneOff = (zone: string) => ({
      ...emptyPlayTimes(zone),
      exceptions: [{ date: "2026-12-15", ranges: [block(1080, 1440)] }, { date: "2027-01-01", ranges: [] }],
    });
    const us = oneOff("America/Los_Angeles"), eu = oneOff("Europe/Berlin");
    expect(hasCurrentPlayTimes(us, nowMs)).toBe(true);
    expect(hasCurrentPlayTimes(eu, nowMs)).toBe(false);
    expect(rankPlayTimes({ ...base, nowMs, home: [everyDay(), eu] })).toEqual([]);
    expect(rankPlayTimes({ ...base, nowMs, home: [everyDay(), us, eu] })[0])
      .toMatchObject({ available: 4, shared: 4 });
  });

  it("keeps the second copy of a repeated hour until the last playable minute ends", () => {
    const hours = emptyPlayTimes("Europe/Berlin");
    hours.exceptions.push({ date: "2026-10-25", ranges: [block(120, 150)] });
    expect(hasCurrentPlayTimes(hours, at("2026-10-25T00:45"))).toBe(true);
    expect(hasCurrentPlayTimes(hours, at("2026-10-25T01:29:59"))).toBe(true);
    expect(hasCurrentPlayTimes(hours, at("2026-10-25T01:30"))).toBe(false);
    hours.week[0] = [block(120, 150)];
    expect(hasCurrentPlayTimes(hours, at("2026-10-25T01:30"))).toBe(true);
  });

  it("honors lead time, half-hour grid, kickoff exclusion, calendar and horizon", () => {
    const first = base.nowMs + 120 * MINUTE;
    const kickoffMs = first + 30 * MINUTE;
    const permitted = [first - 30 * MINUTE, first, kickoffMs, first + 90 * MINUTE, first + 14 * DAY];
    expect(rankPlayTimes({ ...base, kickoffMs, allowed: t => permitted.includes(t) })).toEqual([
      { ts: first, available: 4, shared: 4, seats: 10 },
    ]);
    expect(rankPlayTimes({ ...base, nowMs: base.nowMs + 1, allowed: t => t === first })).toEqual([]);
    expect(rankPlayTimes({ ...base, allowed: t => t === first + 15 * MINUTE })).toEqual([]);
    expect(rankPlayTimes({ ...base, allowed: t => t === first + 15 * MINUTE, zone: "Asia/Kathmandu" })[0].ts)
      .toBe(first + 15 * MINUTE);
    expect(rankPlayTimes({ ...base, allowed: () => false })).toEqual([]);
  });

  it("uses full time windows across zones and admits exactly half the shared players", () => {
    const ts = at("2026-12-15T14:00");
    const picks = rankPlayTimes({
      ...base, allowed: t => ts === t, home: [everyDay(840, 990), everyDay(840, 960)],
      away: [everyDay(1170, 1350, "Asia/Kathmandu"), everyDay(1170, 1320, "Asia/Kathmandu")],
    });
    expect(picks).toEqual([{ ts, available: 2, shared: 4, seats: 10 }]);
  });

  it("favors total coverage, then a balanced split, and provides varied days without exposing either side", () => {
    const full = at("2026-12-18T18:00"), even = full - DAY, uneven = full - 2 * DAY;
    const player = (...days: string[]) => {
      const p = everyDay();
      p.exceptions = days.map(date => ({ date, ranges: [] }));
      return p;
    };
    const suggestions = rankPlayTimes({
      ...base,
      allowed: t => [full, even, uneven].includes(t),
      home: [player(), player(), player("2026-12-17")],
      away: [player(), player("2026-12-16"), player("2026-12-16", "2026-12-17")],
    });
    expect(suggestions).toEqual([
      { ts: full, available: 6, shared: 6, seats: 10 },
      { ts: even, available: 4, shared: 6, seats: 10 },
      { ts: uneven, available: 4, shared: 6, seats: 10 },
    ]);
    const broad = rankPlayTimes(base);
    expect(broad).toHaveLength(6);
    expect(new Set(broad.map(p => Math.floor(p.ts / DAY))).size).toBe(6);
  });
});

describe("private series preview", () => {
  it("finds the first complete fit on each date, respects lead time and skips days off", () => {
    const schedule = everyDay(1080, 1320);
    schedule.exceptions.push({ date: "2026-12-16", ranges: [] });
    const now = at("2026-12-15T16:01");
    expect(previewPlayTimes(schedule, now, 210, "UTC")).toEqual([
      at("2026-12-15T18:30"), at("2026-12-17T18:00"), at("2026-12-18T18:00"),
    ]);
    expect(previewPlayTimes(schedule, now, 330, "UTC")).toEqual([]);
    expect(previewPlayTimes(schedule, now, 0, "UTC")).toEqual([]);
  });

  it("aligns quarter-offset players with league half hours and checks the next date for overnight play", () => {
    const schedule = emptyPlayTimes("Asia/Kathmandu");
    schedule.exceptions = [
      { date: "2026-12-13", ranges: [block(1380, 1440)] },
      { date: "2026-12-14", ranges: [block(0, 60)] },
    ];
    const now = at("2026-12-13T00:00");
    expect(previewPlayTimes(schedule, now, 90, "Europe/Berlin")).toEqual([at("2026-12-13T17:30")]);
    schedule.exceptions[1].ranges = [];
    expect(previewPlayTimes(schedule, now, 90, "Europe/Berlin")).toEqual([]);
  });

  it("respects a spring clock change and the fourteen-day horizon", () => {
    const schedule = emptyPlayTimes("America/New_York");
    schedule.exceptions = [
      { date: "2026-03-08", ranges: [block(60, 240)] },
      { date: "2026-03-25", ranges: [block(0, 1440)] },
    ];
    const now = at("2026-03-07T00:00");
    expect(previewPlayTimes(schedule, now, 120, "America/Los_Angeles")).toEqual([at("2026-03-08T06:00")]);
    expect(previewPlayTimes(schedule, now, 150, "America/Los_Angeles")).toEqual([]);
  });
});
