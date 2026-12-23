"use client";

import { useId, useRef, useState } from "react";
import Link from "@/components/app-link";
import { LocalDatetimeField } from "@/components/local-datetime-field";
import { wallClock } from "@/components/date-time-picker";
import { LocalTime } from "@/components/local-time";
import { formatLeagueTime } from "@/lib/zoned-time";
import { formatLeagueMatchTime } from "@/lib/match-time";
import { clashAt, nextFreeTime, type Commitment } from "./schedule-preview";

export function ScrimTimePicker({ events, minTs, maxTs }: {
  events: Commitment[];
  minTs: number;
  maxTs: number;
}) {
  const hintId = useId();
  const fieldId = useId();
  const inputArea = useRef<HTMLDivElement>(null);
  const [time, setTime] = useState<number | null>(null);
  const clash = time == null ? null : clashAt(events, time);
  const alternative = time != null && clash ? nextFreeTime(events, time) : null;

  function pick(ts: number) {
    const field = inputArea.current?.querySelector("input");
    if (!field) return;
    // Keep the native control and LocalDatetimeField's epoch value in sync.
    field.value = wallClock(ts);
    field.dispatchEvent(new Event("input", { bubbles: true }));
    field.focus();
  }
  function evening(days: number) {
    const date = new Date();
    date.setDate(date.getDate() + days);
    date.setHours(20, 0, 0, 0);
    pick(date.getTime());
  }
  const quickClass = "min-h-10 rounded-md bg-surface-2 px-2.5 text-xs font-medium text-info hover:bg-surface-3 sm:min-h-9";
  return (
    <>
      <div ref={inputArea} className="w-full min-w-0 sm:w-72">
        <label htmlFor={fieldId} className="mb-1.5 block text-xs font-medium text-muted">
          Available date and time · your clock
        </label>
        <LocalDatetimeField
          minTs={minTs}
          maxTs={maxTs}
          name="scheduledAt"
          tsName="scheduledAtTs"
          id={fieldId}
          required
          describedBy={hintId}
          onTsChange={setTime}
          className="h-11 w-full min-w-0 rounded-lg border border-line bg-surface-2/50 px-3 text-base text-fg focus:border-accent/60 sm:text-sm"
        />
      </div>
      <div className="flex w-full flex-wrap items-center gap-2 sm:order-last sm:basis-full">
        <div role="group" aria-label="Scrim time shortcuts" className="flex flex-wrap gap-1.5">
          <button className={quickClass} type="button" onClick={() => {
            const date = new Date();
            date.setHours(date.getHours() + 1, 0, 0, 0);
            pick(date.getTime());
          }}>Next hour</button>
          <button className={quickClass} type="button" onClick={() => evening(1)}>Tomorrow 8 PM</button>
        </div>
        <div id={hintId} aria-live="polite" className="min-w-0 text-xs text-muted">
          {time == null ? "Leave over four hours between starts." : (
            <span>League time · <strong className="font-medium text-fg">{formatLeagueTime(new Date(time))}</strong></span>
          )}
        </div>
        {clash && alternative != null ? (
          <div role="alert" className="flex w-full flex-wrap items-center justify-between gap-2 rounded-lg border border-accent/40 bg-accent/5 px-3 py-2 text-sm">
            <p className="min-w-0 flex-1 basis-60">
              Too close to your <Link href={clash.href} className="text-info underline underline-offset-4">{clash.type}</Link> on{" "}
              <LocalTime ts={clash.at} variant="full" initial={formatLeagueMatchTime(new Date(clash.at), "full")} />.
              Leave over four hours between starts.
            </p>
            <button type="button" className={quickClass} onClick={() => pick(alternative)}>
              Use <LocalTime ts={alternative} variant="full" initial={formatLeagueMatchTime(new Date(alternative), "full")} />
            </button>
          </div>
        ) : null}
      </div>
    </>
  );
}
