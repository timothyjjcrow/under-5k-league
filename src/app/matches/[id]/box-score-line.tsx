"use client";

import { FoldChevron } from "@/components/ui";
import { useId, useState, type ReactNode } from "react";
import type { Grade, gradeTone } from "@/lib/benchmarks";
import { ItemStrip, type ItemStripData } from "@/components/item-icon";
import { cn } from "@/lib/utils";
import { useSortMetric } from "./box-score-order";

type GradeTone = ReturnType<typeof gradeTone>;

/** A player's report card for one game, graded on the server. */
export type LineReport = {
  overall: Grade;
  tone: GradeTone;
  /** The average percentile, e.g. "55th percentile". */
  average: string;
  rows: {
    key: string;
    label: string;
    percent: string;
    grade: Grade;
    tone: GradeTone;
  }[];
};

/** A player's farm, as printed; null when the import didn't have it. */
export type LineFarm = { netWorth: string | null; gpm: string | null; lastHits: string | null };

const GRADE_CHIP: Record<GradeTone, string> = {
  success: "border-success/40 text-success",
  accent: "border-accent/40 text-accent",
  default: "border-line text-fg/80",
  muted: "border-line text-muted",
};

const GRADE_TEXT: Record<GradeTone, string> = {
  success: "text-success",
  accent: "text-accent",
  default: "text-fg/80",
  muted: "text-muted",
};

/**
 * One player's line in a box score: hero, name, K/D/A, net worth and the
 * report card's grade. Pressing anywhere but the name opens the rest under
 * it (items, farm and what the grade is made of). Two teams of five fit a
 * phone's screen this way; with everything on show they ran to 1,700px.
 *
 * A side wide enough (the side is an @container, @lg) also has room for the
 * hero's name, gold per minute and last hits.
 */
export function BoxScoreLine({
  icon,
  name,
  playerName,
  heroName,
  kda,
  farm,
  items = null,
  report,
}: {
  icon: ReactNode;
  /** The player's name (avatar, link, MVP chip). */
  name: ReactNode;
  playerName: string;
  heroName: string;
  kda: ReactNode;
  farm: LineFarm;
  /** The player's end-of-game items (itemStripData); null for games imported
   *  before items were stored. */
  items?: ItemStripData | null;
  /** Absent for games imported before benchmarks were stored. */
  report: LineReport | null;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const sort = useSortMetric();
  // A phone has room for one farm number: the one the list is sorted by.
  const metric = sort === "gpm" || sort === "lastHits" ? sort : "netWorth";
  const unit = { netWorth: "", gpm: " gpm", lastHits: " lh" }[metric];
  return (
    <li>
      <div className="relative flex min-h-11 items-center gap-x-2 rounded-md px-1 transition-colors hover:bg-surface-2/50">
        {icon}
        <div className="flex min-w-0 flex-1 items-center gap-x-1.5">
          {name}
          <span aria-hidden className="hidden min-w-0 truncate text-xs text-muted @lg:inline">
            {heroName}
          </span>
        </div>
        {(["gpm", "lastHits"] as const).map((key) => farm[key] ? (
          <span key={key} className="hidden w-14 shrink-0 text-right text-xs tabular-nums text-muted @lg:inline">
            {farm[key]} {key === "gpm" ? "gpm" : "lh"}
          </span>
        ) : null)}
        {kda}
        <span className={cn(
          "min-w-11 shrink-0 whitespace-nowrap text-right font-mono text-xs tabular-nums text-accent",
          metric !== "netWorth" && "@lg:hidden",
        )}>
          {farm[metric] ? farm[metric] + unit : "—"}
        </span>
        {metric !== "netWorth" ? (
          <span className="hidden min-w-11 shrink-0 text-right font-mono text-xs tabular-nums text-accent @lg:inline">
            {farm.netWorth ?? "—"}
          </span>
        ) : null}
        {report ? (
          <span
            className={cn(
              "inline-flex h-6 w-6 shrink-0 items-center justify-center rounded border text-xs font-semibold",
              GRADE_CHIP[report.tone],
            )}
          >
            <span className="sr-only">Report card </span>
            {report.overall}
          </span>
        ) : null}
        <FoldChevron className={cn("shrink-0 text-[10px] text-muted", open && "rotate-180")} />
        {/* Over the line but under the name's own link. */}
        <button
          type="button"
          aria-expanded={open}
          aria-controls={panelId}
          onClick={() => setOpen((was) => !was)}
          className="absolute inset-0 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60"
        >
          <span className="sr-only">{playerName} on {heroName}: items and report card</span>
        </button>
      </div>
      <div id={panelId} hidden={!open} className="space-y-2.5 pb-3 pl-10 pr-1 pt-1">
        <p className="text-xs text-muted">
          <span className="font-medium text-fg">{heroName}</span>
          {farm.netWorth ? ` · ${farm.netWorth} net worth` : null}
          {farm.gpm ? ` · ${farm.gpm} gold per minute` : null}
          {farm.lastHits ? ` · ${farm.lastHits} last hits` : null}
        </p>
        {items ? <ItemStrip {...items} height={22} /> : null}
        {report ? (
          <div>
            <p className="text-xs font-medium">
              Report {report.overall}
              <span className="font-normal text-muted"> · {report.average} against everyone playing {heroName}</span>
            </p>
            <ul className="mt-1 max-w-xs space-y-0.5 text-xs">
              {report.rows.map((r) => (
                <li
                  key={r.key}
                  className="flex items-baseline justify-between gap-3"
                >
                  <span className="text-muted">{r.label}</span>
                  <span className="shrink-0 tabular-nums">
                    {r.percent}{" "}
                    <b className={cn("font-semibold", GRADE_TEXT[r.tone])}>
                      {r.grade}
                    </b>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </li>
  );
}
