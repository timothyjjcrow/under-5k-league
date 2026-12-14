"use client";

import { useId, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

type Entry = {
  id: string;
  name: string;
  keywords?: string;
  isViewer: boolean;
};

function normalize(value: string) {
  return value.normalize("NFD").toLowerCase().replace(/[\p{M}'’]/gu, "");
}

/** Always search the full board. A search never changes a player's rank. */
export function boardResults<T extends Entry>(entries: T[], query: string) {
  const words = normalize(query).split(/\s+/).filter(Boolean);
  if (!words.length) return entries;
  return entries.filter(row => {
    const search = normalize(row.name + " " + (row.keywords ?? ""));
    return words.every(word => search.includes(word));
  });
}

/** The three ranked lists share search, expansion and a pinned personal row.
 * The full list always travels in official order, including ties. */
export function SideGameList<T extends Entry>({
  rows,
  label,
  placeholder,
  noun,
  renderRow,
  filters,
  previewCount = 8,
}: {
  rows: T[];
  label: string;
  placeholder: string;
  noun: string;
  renderRow: (row: T) => ReactNode;
  filters?: ReactNode;
  previewCount?: number;
}) {
  const [query, setQuery] = useState("");
  const [all, setAll] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const results = boardResults(rows, query);
  const more = results.length > previewCount;
  const visible = all ? results : results.slice(0, previewCount);
  const pinned = !all && more && results.slice(previewCount).find(row => row.isViewer);

  function clear() {
    setQuery("");
    input.current?.focus();
  }
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 border-b border-line-soft p-3">
        <div className="relative min-w-0 flex-1 basis-44">
          <svg aria-hidden viewBox="0 0 24 24" className="pointer-events-none absolute top-3 left-3 size-5 text-muted" fill="none" stroke="currentColor" strokeWidth={2}>
            <circle cx="10" cy="10" r="7" /><path d="m15 15 6 6" />
          </svg>
          <input
            ref={input}
            type="search"
            aria-label={label}
            aria-controls={listId}
            value={query}
            onChange={event => setQuery(event.target.value)}
            onKeyDown={event => {
              if (event.key === "Escape" && !event.nativeEvent.isComposing) clear();
            }}
            placeholder={placeholder}
            className="min-h-11 w-full scroll-mt-36 rounded-lg border border-line bg-surface-2 pl-10 pr-16 text-base text-fg placeholder:text-muted placeholder-shown:pr-2 sm:text-sm [&::-webkit-search-cancel-button]:hidden"
          />
          {query && <button type="button" className="absolute inset-y-0 right-0 px-3 text-sm font-medium text-info hover:underline" onClick={clear}>Clear</button>}
        </div>
        {filters}
      </div>
      <p role="status" className={query.trim() || rows.length === 0 ? "px-4 py-2 text-sm text-muted" : "sr-only"}>
        {!results.length ? "No matches. Try another name or filter." : query.trim() ? `Showing ${results.length} of ${rows.length}` : ""}
      </p>
      <ol id={listId} className="scroll-mt-44 divide-y divide-line-soft">
        {visible.map(renderRow)}
        {pinned && <>
          <li aria-hidden className="bg-surface-2/25 py-0.5 text-center text-xs tracking-widest text-muted">⋯</li>
          {renderRow(pinned)}
        </>}
      </ol>
      {more && (
        <ListExpansion
          listId={listId}
          expanded={all}
          setExpanded={setAll}
          previewCount={previewCount}
          collapseLabel={`Show top ${previewCount} ${noun}`}
          expandLabel={`Show all ${results.length} ${noun}`}
        />
      )}
    </>
  );
}

/** The button moves below the new rows. Keep keyboard focus at the first
 * new link, then return to the preview when collapsing a long list. */
export function ListExpansion({
  listId, expanded, setExpanded, previewCount, collapseLabel, expandLabel,
}: {
  listId: string;
  expanded: boolean;
  setExpanded: (value: boolean) => void;
  previewCount: number;
  collapseLabel: string;
  expandLabel: string;
}) {
  return (
    <button
      type="button"
      aria-expanded={expanded}
      aria-controls={listId}
      onClick={event => {
        const keyboard = event.detail === 0;
        setExpanded(!expanded);
        requestAnimationFrame(() => {
          const list = document.getElementById(listId);
          const row = list?.children[expanded ? 0 : previewCount];
          if (keyboard) row?.querySelector<HTMLElement>("a[href], summary")?.focus({ preventScroll: true });
          if (expanded) list?.scrollIntoView({ block: "start" });
          else row?.scrollIntoView({ block: "nearest" });
        });
      }}
      className="flex min-h-11 w-full items-center justify-center gap-1 border-t border-line bg-surface-2/50 px-4 py-2 text-sm font-medium text-info hover:bg-surface-2"
    >
      {expanded ? collapseLabel : expandLabel}
      <span aria-hidden>{expanded ? "↑" : "↓"}</span>
    </button>
  );
}

export function LeaderRank({ rank }: { rank: number }) {
  const tone =
    rank === 1
      ? "bg-amber-400/20 text-amber-300 ring-amber-400/40"
      : rank === 2
        ? "bg-slate-300/15 text-slate-200 ring-slate-300/40"
        : "bg-orange-500/15 text-orange-300 ring-orange-500/40";
  return (
    <span
      className={cn(
        "grid size-6 shrink-0 place-items-center rounded-full text-xs font-bold tabular-nums",
        rank > 3 ? "text-muted" : cn("ring-1", tone),
      )}
    >
      <span className="sr-only">Rank </span><span>{rank}</span>
    </span>
  );
}
