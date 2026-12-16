"use client";

import Link from "@/components/app-link";
import { buttonClasses, textLink } from "@/components/ui";
import type { TimeSuggestion } from "@/lib/play-time-types";
import { MAX_RESCHEDULE_OPTIONS } from "@/lib/reschedule-ready-check";
import { cn } from "@/lib/utils";
import { TimeStack, type TimeParts } from "./time-chip";

export type OverlapSuggestions = {
  minutes: number;
  options: (TimeSuggestion & { parts: TimeParts })[];
};

/** Keep the server's ranking when selecting, then put the draft in the
 * chronological order shared by the ready check and Discord preview. */
export function topOverlapPicks(options: readonly TimeSuggestion[], picked: readonly number[]) {
  const times = [...new Set(options.map(o => o.ts))]
    .slice(0, MAX_RESCHEDULE_OPTIONS).sort((a, b) => a - b);
  const replaces = picked.some(ts => !times.includes(ts));
  return { times, replaces, unchanged: !replaces && times.length === picked.length };
}

function duration(minutes: number) {
  const hours = Math.floor(minutes / 60);
  return [hours ? hours + " hr" : "", minutes % 60 ? minutes % 60 + " min" : ""].filter(Boolean).join(" ");
}

type Props = {
  overlaps?: OverlapSuggestions;
  picked: number[];
  toggle: (ts: number) => void;
  select: (times: number[]) => void;
};

export function OverlapPicks({ overlaps, picked, toggle, select }: Props) {
  const account = (
    <Link href="/me/availability" className={textLink("inline-flex min-h-11 items-center text-sm")}>
      My availability →
    </Link>
  );
  if (!overlaps?.options.length) {
    return (
      <div className="flex flex-wrap items-center gap-x-3">
        <p className="min-w-0 flex-1 basis-52 text-xs leading-relaxed text-muted">
          Players can add private hours to help both captains find times that work.
        </p>
        {account}
      </div>
    );
  }
  const { options, minutes } = overlaps;
  const { shared, seats } = options[0];
  const top = topOverlapPicks(options, picked);
  const full = picked.length >= MAX_RESCHEDULE_OPTIONS;
  return (
    <fieldset data-overlap-picks className="min-w-0 space-y-2 rounded-xl border border-accent/30 bg-accent/5 px-3 pb-2 [overflow-wrap:anywhere]">
      <legend className="px-1 text-sm font-semibold">
        Best times for both teams <span className="font-normal text-muted">· your time</span>
      </legend>
      <p className="text-xs leading-relaxed text-muted">
        Players in {shared} of {seats} seats opted in. Estimates cover {duration(minutes)}.
        Picking a time casts no votes.
      </p>
      <div className="grid grid-cols-2 gap-2 @md:grid-cols-3">
        {options.map(({ ts, parts, available }) => {
          const on = picked.includes(ts);
          return (
            <button
              type="button"
              key={ts}
              data-overlap-slot={ts}
              aria-pressed={on}
              disabled={!on && full}
              onClick={() => toggle(ts)}
              className={cn(
                "relative min-w-0 rounded-lg border px-2 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40 @md:px-3",
                on ? "border-accent bg-accent/15" : "border-line bg-surface-2 hover:border-muted/60",
              )}
            >
              <TimeStack ts={ts} initial={parts} />
              <span className="mt-0.5 block text-xs font-medium text-accent tabular-nums">
                {available} of {shared} free
              </span>
              {on && <span aria-hidden className="ready-pop absolute -right-1 -top-1 flex size-4 items-center justify-center rounded-full bg-accent text-xs font-bold text-black @md:right-2 @md:top-2 @md:size-5">✓</span>}
            </button>
          );
        })}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <button
          type="button"
          data-overlap-top
          disabled={top.unchanged}
          className={buttonClasses("secondary", "sm", "min-h-11")}
          onClick={() => {
            if (top.replaces && !window.confirm("Replace your selected times with these suggestions?")) return;
            select(top.times);
          }}
        >
          {top.times.length === 1 ? "Use this time" : "Use top " + top.times.length}
        </button>
        {account}
      </div>
    </fieldset>
  );
}
