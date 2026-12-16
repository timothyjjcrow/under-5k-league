import { useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { LEAGUE_CONFIG } from "@/lib/league-config";
import { LEAGUE_LOCALE, zoneLabel } from "@/lib/zoned-time";
import { cn } from "@/lib/utils";
import {
  clamp, clockLimits, daysInMonth, fitClock, hours, quarters, shiftDay, shiftMonth, skippedTime,
  type initialPicker, type PickerKind,
} from "./date-time-picker";

type Draft = ReturnType<typeof initialPicker>;
const weekStart = LEAGUE_CONFIG.region === "eu" ? 1 : 0;
const weekdays = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
const monthLabel = new Intl.DateTimeFormat(LEAGUE_LOCALE, { timeZone: "UTC", year: "numeric", month: "long" });
const dayLabel = new Intl.DateTimeFormat(LEAGUE_LOCALE, { timeZone: "UTC", dateStyle: "full" });
const summary = new Intl.DateTimeFormat(LEAGUE_LOCALE, {
  timeZone: "UTC", weekday: "short", day: "numeric", month: "short", year: "numeric",
});
const clock = new Intl.DateTimeFormat(LEAGUE_LOCALE, { timeZone: "UTC", hour: "numeric", minute: "2-digit" });
const choice = "rounded-lg font-medium tabular-nums outline-offset-1 enabled:hover:bg-surface-3 disabled:cursor-not-allowed disabled:text-muted/40 aria-pressed:bg-accent aria-pressed:font-bold aria-pressed:text-bg aria-pressed:enabled:hover:bg-accent";
const quiet = "min-h-10 rounded-lg px-2 font-medium enabled:hover:bg-surface-3 enabled:hover:text-fg disabled:opacity-40";

function Calendar({ initial, day, select }: { initial: Draft; day: string; select: (day: string) => void }) {
  const { today, firstDay, lastDay } = initial;
  const [cursor, move] = useState(day);
  const active = useRef<HTMLButtonElement>(null);
  const focusDay = useRef(false);
  const month = cursor.slice(0, 7);
  const start = month + "-01";
  const offset = (new Date(start).getUTCDay() - weekStart + 7) % 7;
  const length = daysInMonth(start);
  const end = shiftDay(start, length - 1);
  const count = Math.ceil((offset + length) / 7) * 7;
  const bound = (key: string) => clamp(key, firstDay, lastDay);
  const jump = (key: string) => {
    move(key);
    select(key);
  };
  useLayoutEffect(() => {
    if (focusDay.current) active.current?.focus();
    focusDay.current = false;
  }, [cursor]);

  function navigate(event: KeyboardEvent<HTMLButtonElement>) {
    const column = (new Date(cursor).getUTCDay() - weekStart + 7) % 7;
    const delta: Record<string, number> = {
      ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7, Home: -column, End: 6 - column,
    };
    const page = event.key === "PageUp" ? -1 : event.key === "PageDown" ? 1 : 0;
    if (!page && !(event.key in delta)) return;
    event.preventDefault();
    const next = bound(page ? shiftMonth(cursor, page * (event.shiftKey ? 12 : 1)) : shiftDay(cursor, delta[event.key]));
    if (next === cursor) return;
    focusDay.current = true;
    move(next);
  }

  return (
    <div className="min-w-0">
      <div className="flex items-center justify-between">
        <strong className="text-base font-semibold" aria-live="polite">{monthLabel.format(new Date(start))}</strong>
        <div className="flex gap-1">
          {[-1, 1].map(step => (
            <button key={step} type="button" className={quiet + " grid w-10 place-items-center border border-line text-muted"}
              aria-label={step < 0 ? "Previous month" : "Next month"}
              disabled={step < 0 ? firstDay >= start : lastDay <= end}
              onClick={() => move(bound(shiftMonth(cursor, step)))}>
              <svg aria-hidden="true" viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2">
                <path d={step < 0 ? "M12 4l-6 6 6 6" : "M8 4l6 6-6 6"} />
              </svg>
            </button>
          ))}
        </div>
      </div>
      <div role="group" aria-label="Calendar" className="mt-1 grid grid-cols-7 gap-0.5 text-center">
        {weekdays.map((_, i) => (
          <span key={i} aria-hidden="true" className="py-1 text-xs font-medium text-muted">{weekdays[(i + weekStart) % 7]}</span>
        ))}
        {Array.from({ length: count }, (_, i) => {
          if ((i < offset && start === "0001-01-01") || (i >= offset + length && end === "9999-12-31")) {
            return <span key={i} />;
          }
          const key = shiftDay(start, i - offset);
          const adjacent = key.slice(0, 7) !== month;
          return (
            <button key={key} type="button" aria-label={dayLabel.format(new Date(key))}
              ref={key === cursor ? active : undefined} tabIndex={key === cursor ? 0 : -1}
              data-focus={key === cursor ? "" : undefined}
              aria-pressed={key === day} aria-current={key === today ? "date" : undefined}
              disabled={key !== bound(key)}
              onKeyDown={navigate} onClick={() => jump(key)}
              className={cn(choice, "h-10 max-sm:h-[clamp(1.875rem,calc(10dvh-2.8125rem),2.75rem)]",
                adjacent && "text-muted/70", key === today && key !== day && "border border-accent/70 text-accent")}>
              {Number(key.slice(8))}
            </button>
          );
        })}
      </div>
      <div className="mt-2 grid grid-cols-3 gap-1.5">
        {["Today", "Tomorrow", "+7 days"].map((label, i) => {
          const key = i === 2 ? shiftDay(day, 7) : shiftDay(today, i);
          return <button key={label} type="button" disabled={key !== bound(key)}
            className={quiet + " bg-surface-2 px-1 text-xs text-info"} onClick={() => jump(key)}>{label}</button>;
        })}
      </div>
    </div>
  );
}

function Clock({ value, first, last, quarterOnly, change }: {
  value: string; first: string; last: string; quarterOnly: boolean; change: (time: string) => void;
}) {
  const [hour, minute] = value.split(":");
  const [editing, edit] = useState(false);
  const button = choice + " h-11 bg-surface-2 max-sm:h-[clamp(2rem,calc(10dvh-2.625rem),2.75rem)]";
  const exactMinute = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (editing) {
      exactMinute.current?.focus();
      exactMinute.current?.select();
    }
  }, [editing]);
  function chooseHour(h: string) {
    change(fitClock(h + ":" + minute.padStart(2, "0"), first > h + ":00" ? first : h + ":00",
      last < h + ":59" ? last : h + ":59"));
  }
  return (
    <div className="min-w-0">
      <div className="mb-1 flex items-baseline justify-between sm:mb-2">
        <strong className="font-semibold">Hour</strong>
        <span className="text-xs text-muted">24-hour clock</span>
      </div>
      <div role="group" aria-label="Hour" className="grid grid-cols-6 gap-1">
        {hours.map((h, i) => (
          <button key={h} type="button" className={button}
            tabIndex={h === hour ? 0 : -1} data-focus={h === hour ? "" : undefined}
            aria-pressed={h === hour} disabled={h < first.slice(0, 2) || h > last.slice(0, 2)}
            onClick={() => chooseHour(h)}
            onKeyDown={event => {
              const step: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -6, ArrowDown: 6 };
              if (!(event.key in step)) return;
              event.preventDefault();
              const next = hours[i + step[event.key]];
              if (next && next >= first.slice(0, 2) && next <= last.slice(0, 2)) {
                chooseHour(next);
                (event.currentTarget.parentElement?.children[Number(next)] as HTMLButtonElement).focus();
              }
            }}>{h}</button>
        ))}
      </div>
      <div className="flex min-h-10 items-center justify-between sm:mt-2">
        <strong className="font-semibold">Minute</strong>
        {!quarterOnly && (editing ? (
          <label className="flex items-center gap-2 text-xs text-muted">
            Exact minute
            <input type="text" inputMode="numeric" maxLength={2} value={minute}
              ref={exactMinute}
              className="w-14 rounded-md border border-line bg-bg p-1.5 text-center text-base text-fg"
              onChange={event => {
                const raw = event.currentTarget.value;
                if (/^\d{0,2}$/.test(raw)) change(hour + ":" + raw);
              }} />
          </label>
        ) : (
          <button type="button" className={quiet + " text-xs text-info"} onClick={() => edit(true)}>Type minute</button>
        ))}
      </div>
      <div role="group" aria-label="Minute" className="grid grid-cols-4 gap-1.5">
        {quarters.map(m => (
          <button key={m} type="button" className={button} aria-pressed={m === minute}
            disabled={hour + ":" + m < first || hour + ":" + m > last}
            onClick={() => { edit(false); change(hour + ":" + m); }}>{m}</button>
        ))}
      </div>
    </div>
  );
}

export function DateTimeDialog({ title, kind, initial, timeZone, quarterOnly, finish }: {
  title: string; kind: PickerKind; initial: Draft; timeZone?: string; quarterOnly: boolean;
  finish: (value?: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [day, setDay] = useState(initial.day);
  const [time, setTime] = useState(initial.time);
  const { first, last } = clockLimits(day, initial.min, initial.max);
  const [hour, minute] = time.split(":");
  const actual = hour + ":" + minute.padStart(2, "0");
  const value = kind === "date" ? day : kind === "time" ? actual : day + "T" + actual;
  const error = kind !== "date" && (!minute || Number(minute) > 59) ? "Enter a minute from 00 to 59."
    : quarterOnly && !quarters.includes(minute) ? "Choose a quarter hour."
    : value !== clamp(value, initial.min, initial.max) ? "Choose a time within the allowed range."
    : kind === "datetime-local" && skippedTime(value, timeZone) ? "The clock skips this time. Choose another hour."
    : null;

  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    modal.querySelector<HTMLButtonElement>("[data-focus]")?.focus({ preventScroll: true });
    return () => modal.close();
  }, []);

  return (
    <dialog ref={dialog} aria-label={title} onCancel={() => finish()}
      onClick={e => { if (e.target === e.currentTarget) finish(); }}
      onKeyDown={event => {
        event.stopPropagation();
        if (event.key === "Enter" && event.target instanceof HTMLInputElement && !error) finish(value);
      }}
      className={cn("m-auto scroll-pb-16 max-h-[calc(100dvh-1rem)] w-[calc(100%-1rem)] max-w-sm overflow-auto rounded-2xl border border-line bg-surface text-sm text-fg shadow-2xl backdrop:bg-black/65 backdrop:backdrop-blur-sm",
        kind === "datetime-local" && "sm:max-w-[42rem]")}>
      <div className="flex items-center justify-between gap-2 border-b border-line bg-surface-2 px-3 py-1.5 sm:px-5 sm:py-3">
        <div>
          <p className="text-xs font-medium text-muted">
            {timeZone ? zoneLabel(timeZone) : "Your local time"}
          </p>
          <p aria-live="polite" className="text-base font-semibold tabular-nums sm:text-lg">
            {kind !== "time" && summary.format(new Date(day))}
            {kind === "datetime-local" && <span className="text-muted"> · </span>}
            {kind !== "date" && <span className="text-accent">{minute && Number(minute) <= 59 ? clock.format(new Date(day + "T" + actual + "Z")) : "–"}</span>}
          </p>
        </div>
        <button type="button" className={quiet + " w-10 shrink-0 text-2xl text-muted"} aria-label="Close" onClick={() => finish()}>×</button>
      </div>
      <div className={cn("grid gap-2 p-2.5 sm:p-5", kind === "datetime-local" && "sm:grid-cols-2 sm:gap-6")}>
        {kind !== "time" && <Calendar initial={initial} day={day} select={next => {
          const limits = clockLimits(next, initial.min, initial.max);
          setDay(next);
          setTime(fitClock(actual, limits.first, limits.last));
        }} />}
        {kind !== "date" && <Clock value={time} first={first} last={last} quarterOnly={quarterOnly} change={setTime} />}
      </div>
      <div className="sticky bottom-0 border-t border-line bg-surface px-3 py-1.5 sm:px-5 sm:py-3">
        {error && <p role="alert" className="mb-2 text-accent">{error}</p>}
        <div className="flex items-center gap-2">
          <button type="button" className={quiet + " mr-auto text-muted"} onClick={() => finish("")}>Clear</button>
          <button type="button" className={quiet + " px-3"} onClick={() => finish()}>Cancel</button>
          <button type="button" disabled={!!error} className="min-h-11 rounded-lg bg-accent px-6 font-semibold text-bg hover:brightness-110 disabled:opacity-50"
            onClick={() => finish(value)}>Apply</button>
        </div>
      </div>
    </dialog>
  );
}
