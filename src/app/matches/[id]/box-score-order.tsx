"use client";

import { Children, createContext, useContext, useState, type ReactNode } from "react";

/** Only the six public numbers shown on a row cross this client boundary. */
export type SortStats = {
  kills: number;
  deaths: number;
  assists: number;
  netWorth: number | null;
  gpm: number | null;
  lastHits: number | null;
};
const labels = {
  netWorth: "Net worth",
  kills: "Kills",
  assists: "Assists",
  deaths: "Fewest deaths",
  gpm: "Gold per minute",
  lastHits: "Last hits",
};
type Metric = keyof SortStats;
const Order = createContext<Metric>("netWorth");

/** What the players around this line are sorted by. */
export function useSortMetric() {
  return useContext(Order);
}

/** Missing stats sort last. Equal lines retain their original farm order. */
export function playerIndices(stats: SortStats[], by: Metric) {
  return stats.map((_, index) => index).sort((a, b) => {
    const first = stats[a][by];
    const second = stats[b][by];
    if (first == null) return second == null ? 0 : 1;
    if (second == null) return -1;
    return by === "deaths" ? first - second : second - first;
  });
}

export function BoxScoreOrder({
  gameLabel,
  metrics,
  children,
}: {
  gameLabel: string;
  metrics: Metric[];
  children: ReactNode;
}) {
  const [by, setBy] = useState<Metric>("netWorth");
  const sort = metrics.includes(by) ? by : "kills";
  return (
    <Order.Provider value={sort}>
      {metrics.length ? (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <label className="flex flex-wrap items-center gap-2 text-sm">
            Sort players
            <select
              aria-label={`${gameLabel} sort players`}
              value={sort}
              onChange={(event) => setBy(event.target.value as Metric)}
              className="min-h-11 max-w-full rounded-lg border border-line bg-surface-2 px-2 text-base text-fg sm:text-sm"
            >
              {metrics.map((key) => <option key={key} value={key}>{labels[key]}</option>)}
            </select>
          </label>
          <span className="text-xs text-muted">
            <span className="text-success">Kills</span> / <span className="text-danger-soft">Deaths</span> / <span className="text-info">Assists</span>
          </span>
        </div>
      ) : null}
      {children}
    </Order.Provider>
  );
}

export function PlayerRows({ stats, children }: { stats: SortStats[]; children: ReactNode }) {
  const by = useContext(Order);
  const rows = Children.toArray(children);
  return (
    <ul className="divide-y divide-line-soft">
      {playerIndices(stats, by).map((index) => rows[index])}
    </ul>
  );
}
