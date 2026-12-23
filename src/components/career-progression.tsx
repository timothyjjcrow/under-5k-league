"use client";

import { useState, type ReactNode } from "react";
import Link from "@/components/app-link";
import { LinkArrow, textLink } from "@/components/ui";
import { cn } from "@/lib/utils";

const metrics = [
  ["winRate", "Win rate"], ["kda", "KDA"], ["gpm", "Gold/min"],
  ["xpm", "XP/min"], ["heroes", "Heroes"], ["mvps", "MVPs"], ["price", "Draft price"],
] as const;
type Key = typeof metrics[number][0];
export type ProgressRow = Record<Key, number | null> & {
  id: string;
  name: string;
  href: string;
  wins: number;
  losses: number;
  xpmGames: number;
  gpmGames: number;
  favorite: ReactNode;
  teams: ReactNode;
};

function display(value: number, key: Key) {
  if (key === "winRate") return value + "%";
  if (key === "price") return "$" + value;
  return key === "kda" ? value.toFixed(1) : String(value);
}

function SeasonMark({ row, earlier, metric, label, maximum }: {
  earlier?: ProgressRow;
  row: ProgressRow;
  metric: Key;
  label: string;
  maximum: number;
}) {
  const value = row[metric];
  if (value === null) {
    return (
      <p className="text-sm text-muted" data-career-value>
        {metric === "price" ? "No draft price recorded" : label + " unavailable"}
      </p>
    );
  }
  const previous = earlier?.[metric];
  const difference = previous == null ? null : value - previous;
  const sample = metric === "gpm" ? row.gpmGames : metric === "xpm" ? row.xpmGames : null;
  return (
    <div className="space-y-1.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <span className="text-xs text-muted">
          {metric === "price" ? "Top draft price" : label}
          {sample !== null && sample < row.wins + row.losses &&
            " · " + sample + (sample === 1 ? " game" : " games")}
        </span>
        <span data-career-value className="font-display text-lg font-semibold tabular-nums">
          {display(value, metric)}
        </span>
      </div>
      <div aria-hidden className="h-2 rounded-full bg-line">
        <div className={cn("h-full rounded-full bg-linear-to-r from-info/50 to-info motion-safe:transition-[width]",
          metric === "price" && "from-accent/50 to-accent")}
          style={{ width: maximum > 0 ? (100 * value / maximum) + "%" : "0%" }} />
      </div>
      {earlier && difference !== null && (
        <p className="text-xs tabular-nums text-muted">
          {difference === 0 ? "Unchanged" :
            (difference > 0 ? "+" : "−") +
              (metric === "winRate" ? Math.abs(difference) + (Math.abs(difference) === 1 ? " point" : " points")
                : display(Math.abs(difference), metric))}
          {" vs " + earlier.name}
        </p>
      )}
    </div>
  );
}

/** Use one scale across every season. A missing price or incomplete legacy
 * box score leaves a gap rather than implying a zero observation. */
export function CareerProgression({ rows, selected }: { rows: ProgressRow[]; selected: string | null }) {
  const [requested, choose] = useState<Key>("winRate");
  const choices = metrics.filter(([key]) => rows.some(row => row[key] !== null));
  const active = choices.find(([key]) => key === requested) ?? choices[0];
  const maximum = !active ? 0 : active[0] === "winRate" ? 100
    : rows.reduce((max, row) => Math.max(max, row[active[0]] ?? 0), 0);
  // Find the previous recorded value, even across roster-only seasons.
  const previous: (ProgressRow | undefined)[] = [];
  if (active) {
    let earlier: ProgressRow | undefined;
    for (let i = rows.length - 1; i >= 0; i--) {
      previous[i] = earlier;
      if (rows[i][active[0]] !== null) earlier = rows[i];
    }
  }
  return (
    <>
      {choices.length > 1 && (
        <div role="group" aria-label="Compare seasons by"
          className="flex flex-wrap gap-1.5 border-b border-line-soft px-4 py-3">
          {choices.map(([key, label]) => (
            <button key={key} data-career-metric={key} type="button" aria-pressed={active[0] === key}
              className="min-h-11 rounded-lg border border-line bg-surface-2 px-3 text-sm font-medium text-muted hover:text-fg aria-pressed:border-accent/60 aria-pressed:bg-accent/10 aria-pressed:text-accent sm:min-h-9"
              onClick={() => choose(key)}>
              {label}
            </button>
          ))}
        </div>
      )}
      <ol aria-label="Seasons, newest first" className="divide-y divide-line-soft [overflow-wrap:anywhere]">
        {rows.map((row, i) => {
          const current = row.id === selected;
          return (
            <li key={row.id} data-career-series={row.id}
              className={cn("relative grid items-center gap-x-6 gap-y-3 py-4 pr-4 pl-9 last:rounded-b-[var(--radius)] md:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)_minmax(0,1.5fr)]",
                current && "bg-accent/5")}>
              <span aria-hidden className="absolute inset-y-0 left-4 w-px bg-line">
                <span className={cn("absolute top-7 -left-1.5 size-3 rounded-full border-2 border-muted bg-surface",
                  current && "border-accent bg-accent ring-4 ring-accent/15")} />
              </span>
              <div className="min-w-0 space-y-1.5">
                <h3>
                  <Link data-career-season={row.id} href={row.href} aria-current={current ? "page" : undefined}
                    className={textLink("inline-flex min-h-11 max-w-full items-center gap-1 font-display text-lg font-semibold aria-[current=page]:text-accent")}>
                    {row.name} <LinkArrow />
                  </Link>
                </h3>
                <p className="text-sm tabular-nums text-muted">
                  {row.wins + row.losses > 0 ? row.wins + "W " + row.losses + "L" : "No games recorded"}
                </p>
                {row.favorite}
              </div>
              {active && <SeasonMark row={row} earlier={previous[i]} metric={active[0]} label={active[1]} maximum={maximum} />}
              {row.teams}
            </li>
          );
        })}
      </ol>
    </>
  );
}
