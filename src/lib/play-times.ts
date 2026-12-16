import {
  MAX_DAILY_RANGES, MAX_TIME_EXCEPTIONS,
  type PlayTimes, type TimeException, type TimeRange, type TimeSuggestion,
} from "./play-time-types";
import { wallTime, zoneFormatter } from "./zoned-time";
import { SUGGESTION_MIN_LEAD_MS } from "./reschedule-ready-check";

const MINUTE = 60_000;
const DAY = 1440;
const HORIZON = 14 * DAY;
const zones = new Map<string, Intl.DateTimeFormat>();

function formatter(zone: unknown) {
  if (typeof zone !== "string" || zone.length > 96 || !/^[A-Za-z][A-Za-z0-9_+/-]*$/.test(zone)) return null;
  const known = zones.get(zone);
  if (known) return known;
  try {
    const format = zoneFormatter(zone);
    if (zones.size >= 32) zones.delete(zones.keys().next().value!);
    zones.set(zone, format);
    return format;
  } catch { return null; }
}

function record(value: unknown, keys: string[]): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return (proto === null || proto === Object.prototype) &&
    Object.keys(value).length === keys.length && keys.every(k => Object.hasOwn(value, k));
}

function boundary(n: unknown): n is number {
  return typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= DAY && n % 30 === 0;
}

function dailyRanges(raw: unknown): TimeRange[] | null {
  if (!Array.isArray(raw) || raw.length > MAX_DAILY_RANGES) return null;
  const ranges: TimeRange[] = [];
  for (const row of raw) {
    if (!record(row, ["start", "end"]) || !boundary(row.start) || !boundary(row.end) || row.start >= row.end) return null;
    ranges.push({ start: row.start, end: row.end });
  }
  ranges.sort((a, b) => a.start - b.start);
  if (ranges.some((r, i) => i > 0 && r.start < ranges[i - 1].end)) return null;
  return ranges;
}

function calendarDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^(20\d\d|2100)-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

export function emptyPlayTimes(zone: string): PlayTimes {
  return { zone: formatter(zone) ? zone : "UTC", week: Array.from({ length: 7 }, () => []), exceptions: [] };
}

export function parsePlayTimes(raw: unknown): PlayTimes | null {
  if (!record(raw, ["zone", "week", "exceptions"]) || typeof raw.zone !== "string" || !formatter(raw.zone) ||
      !Array.isArray(raw.week) || raw.week.length !== 7 ||
      !Array.isArray(raw.exceptions) || raw.exceptions.length > MAX_TIME_EXCEPTIONS) return null;
  const week: TimeRange[][] = [], exceptions: TimeException[] = [];
  for (const day of raw.week) {
    const ranges = dailyRanges(day);
    if (!ranges) return null;
    week.push(ranges);
  }
  const dates = new Set<string>();
  for (const entry of raw.exceptions) {
    if (!record(entry, ["date", "ranges"]) || !calendarDate(entry.date) || dates.has(entry.date)) return null;
    const ranges = dailyRanges(entry.ranges);
    if (!ranges) return null;
    dates.add(entry.date);
    exceptions.push({ date: entry.date, ranges });
  }
  exceptions.sort((a, b) => a.date.localeCompare(b.date));
  return { zone: raw.zone, week, exceptions };
}

export function hasPlayTimes(schedule: PlayTimes) {
  return schedule.week.some(day => day.length > 0) || schedule.exceptions.some(entry => entry.ranges.length > 0);
}

/** Map elapsed minutes to local calendar minutes. Sample hourly offsets once
 * per zone. Within a clock-change hour, resolve every minute individually so
 * a repeated hour counts twice and a skipped hour consumes no playing time. */
function wallGrid(zone: string, start: number, count: number) {
  const format = formatter(zone)!;
  const local = (index: number) => wallTime(new Date((start + index) * MINUTE), format) / MINUTE;
  const grid = new Float64Array(count);
  let first = local(0);
  for (let i = 0; i < count; i += 60) {
    const end = Math.min(i + 60, count);
    const last = local(end);
    const sameOffset = last - first === end - i;
    for (let j = i; j < end; j++) grid[j] = sameOffset ? first + j - i : local(j);
    first = last;
  }
  return grid;
}

function mask(ranges: TimeRange[]) {
  const day = new Uint8Array(48);
  for (const r of ranges) day.fill(1, r.start / 30, r.end / 30);
  return day;
}

/** Consecutive available real minutes from every candidate start. A window
 * can cross adjacent ranges or midnight, including a new local exception. */
function coverage(schedule: PlayTimes, grid: Float64Array) {
  const week = schedule.week.map(mask);
  const exceptions = new Map(schedule.exceptions.map(e =>
    [Date.parse(e.date + "T00:00:00Z") / (MINUTE * DAY), mask(e.ranges)]));
  const remaining = new Uint16Array(grid.length + 1);
  for (let i = grid.length - 1; i >= 0; i--) {
    const day = Math.floor(grid[i] / DAY);
    // Day 0 on the UTC calendar was a Thursday. Sunday has index 0.
    const blocks = exceptions.get(day) ?? week[((day + 4) % 7 + 7) % 7];
    if (blocks[Math.floor((grid[i] - day * DAY) / 30)]) remaining[i] = remaining[i + 1] + 1;
  }
  return remaining;
}

function validSpan(ts: number, minutes: number) {
  return Number.isSafeInteger(ts) && Math.abs(ts) < 8.63e15 &&
    Number.isInteger(minutes) && minutes > 0 && minutes <= HORIZON;
}

export function availableFor(schedule: PlayTimes, ts: number, minutes: number): boolean {
  if (!validSpan(ts, minutes)) return false;
  const parsed = parsePlayTimes(schedule);
  if (!parsed || !hasPlayTimes(parsed)) return false;
  const start = Math.floor(ts / MINUTE);
  const count = Math.ceil((ts + minutes * MINUTE) / MINUTE) - start;
  return coverage(parsed, wallGrid(parsed.zone, start, count))[0] === count;
}

/** A player's own draft, evaluated entirely on-device. Show the earliest
 * full series on up to three local dates. Use the same lead time, league
 * half-hour boundaries and elapsed-time checks as the captain suggestions. */
export function previewPlayTimes(schedule: PlayTimes, nowMs: number, minutes: number, leagueZone: string) {
  const starts: number[] = [];
  const parsed = parsePlayTimes(schedule);
  if (!parsed || !hasPlayTimes(parsed) || !validSpan(nowMs, minutes) || !formatter(leagueZone)) return starts;
  const start = Math.ceil((nowMs + SUGGESTION_MIN_LEAD_MS) / MINUTE);
  const local = wallGrid(parsed.zone, start, HORIZON + minutes);
  const league = parsed.zone === leagueZone ? local : wallGrid(leagueZone, start, HORIZON);
  const lengths = coverage(parsed, local);
  const dates = new Set<number>();
  for (let i = 0; i < HORIZON && starts.length < 3; i++) {
    if (league[i] % 30 || lengths[i] < minutes) continue;
    const day = Math.floor(local[i] / DAY);
    if (dates.has(day)) continue;
    dates.add(day);
    starts.push((start + i) * MINUTE);
  }
  return starts;
}

type Request = {
  home: PlayTimes[]; away: PlayTimes[]; seats: number; minutes: number;
  nowMs: number; kickoffMs: number | null; zone: string; allowed: (ts: number) => boolean;
};

/** A one-off schedule stops counting toward the privacy minimum when its
 * final playable minute has passed in that player's zone. A future day off
 * alone cannot extend it. Keep the underlying schedule for the player. */
export function hasCurrentPlayTimes(schedule: PlayTimes, nowMs: number) {
  if (!validSpan(nowMs, 1)) return false;
  if (schedule.week.some(day => day.length > 0)) return true;
  const format = formatter(schedule.zone);
  if (!format) return false;
  const today = new Date(wallTime(new Date(nowMs), format)).toISOString().slice(0, 10);
  const dates = schedule.exceptions.filter(row => row.ranges.length);
  if (dates.some(row => row.date > today)) return true;
  if (!dates.some(row => row.date === today)) return false;
  // A repeated hour may still be ahead, even if the wall clock is past
  // the last window. Check the remaining local date in elapsed minutes.
  const grid = wallGrid(schedule.zone, Math.floor(nowMs / MINUTE), 2 * DAY);
  return coverage(schedule, grid).some(length => length > 0);
}

function sharedSchedules(rows: PlayTimes[], nowMs: number) {
  return rows.map(parsePlayTimes).filter((s): s is PlayTimes => !!s && hasCurrentPlayTimes(s, nowMs));
}

/** Captains receive only combined counts. No individual answers or saved
 * schedules are part of the suggestion. The normal ready check still decides. */
export function rankPlayTimes(request: Request): TimeSuggestion[] {
  const { seats, minutes, nowMs, kickoffMs, zone, allowed } = request;
  if (!validSpan(nowMs, minutes) || !formatter(zone) || !Number.isInteger(seats) || seats < 4) return [];
  const home = sharedSchedules(request.home, nowMs), away = sharedSchedules(request.away, nowMs);
  const shared = home.length + away.length;
  if (shared < 4 || shared > seats || !home.length || !away.length) return [];
  const start = Math.ceil((nowMs + SUGGESTION_MIN_LEAD_MS) / MINUTE);
  const grids = new Map<string, Float64Array>();
  function grid(zone: string) {
    let slots = grids.get(zone);
    if (!slots) {
      slots = wallGrid(zone, start, HORIZON + minutes);
      grids.set(zone, slots);
    }
    return slots;
  }

  const league = grid(zone);
  const options = [];
  for (let i = 0; i < HORIZON; i++) {
    if (league[i] % 30) continue;
    const ts = (start + i) * MINUTE;
    if (ts !== kickoffMs && allowed(ts)) options.push({ ts, i, day: Math.floor(league[i] / DAY), h: 0, a: 0 });
  }
  if (!options.length) return [];
  for (const [side, rows] of [["h", home], ["a", away]] as const) {
    for (const row of rows) {
      const lengths = coverage(row, grid(row.zone));
      for (const option of options) if (lengths[option.i] >= minutes) option[side]++;
    }
  }
  const eligible = options.filter(o => o.h && o.a && (o.h + o.a) * 2 >= shared);
  const near = Math.max(kickoffMs ?? nowMs, nowMs);
  const perDay = new Map<number, number>();
  const picks: TimeSuggestion[] = [];
  // Vary the day among equally good slots. Avoid crowding a single evening
  // with small variations of the same option, including either side of DST.
  while (eligible.length && picks.length < 6) {
    eligible.sort((a, b) =>
      b.h + b.a - a.h - a.a ||
      Math.min(b.h, b.a) - Math.min(a.h, a.a) ||
      (perDay.get(a.day) ?? 0) - (perDay.get(b.day) ?? 0) ||
      Math.abs(a.ts - near) - Math.abs(b.ts - near) || a.ts - b.ts);
    const best = eligible[0];
    picks.push({ ts: best.ts, available: best.h + best.a, shared, seats });
    perDay.set(best.day, (perDay.get(best.day) ?? 0) + 1);
    for (let i = eligible.length - 1; i >= 0; i--) {
      const other = eligible[i];
      if (Math.abs(best.i - other.i) < 120 || Math.abs(league[best.i] - league[other.i]) < 120) eligible.splice(i, 1);
    }
  }
  return picks;
}
