"use client";

import { useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

type Scope = "All" | "Open" | "Results";

// The server determines each match's status (including stalled series).
// Keep all rows visible by default, in the team's fixture order.
export function TeamFixtures({ matches }: {
  matches: { done: boolean; row: ReactNode }[];
}) {
  const [scope, setScope] = useState<Scope>("All");
  const results = matches.filter(({ done }) => done);
  const open = matches.filter(({ done }) => !done);
  const canFilter = open.length > 0 && results.length > 0;
  const groups = { All: matches, Open: open, Results: results };
  const visible = canFilter ? groups[scope] : matches;

  return (
    <>
      {canFilter ? (
        <div
          role="group"
          aria-label="Filter team matches"
          className="flex flex-wrap gap-1.5 border-b border-line-soft px-3 py-2 sm:px-5"
        >
          {(["All", "Open", "Results"] as const).map((label) => (
            <button
              key={label}
              type="button"
              aria-pressed={scope === label}
              onClick={() => setScope(label)}
              className={cn(
                "inline-flex min-h-10 items-center gap-1.5 rounded-lg border px-2.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent sm:min-h-9",
                scope === label
                  ? "border-accent/40 bg-accent/10 text-accent"
                  : "border-transparent text-muted hover:bg-surface-2 hover:text-fg",
              )}
            >
              {label}
              <span className="text-xs tabular-nums">{groups[label].length}</span>
            </button>
          ))}
        </div>
      ) : null}
      <ul className="divide-y divide-line/60">{visible.map(({ row }) => row)}</ul>
    </>
  );
}
