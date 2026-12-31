"use client";

import { useId, useRef, useState, useSyncExternalStore } from "react";
import { DateTimeInput } from "@/components/date-time-input";
import { Badge, Button, Card } from "@/components/ui";
import { LEAGUE_CONFIG } from "@/lib/league-config";
import { MAX_DAILY_RANGES, MAX_TIME_EXCEPTIONS, type PlayTimes, type TimeRange } from "@/lib/play-time-types";
import { addTimeException, applyHours, clock, days, evening, nextPlayRange, weekend, workdays } from "@/lib/play-time-edits";
import { cn } from "@/lib/utils";
import { zoneLabel } from "@/lib/zone-label";

type Props = { value: PlayTimes; onChange: (next: PlayTimes) => void; today: string };

const field = "min-h-11 w-full min-w-0 max-w-full rounded-lg border border-line bg-surface-2 px-2 text-base text-fg tabular-nums";
const secondary = { type: "button", variant: "secondary", size: "sm", className: "min-h-11" } as const;
const fallbackZones = [
  "UTC", "America/Los_Angeles", "America/Denver", "America/Chicago", "America/New_York",
  "Europe/London", "Europe/Berlin", "Europe/Paris", "Europe/Helsinki", "Europe/Istanbul",
];
const emptySubscribe = () => () => {};

function browserZone() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ""; }
  catch { return ""; }
}

function Zone({ value, change }: { value: string; change: (zone: string) => void }) {
  // The browser and server can have different IANA tables. Render the same
  // small fallback list on the first pass and keep any saved alias selectable.
  const detected = useSyncExternalStore(emptySubscribe, browserZone, () => "");
  const supported = detected && Intl.supportedValuesOf ? Intl.supportedValuesOf("timeZone") : [];
  const choices = [...new Set([value, LEAGUE_CONFIG.timeZone, detected, ...fallbackZones, ...supported])].filter(Boolean);
  return (
    <Card className="space-y-3 p-4">
      <div className="flex flex-wrap items-end gap-2">
        <label className="min-w-0 flex-1 basis-52">
          <span className="mb-1 block font-semibold">Your time zone</span>
          <select data-time-zone="" className={field} value={value} onChange={e => change(e.target.value)}>
            {choices.map(zone => <option key={zone} value={zone}>{zone.replaceAll("_", " ")}</option>)}
          </select>
        </label>
        <Button {...secondary} data-time-detect="" disabled={!detected || detected === value}
          onClick={() => change(detected)}>
          {detected && detected === value ? "Using device time" : "Use device time"}
        </Button>
      </div>
      <p className="text-sm leading-relaxed text-muted">
        Times follow {zoneLabel(value)}, including daylight saving changes. Changing zones keeps the same hours on the new clock.
        {detected && detected !== value && <> Your device uses {zoneLabel(detected)}.</>}
      </p>
    </Card>
  );
}

function options(first: number, last: number) {
  return Array.from({ length: (last - first) / 30 + 1 }, (_, i) => {
    const minutes = first + i * 30;
    return <option key={minutes} value={minutes}>{clock(minutes)}</option>;
  });
}

function Hours({ label, ranges, change }: { label: string; ranges: TimeRange[]; change: (next: TimeRange[]) => void }) {
  const add = nextPlayRange(ranges);
  function update(at: number, range: TimeRange) {
    change(ranges.map((old, i) => at === i ? range : old));
  }
  return (
    <div className="min-w-0 space-y-2">
      {ranges.map((r, i) => (
        <div key={i} className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)_auto] items-center gap-1 sm:gap-2">
          <select className={field} aria-label={label + " start " + (i + 1)} data-time-start={i}
            value={r.start} onChange={e => update(i, { ...r, start: Number(e.target.value) })}>
            {options(ranges[i - 1]?.end ?? 0, r.end - 30)}
          </select>
          <span className="text-sm text-muted">to</span>
          <select className={field} aria-label={label + " end " + (i + 1)} data-time-end={i}
            value={r.end} onChange={e => update(i, { ...r, end: Number(e.target.value) })}>
            {options(r.start + 30, ranges[i + 1]?.start ?? 1440)}
          </select>
          <Button type="button" variant="ghost" className="size-11 p-0 text-xl" data-time-remove={i}
            aria-label={"Remove " + label + " hours " + (i + 1)}
            onClick={() => change(ranges.filter((_, n) => i !== n))}>×</Button>
        </div>
      ))}
      <div className={cn("flex flex-wrap items-center gap-2", !ranges.length && "justify-end")}>
        {!ranges.length && <span className="text-sm text-muted">Unavailable</span>}
        {add && <Button {...secondary} data-time-add="" aria-label={"Add hours for " + label}
          onClick={() => change([...ranges, add].sort((a, b) => a.start - b.start))}>
          {ranges.length ? "+ More hours" : "+ Add hours"}
        </Button>}
      </div>
    </div>
  );
}

function CopyDay({ day, week, apply }: { day: number; week: TimeRange[][]; apply: (next: TimeRange[][]) => void }) {
  const [selected, select] = useState<number[]>([]);
  const [open, setOpen] = useState(false);
  const id = useId();
  const replacing = selected.filter(i => week[i].length);
  return (
    <div className="min-w-0">
      <Button {...secondary} data-time-copy="" aria-label={"Copy " + days[day] + " hours"}
        aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => setOpen(!open)}>Copy to…</Button>
      {open && <fieldset id={id} className="mt-2 min-w-0 space-y-2 rounded-lg border border-line-soft p-2">
        <legend className="px-1 text-sm text-muted">Use {days[day]}’s hours on</legend>
        <div className="flex flex-wrap gap-1">
          {days.map((name, n) => n === day ? null : (
            <Button key={n} data-time-target={n} type="button" variant={selected.includes(n) ? "selected" : "secondary"}
              className="min-h-11 min-w-11 px-2" aria-pressed={selected.includes(n)} aria-label={name}
              onClick={() => select(selected.includes(n) ? selected.filter(i => i !== n) : [...selected, n])}>
              {name.slice(0, 3)}
            </Button>
          ))}
        </div>
        {!!replacing.length && <p role="status" className="text-sm text-accent">Replaces hours on {replacing.map(i => days[i]).join(", ")}.</p>}
        <div className="flex flex-wrap gap-2">
          <Button type="button" disabled={!selected.length} data-time-apply="" onClick={() => {
            apply(applyHours(week, selected, week[day]));
            select([]);
            setOpen(false);
          }}>{replacing.length ? "Replace hours" : "Copy hours"}</Button>
          <Button {...secondary} onClick={() => { select([]); setOpen(false); }}>Cancel</Button>
        </div>
      </fieldset>}
    </div>
  );
}

function ExceptionList({ value, onChange, today }: Props) {
  const [error, setError] = useState("");
  const dateInput = useRef<HTMLInputElement>(null);
  const dateId = useId();
  const errorId = useId();
  function add(available: boolean) {
    const date = dateInput.current?.value ?? "";
    if (date && date < today) {
      setError("Choose today or a future date in " + zoneLabel(value.zone) + ".");
      dateInput.current?.focus();
      return;
    }
    const result = addTimeException(value, date, available);
    if (!result.exceptions) {
      setError(result.error);
      dateInput.current?.focus();
      return;
    }
    setError("");
    onChange({ ...value, exceptions: result.exceptions });
  }
  const full = value.exceptions.length >= MAX_TIME_EXCEPTIONS;
  const past = value.exceptions.filter(entry => entry.date < today).length;
  return (
    <Card className="space-y-3 p-4">
      <div>
        <h2 className="text-lg font-semibold">One-off dates · {value.exceptions.length}/{MAX_TIME_EXCEPTIONS}</h2>
        <p className="mt-1 text-sm text-muted">Take a day off or set different hours for a single date. These override your usual week in {zoneLabel(value.zone)}.</p>
      </div>
      {past > 0 && <Button {...secondary} data-time-clear-past="" onClick={() => {
        setError("");
        onChange({ ...value, exceptions: value.exceptions.filter(row => row.date >= today) });
      }}>Remove past dates ({past})</Button>}
      {full ? <p role="status" className="text-sm text-accent">Remove a date before adding another one.</p> :
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-0 flex-1 basis-44 text-sm text-muted">
            <label htmlFor={dateId} className="mb-1 block">Date</label>
            <DateTimeInput data-time-date="" id={dateId} ref={dateInput} type="date" timeZone={value.zone}
              defaultValue={today} min={today} max="2100-12-31"
              aria-invalid={!!error} aria-describedby={error ? errorId : undefined} className={field}
              onKeyDown={e => { if (e.key === "Enter") e.preventDefault(); }} onInput={() => setError("")} />
          </div>
          <Button {...secondary} data-time-out="" onClick={() => add(false)}>Add day off</Button>
          <Button {...secondary} data-time-custom="" onClick={() => add(true)}>Custom hours</Button>
        </div>}
      {error && <p id={errorId} role="alert" className="text-sm text-accent">{error}</p>}
      <ul className="divide-y divide-line-soft">
        {value.exceptions.map(row => (
          <li key={row.date} data-time-exception={row.date} className="space-y-2 py-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <time className="font-semibold" dateTime={row.date}>{row.date}</time>
                {row.date < today && <Badge>Past</Badge>}
                {!row.ranges.length && <Badge>Day off</Badge>}
              </div>
              <Button {...secondary} data-time-restore="" aria-label={"Restore usual hours for " + row.date}
                onClick={() => {
                  setError("");
                  onChange({ ...value, exceptions: value.exceptions.filter(x => x.date !== row.date) });
                }}>Restore usual hours</Button>
            </div>
            <Hours label={row.date} ranges={row.ranges} change={ranges => onChange({
              ...value, exceptions: value.exceptions.map(x => x === row ? { ...x, ranges } : x),
            })} />
          </li>
        ))}
      </ul>
    </Card>
  );
}

export function PlayTimeEditor({ value, onChange, today }: Props) {
  const week = value.week;
  const replaceWeek = (week: TimeRange[][]) => onChange({ ...value, week });
  return (
    <div className="min-w-0 space-y-4 [overflow-wrap:anywhere]" data-time-editor="">
      <Zone value={value.zone} change={zone => onChange({ ...value, zone })} />
      <Card className="space-y-3 p-4">
        <div>
          <h2 className="text-lg font-semibold">Usual week</h2>
          <p className="mt-1 text-sm leading-relaxed text-muted">
            Choose up to {MAX_DAILY_RANGES} windows each day. For overnight play, end at 24:00 and add hours from 00:00 the next day.
          </p>
        </div>
        <div>
          <p className="mb-2 text-xs text-muted">Fill empty days only · 18:00 to 22:00</p>
          <div className="flex flex-wrap gap-2">
            <Button {...secondary} data-time-preset="weekdays" disabled={workdays.every(n => week[n].length)}
              onClick={() => replaceWeek(applyHours(week, workdays, [evening], true))}>Weeknights</Button>
            <Button {...secondary} data-time-preset="weekends" disabled={weekend.every(n => week[n].length)}
              onClick={() => replaceWeek(applyHours(week, weekend, [evening], true))}>Weekends</Button>
          </div>
        </div>
        {/* A tile per day, as many across as fit: as full-width rows the
            controls sat at the left of an empty line. */}
        <div className="grid gap-2 [grid-template-columns:repeat(auto-fit,minmax(min(20rem,100%),1fr))]">
          {[...workdays, ...weekend].map(i => (
            <fieldset key={i} data-time-day={i} className="min-w-0 rounded-lg border border-line-soft bg-surface-2/30 px-3 py-2">
              <legend className="sr-only">{days[i]}</legend>
              {/* An empty day keeps to one line; hours need the tile's width. */}
              <div className={cn("grid min-w-0 gap-2", !week[i].length && "grid-cols-[6rem_minmax(0,1fr)] items-center")}>
                <span aria-hidden className="font-medium">{days[i]}</span>
                <div className="min-w-0 space-y-2">
                  <Hours label={days[i]} ranges={week[i]} change={ranges => replaceWeek(week.map((r, n) => n === i ? ranges : r))} />
                  {!!week[i].length && <CopyDay day={i} week={week} apply={replaceWeek} />}
                </div>
              </div>
            </fieldset>
          ))}
        </div>
      </Card>
      <ExceptionList value={value} onChange={onChange} today={today} />
    </div>
  );
}
