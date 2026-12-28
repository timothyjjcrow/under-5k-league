// When inhouse games get played: the busiest nights and the hours most of
// them start in, for the card under the queue. Pure.

import { INHOUSE_NIGHT_ENDS_HOUR } from "./inhouse-history";

const HOUR_MS = 3_600_000;

/** How far back the card counts: recent enough to describe next week. */
export const INHOUSE_BUSY_WEEKS = 12;

/** Too few games say more about luck than about a habit. */
export const INHOUSE_BUSY_MIN_GAMES = 50;

/** The share of games "most games" has to cover. */
const MOST = 0.75;
/** A wider spread than this is no use to someone choosing when to come. */
const MAX_SPAN_HOURS = 10;

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;
const PLURAL: Record<(typeof WEEKDAYS)[number], string> = {
  Mon: "Mondays", Tue: "Tuesdays", Wed: "Wednesdays", Thu: "Thursdays",
  Fri: "Fridays", Sat: "Saturdays", Sun: "Sundays",
};

export type InhouseBusyTimes = {
  total: number;
  /** Monday first. A game before 6 AM counts for the night before. */
  nights: { day: (typeof WEEKDAYS)[number]; games: number }[];
  /** "Fridays and Saturdays are busiest.", or null when no night stands out. */
  busiest: string | null;
  /**
   * The shortest stretch most games start in, as real moments of the latest
   * such night, so each viewer reads them on their own clock. Null when games
   * are spread too thin over the day to name one.
   */
  hours: { from: Date; to: Date } | null;
};

/** Null under the minimum: the card then waits. */
export function inhouseBusyTimes(
  starts: readonly Date[],
  timeZone: string,
): InhouseBusyTimes | null {
  if (starts.length < INHOUSE_BUSY_MIN_GAMES) return null;
  const clock = new Intl.DateTimeFormat("en-US", {
    timeZone, weekday: "short", hour: "numeric", hourCycle: "h23",
  });
  const read = (at: Date) => {
    const parts = clock.formatToParts(at);
    const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
    return { day: part("weekday"), hour: Number(part("hour")) };
  };
  const byDay = new Map<string, number>();
  const byHour = Array<number>(24).fill(0);
  for (const at of starts) {
    byHour[read(at).hour]++;
    const { day } = read(new Date(at.getTime() - INHOUSE_NIGHT_ENDS_HOUR * HOUR_MS));
    byDay.set(day, (byDay.get(day) ?? 0) + 1);
  }
  const nights = WEEKDAYS.map((day) => ({ day, games: byDay.get(day) ?? 0 }));
  return {
    total: starts.length,
    nights,
    busiest: busiestLine(nights),
    hours: busyHours(starts, byHour, (at) => read(at).hour),
  };
}

/** Names one night or two, and only nights that beat every other. */
function busiestLine(nights: InhouseBusyTimes["nights"]): string | null {
  const [first, second, third] = [...nights].sort((a, b) => b.games - a.games);
  if (second.games > third.games) {
    const pair = nights.filter((n) => n === first || n === second);
    return `${PLURAL[pair[0].day]} and ${PLURAL[pair[1].day]} are busiest.`;
  }
  return first.games > second.games ? `${PLURAL[first.day]} are busiest.` : null;
}

function busyHours(
  starts: readonly Date[],
  byHour: readonly number[],
  hourOf: (at: Date) => number,
): InhouseBusyTimes["hours"] {
  for (let span = 1; span <= MAX_SPAN_HOURS; span++) {
    let best = { from: 0, games: -1 };
    for (let from = 0; from < 24; from++) {
      let games = 0;
      for (let i = 0; i < span; i++) games += byHour[(from + i) % 24];
      if (games > best.games) best = { from, games };
    }
    if (best.games < starts.length * MOST) continue;
    // Anchor on the latest game inside the stretch, so the times carry that
    // day's offset and a viewer elsewhere reads their own hours.
    const into = (at: Date) => (hourOf(at) - best.from + 24) % 24;
    const latest = Math.max(
      ...starts.filter((at) => into(at) < span).map((at) => at.getTime()),
    );
    const from = Math.floor(latest / HOUR_MS) * HOUR_MS - into(new Date(latest)) * HOUR_MS;
    return { from: new Date(from), to: new Date(from + span * HOUR_MS) };
  }
  return null;
}
