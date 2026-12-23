"use client";

import { useRef, useState } from "react";
import { MATCH_FINDER_ID, NIGHT_TOOLS_ID, matchCoverId } from "@/lib/admin-fixture-review";
import { adminMatchRowId } from "@/lib/match-anchors";
import { textLink } from "@/components/ui";

export type MatchShortcut = {
  id: string;
  round: string;
  home: string;
  away: string;
  when: string;
  score: string;
  state: "Live" | "Due" | "No time" | "Final" | "Upcoming";
  cover: "review" | "open" | null;
};

const filters = ["All", "Results due", "No time", "Cover", "Upcoming", "Final"] as const;
type Filter = typeof filters[number];

function matchesFilter(row: MatchShortcut, filter: Filter) {
  if (filter === "Results due") return row.state === "Live" || row.state === "Due";
  if (filter === "Cover") return row.cover === "review";
  return filter === "All" || filter === row.state;
}

export function MatchFinder({ rows, canMove }: { rows: MatchShortcut[]; canMove: boolean }) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter | null>(null);
  const first = useRef<HTMLAnchorElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const terms = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  const active = filter != null || terms.length > 0;
  const results = rows.filter(row => {
    if (filter && !matchesFilter(row, filter)) return false;
    const haystack = [row.home, row.away, row.round, row.when, row.state, row.score].join(" ").toLowerCase();
    return terms.every(term => haystack.includes(term));
  });
  const clear = () => { setQuery(""); setFilter(null); input.current?.focus(); };
  return (
    <section
      id={MATCH_FINDER_ID}
      aria-label="Match finder"
      className="scroll-mt-40 space-y-2 rounded-xl border border-line bg-surface p-3 sm:p-4 lg:scroll-mt-56"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1">
        <label htmlFor="adm-find-match" className="font-semibold">Find a match</label>
        {canMove ? (
          <a href={`#${NIGHT_TOOLS_ID}`} className={textLink("ml-auto inline-flex min-h-10 items-center text-xs sm:order-last")}>
            Move a night ↓
          </a>
        ) : null}
        <input
          id="adm-find-match"
          ref={input}
          type="search"
          value={query}
          placeholder="Team, week or round"
          className="h-11 min-w-0 flex-1 basis-full rounded-md border border-line bg-surface-2/70 px-3 text-base sm:basis-52"
          onChange={event => setQuery(event.target.value)}
          onKeyDown={event => {
            if (event.key === "Escape") clear();
            if (event.key === "Enter" && active) first.current?.click();
          }}
        />
      </div>
      <div className="flex flex-wrap gap-1.5">
        {filters.map(value => {
          const count = rows.filter(row => matchesFilter(row, value)).length;
          if (!count && filter !== value) return null;
          return (
            <button
              key={value}
              type="button"
              aria-pressed={filter === value}
              onClick={() => setFilter(value === filter ? null : value)}
              className="min-h-11 rounded-md border border-line px-2.5 text-xs font-medium tabular-nums hover:bg-surface-2 aria-pressed:border-accent aria-pressed:bg-accent/10 aria-pressed:text-accent"
            >
              {value} <span className="ml-1 text-accent">{count}</span>
            </button>
          );
        })}
      </div>
      {active ? (
        <div>
          <div className="flex items-center justify-between text-xs text-muted">
            <p aria-live="polite">
              {results.length ? `${results.length} match${results.length === 1 ? "" : "es"} · Select a fixture for controls` : "No matches. Try another team or filter."}
            </p>
            <button type="button" className={textLink("min-h-11 shrink-0 px-2")} onClick={clear}>Clear</button>
          </div>
          <ul className="max-h-[46dvh] divide-y divide-line overflow-y-auto border-t border-line">
            {results.map((row, i) => (
              <li key={row.id} className="flex items-center gap-2 text-sm">
                <a
                  href={`#${adminMatchRowId(row.id)}`}
                  ref={i === 0 ? first : undefined}
                  className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 py-2 hover:text-accent focus-visible:-outline-offset-2"
                >
                  <span className="min-w-0 flex-1 basis-full [overflow-wrap:anywhere] sm:basis-48">
                    <strong className="block">{row.home} vs {row.away}</strong>
                    <span className="text-xs text-muted">{row.round}{row.when && ` · ${row.when}`}</span>
                  </span>
                  <span className={`text-xs font-medium tabular-nums ${row.state === "Final" ? "text-success" : "text-accent"}`}>
                    {row.state} {row.score}
                  </span>
                </a>
                {row.cover ? (
                  <a
                    href={`#${matchCoverId(row.id)}`}
                    aria-label={`Cover for ${row.home} vs ${row.away}`}
                    className={textLink("inline-flex min-h-11 items-center text-xs")}
                  >
                    {row.cover === "review" ? "Review cover" : "Cover"}
                  </a>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
