import { MAX_DAILY_RANGES, MAX_TIME_EXCEPTIONS, type PlayTimes, type TimeRange } from "./play-time-types";
import { emptyPlayTimes, parsePlayTimes } from "./play-times";
import { parseDatetimeLocal } from "./zoned-time";

export const evening: TimeRange = { start: 18 * 60, end: 22 * 60 };
export const workdays = [1, 2, 3, 4, 5];
export const weekend = [6, 0];

/** Prefer a following range, then an earlier gap. A second click never
 * shortens or displaces the player's original hours. */
export function nextPlayRange(ranges: TimeRange[]): TimeRange | null {
  if (ranges.length >= MAX_DAILY_RANGES) return null;
  if (!ranges.length) return { ...evening };
  for (let i = ranges.length; i >= 0; i--) {
    const start = ranges[i - 1]?.end ?? 0;
    const end = ranges[i]?.start ?? 1440;
    if (end - start < 30) continue;
    const width = Math.min(240, end - start);
    return i === ranges.length ? { start, end: start + width } : { start: end - width, end };
  }
  return null;
}

export function applyHours(week: TimeRange[][], days: number[], hours: TimeRange[], emptyOnly = false) {
  return week.map((existing, day) => {
    if ((emptyOnly && existing.length) || !days.includes(day)) return existing;
    return hours.map(range => ({ ...range }));
  });
}

export function addTimeException(value: PlayTimes, date: string, available: boolean) {
  if (value.exceptions.length >= MAX_TIME_EXCEPTIONS) {
    return { error: "Remove an older date to add another exception." } as const;
  }
  const utc = parseDatetimeLocal(date + "T00:00");
  if (utc == null || date < "2000-01-01" || date > "2100-12-31") {
    return { error: "Choose a valid calendar date from 2000 through 2100." } as const;
  }
  if (value.exceptions.some(row => row.date === date)) {
    return { error: "This date already has an exception. Edit its hours below." } as const;
  }
  const day = value.week[new Date(utc).getUTCDay()];
  const ranges = available ? (day.length ? day : [evening]).map(range => ({ ...range })) : [];
  const exceptions = [...value.exceptions, { date, ranges }].sort((a, b) => a.date.localeCompare(b.date));
  return { exceptions } as const;
}

export const days = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

export function clock(minutes: number) {
  return String(Math.floor(minutes / 60)).padStart(2, "0") + (minutes % 60 ? ":30" : ":00");
}

function describe(ranges: TimeRange[] | undefined) {
  if (!ranges) return "Usual hours";
  return ranges.map(r => clock(r.start) + "–" + clock(r.end)).join(", ") || "Unavailable";
}

/** Resolve independent edits by local day. A missing date uses the recurring
 * week, whereas an explicit empty list means the player took that date off.
 * Changing zones can move every slot and therefore requires manual review. */
export function reviewHours(original: PlayTimes | null, mine: PlayTimes, latest: PlayTimes) {
  const base = original ?? emptyPlayTimes(mine.zone);
  const differences: [string, string, string][] = [];
  let safe = mine.zone === latest.zone && base.zone === mine.zone;
  if (mine.zone !== latest.zone) differences.push(["Time zone", mine.zone, latest.zone]);
  function day(label: string, old: TimeRange[] | undefined, draft: TimeRange[] | undefined, saved: TimeRange[] | undefined) {
    const left = JSON.stringify(draft), right = JSON.stringify(saved);
    if (left === right) return draft;
    differences.push([label, describe(draft), describe(saved)]);
    if (JSON.stringify(old) === left) return saved;
    if (JSON.stringify(old) !== right) safe = false;
    return draft;
  }
  const week = base.week.map((old, i) => day(days[i], old, mine.week[i], latest.week[i]));
  const dates = (hours: PlayTimes) => new Map(hours.exceptions.map(row => [row.date, row.ranges]));
  const a = dates(base), b = dates(mine), c = dates(latest);
  const exceptions = [...new Set([...b.keys(), ...c.keys()])].sort().flatMap(date => {
    const ranges = day(date, a.get(date), b.get(date), c.get(date));
    return ranges ? [{ date, ranges }] : [];
  });
  return { differences, merged: safe ? parsePlayTimes({ zone: mine.zone, week, exceptions }) : null };
}
