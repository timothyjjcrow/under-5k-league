import { epochToZonedDatetimeLocal, zonedDatetimeLocalToEpoch } from "@/lib/zoned-time";

export type PickerKind = "date" | "time" | "datetime-local";
export const quarters = ["00", "15", "30", "45"];
export const hours = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, "0"));

// Date keys are calendar days. Do arithmetic on the UTC representation of
// the key so a clock change in either the viewer's or the league's zone
// can never skip or duplicate a day.
function dayKey(date: Date) {
  if (date.getUTCFullYear() > 9999) return "9999-12-31";
  if (date.getUTCFullYear() < 1) return "0001-01-01";
  return date.toISOString().slice(0, 10);
}

export function daysInMonth(day: string) {
  const date = new Date(day);
  date.setUTCMonth(date.getUTCMonth() + 1, 0);
  return date.getUTCDate();
}

export function shiftDay(day: string, days: number) {
  const date = new Date(day);
  date.setUTCDate(date.getUTCDate() + days);
  return dayKey(date);
}

export function shiftMonth(day: string, months: number) {
  const date = new Date(day);
  const target = date.getUTCMonth() + months;
  const last = new Date(date).setUTCMonth(target + 1, 0);
  date.setUTCMonth(target, Math.min(date.getUTCDate(), new Date(last).getUTCDate()));
  return dayKey(date);
}

export function wallClock(ms: number, zone?: string) {
  if (zone) return epochToZonedDatetimeLocal(ms, zone);
  return new Date(ms - new Date(ms).getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

// A missing hour at the spring transition would otherwise silently change
// the chosen wall clock. Keep the app's existing earlier pass for a repeat.
export function skippedTime(value: string, zone?: string) {
  const ms = zone ? zonedDatetimeLocalToEpoch(value, zone) : Date.parse(value);
  return ms == null || !Number.isFinite(ms) || wallClock(ms, zone) !== value;
}

export function clamp(value: string, min: string, max: string) {
  return min && value < min ? min : max && value > max ? max : value;
}

export function clockLimits(day: string, min: string, max: string) {
  return {
    first: min.startsWith(day + "T") ? min.slice(11, 16) : "00:00",
    last: max.startsWith(day + "T") ? max.slice(11, 16) : "23:59",
  };
}

// Prefer a quarter hour when switching to a bounded day. Keep the exact
// minute if already valid, or if the window is narrower than a quarter.
export function fitClock(time: string, first: string, last: string) {
  if (time >= first && time <= last) return time;
  const boundary = time < first ? first : last;
  const minutes = Number(boundary.slice(0, 2)) * 60 + Number(boundary.slice(3));
  const round = time < first ? Math.ceil : Math.floor;
  const slot = round(minutes / 15) * 15;
  const rounded = String(Math.floor(slot / 60)).padStart(2, "0") + ":" + quarters[(slot % 60) / 15];
  return rounded < first || rounded > last ? boundary : rounded;
}

export function initialPicker(kind: PickerKind, value: string, min: string, max: string, now: number, zone?: string) {
  const today = wallClock(now, zone).slice(0, 10);
  const quarter = 15 * 60_000;
  const next = wallClock((Math.floor(now / quarter) + 1) * quarter, zone);
  const firstDay = /^\d{4}-/.test(min) ? min.slice(0, 10) : "0001-01-01";
  const lastDay = /^\d{4}-/.test(max) ? max.slice(0, 10) : "9999-12-31";
  const initial = kind === "date" ? today : next.slice(0, 10);
  const day = clamp(kind !== "time" && /^\d{4}-/.test(value) ? value.slice(0, 10) : initial, firstDay, lastDay);
  const time = kind === "time" ? value : value.split("T")[1]?.slice(0, 5);
  const { first, last } = clockLimits(day, min, max);
  return { today, day, firstDay, lastDay, min, max, time: fitClock(time || next.slice(11), first, last) };
}
