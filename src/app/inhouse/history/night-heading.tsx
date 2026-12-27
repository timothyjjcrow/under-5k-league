"use client";

import { useSyncExternalStore } from "react";
import { inhouseNight } from "@/lib/inhouse-history";

const never = () => () => {};

/**
 * "Night of Sat, Dec 26" above the first game of each night. Judged on the
 * reader's clock, like the time on every row and the date jump: on the
 * league's, a reader abroad saw games dated the day after their heading.
 */
export function NightHeading({ ts, newerTs }: {
  ts: number;
  /** The row above this one, or null on the first row. */
  newerTs: number | null;
}) {
  const mine = useSyncExternalStore(never, () => true, () => false);
  const night = (at: number) =>
    mine
      ? inhouseNight(new Date(at), Intl.DateTimeFormat().resolvedOptions().timeZone, navigator.language)
      : inhouseNight(new Date(at));
  const label = night(ts);
  if (newerTs !== null && night(newerTs) === label) return null;
  return (
    <h3 className="border-b border-line/70 bg-surface-2/60 px-4 py-1.5 text-xs font-semibold text-muted sm:px-5">
      Night of {label}
    </h3>
  );
}
