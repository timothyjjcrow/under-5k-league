import { FIXTURE_CONFLICT_WINDOW_MS, RESCHEDULE_MAX_AHEAD_MS } from "@/lib/schedule";
import { SCRIM_COLLISION_WINDOW_MS } from "@/lib/scrim-schedule-conflict";
import { standinConflict } from "@/lib/standin";
import type { ReadyCheckOptionView } from "@/lib/reschedule-ready-check";

/** Captain-only snapshot. The service checks the live calendar again on write. */
export type ProposalCalendar = {
  week: number;
  fixturesMs: number[];
  scrimsMs: number[];
  cover: { name: string; week: number; kickoffMs: number | null }[];
};

/** A captain can ask privately before opening the ready check. Include
 * only timestamps, never handles, names, notes or the list of missing votes. */
export function discordTimeDraft(times: readonly number[], kickoffMs: number | null): string {
  const stamp = (ms: number) => `<t:${Math.floor(ms / 1000)}:F>`;
  const match = kickoffMs === null ? "our match" : `our match on ${stamp(kickoffMs)}`;
  const question = times.length === 1 ? "Would this time work" : "Which times would work";
  return [`${question} for ${match}?`, ...times.map((ms) => `• ${stamp(ms)}`)].join("\n");
}

export function timeProblem(
  ts: number,
  limits: {
    calendar: ProposalCalendar;
    minTs: number;
    maxTs: number | null;
    kickoffMs: number | null;
  },
): string | null {
  const { calendar, minTs, maxTs, kickoffMs } = limits;
  if (ts < minTs) return "Pick a future time.";
  if (ts === kickoffMs) return "This is the current kickoff.";
  if (ts > minTs + RESCHEDULE_MAX_AHEAD_MS) return "Too far ahead. Check the year.";
  if (maxTs !== null && ts > maxTs) return "Pick a time before the regular season ends.";
  // The service treats the exact boundary differently for matches and scrims.
  if (calendar.scrimsMs.some((t) => Math.abs(t - ts) <= SCRIM_COLLISION_WINDOW_MS))
    return `Leave more than ${SCRIM_COLLISION_WINDOW_MS / 3_600_000} hours from a booked scrim.`;
  if (calendar.fixturesMs.some((t) => Math.abs(t - ts) < FIXTURE_CONFLICT_WINDOW_MS))
    return `Leave at least ${FIXTURE_CONFLICT_WINDOW_MS / 3_600_000} hours from another match.`;
  return null;
}

/** Cover can be rearranged. Flag a double booking without blocking the move. */
export function coverClashes(ts: number, calendar: ProposalCalendar): string[] {
  const target = { week: calendar.week, scheduledAt: new Date(ts) };
  const names = calendar.cover.flatMap(({ name, week, kickoffMs }) =>
    standinConflict(target, { week, scheduledAt: kickoffMs === null ? null : new Date(kickoffMs) })
      ? [name]
      : [],
  );
  return [...new Set(names)];
}

/** As in lockInReschedule, locking counts as yes only if the captain
 * hasn't voted. A captain with a standin doesn't occupy a seat. */
export function lockImpact(option: Pick<ReadyCheckOptionView, "home" | "away" | "myAnswer">) {
  const seats = [...option.home.seats, ...option.away.seats];
  const waiting = seats.filter((seat) => seat.answer === null && !seat.me).length;
  const out = option.home.out + option.away.out;
  const own = seats.some((s) => s.me)
    ? option.myAnswer === "out"
      ? "You’ll stay checked out. Arrange cover."
      : option.myAnswer === null
        ? "Locking checks you in."
        : null
    : null;
  return { waiting, out, own };
}
