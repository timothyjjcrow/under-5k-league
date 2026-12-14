"use client";

import { useRef, useState } from "react";
import { cn, normalizeRosterName } from "@/lib/utils";

/** Filtering is local. No round trips or interaction with a draft or answer form. */
export function useNameFilter() {
  const [query, setQuery] = useState("");
  const [mine, setMine] = useState(false);
  const search = normalizeRosterName(query);
  const input = useRef<HTMLInputElement>(null);
  function clear() {
    setQuery("");
    setMine(false);
    input.current?.focus();
  }
  function matches(name: string) {
    return !search || normalizeRosterName(name).includes(search);
  }
  return { query, setQuery, mine, setMine, input, clear, matches, active: !!search || mine };
}

export function NameFilter({
  filter, label, mineLabel, result,
}: {
  filter: ReturnType<typeof useNameFilter>;
  label: string;
  mineLabel?: string;
  result: string;
}) {
  const { query, setQuery, input, clear, mine, setMine, active } = filter;
  return (
    <div>
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative flex min-w-0 flex-1 basis-40 sm:max-w-sm">
          <svg aria-hidden className="pointer-events-none absolute left-3 top-3.5 size-4 text-muted" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
            <circle cx="10" cy="10" r="7" /><path d="m15 15 6 6" />
          </svg>
          <input
            type="search"
            ref={input}
            value={query}
            autoComplete="off"
            aria-label={label}
            placeholder={label}
            className="h-11 w-full rounded-lg border border-line bg-bg pl-9 pr-14 text-base placeholder:text-muted placeholder-shown:pr-1 focus-visible:ring-2 focus-visible:ring-accent sm:text-sm [&::-webkit-search-cancel-button]:hidden"
            onChange={(event) => { setMine(false); setQuery(event.target.value); }}
            onKeyDown={(event) => {
              if (event.key === "Escape" && !event.nativeEvent.isComposing && (query || mine)) {
                event.preventDefault();
                clear();
              }
            }}
          />
          {query ? (
            <button type="button" onClick={clear} aria-label={`Clear ${label.toLowerCase()}`}
              className="absolute inset-y-0 right-0 px-2.5 text-xs font-semibold text-info hover:underline">
              Clear
            </button>
          ) : null}
        </div>
        {mineLabel ? (
          <button
            type="button"
            aria-pressed={mine}
            onClick={() => { setQuery(""); setMine(!mine); }}
            className={cn("h-11 rounded-lg border px-3 text-sm font-medium",
              mine ? "border-accent/50 bg-accent/10 text-accent" : "border-line bg-surface-2 hover:border-accent/50")}
          >
            {mineLabel}
          </button>
        ) : null}
      </div>
      <p role="status" className={active ? "mt-2 text-sm text-muted" : "sr-only"}>
        {active ? result : ""}
      </p>
    </div>
  );
}
