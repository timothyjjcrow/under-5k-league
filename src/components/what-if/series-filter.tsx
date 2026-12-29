"use client";

import { useState, type ReactNode } from "react";
import { buttonClasses } from "@/components/ui";
import { cn } from "@/lib/utils";

type Filter = "All" | "Followed team" | "Unpicked";

export function SeriesFilter({ children, all, own, open }: {
  children: ReactNode; all: number; own: number; open: number;
}) {
  const [filter, select] = useState<Filter>("All");
  const counts = { All: all, "Followed team": own, Unpicked: open };
  // A new pick may be the last unpicked game. Never leave an empty board.
  const active = counts[filter] ? filter : "All";
  return (
    <div className="space-y-3">
      <div role="group" aria-label="Filter remaining series" className="flex flex-wrap gap-2">
        {(["All", "Followed team", "Unpicked"] as const).map(label => (
          <button key={label} type="button" aria-pressed={active === label}
            className={buttonClasses(active === label ? "selected" : "secondary", "sm", "min-h-11")}
            disabled={!counts[label]} onClick={() => select(label)}>
            {label} · {counts[label]}
          </button>
        ))}
      </div>
      <div key={active} className={cn("space-y-4 lg:max-h-[max(38rem,80vh)] lg:overflow-y-auto lg:pr-2",
        active === "Followed team" && "[&_[data-own=false]]:hidden [&>section:not(:has([data-own=true]))]:hidden",
        active === "Unpicked" && "[&_[data-picked=true]]:hidden [&>section:not(:has([data-picked=false]))]:hidden")}>
        {children}
      </div>
    </div>
  );
}
