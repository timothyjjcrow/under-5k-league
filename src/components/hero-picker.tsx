"use client";

import { useContext, useMemo, useRef, useState } from "react";
import { FormChangeContext } from "@/components/action-form";
import {
  HEROES,
  clampHeroList,
  type Hero,
  heroById,
  heroIcon,
  parseHeroList,
  searchHeroes,
  findHero,
} from "@/lib/heroes";
import { buttonClasses } from "@/components/ui";
import { cn } from "@/lib/utils";

// Match saveRegistration's whole-name limit, including the comma and space
// between picks. Never trim the list that came from an existing profile.
export function heroChoiceProblem(current: string, nextName: string): string | null {
  const proposed = current ? `${current}, ${nextName}` : nextName;
  return clampHeroList(proposed, 200) === proposed
    ? null
    : `${nextName} would put your favorites over 200 characters. Remove a hero or choose a shorter name. Your picks are unchanged.`;
}

/**
 * Searchable multi-select for Dota heroes. Writes the chosen heroes' canonical
 * names into a hidden input (comma-separated) so it drops into the existing
 * `favoriteHeroes` form field with no server-side change.
 */
export function HeroPicker({
  name,
  defaultValue,
  max = 12,
  suggestions = [],
}: {
  name: string;
  defaultValue?: string | null;
  max?: number;
  /** Hero ids offered as one-tap adds (the player's most-played pub heroes).
   *  Never pre-selected: picking favorites stays a deliberate choice. */
  suggestions?: number[];
}) {
  const markDirty = useContext(FormChangeContext);
  const [selected, setSelected] = useState<Hero[]>(
    () => parseHeroList(defaultValue).matched,
  );
  const [query, setQuery] = useState("");
  const [warning, setWarning] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  const selectedIds = useMemo(
    () => new Set(selected.map((h) => h.id)),
    [selected],
  );
  const search = useRef<HTMLInputElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const results = useMemo(() => query.trim()
    ? searchHeroes(query, HEROES.length)
    : HEROES, [query]);
  const close = () => {
    setOpen(false);
    setWarning(null);
    setQuery("");
    requestAnimationFrame(() => document.getElementById("signup-heroes")?.focus());
  };

  const atMax = selected.length >= max;
  const value = selected.map((h) => h.name).join(", ");
  const offered = atMax
    ? []
    : suggestions
        .map((id) => heroById(id))
        .filter((h): h is Hero => h !== null && !selectedIds.has(h.id));

  function toggle(hero: Hero) {
    const removing = selectedIds.has(hero.id);
    if (!removing) {
      if (atMax) return false;
      const problem = heroChoiceProblem(value, hero.name);
      if (problem) {
        setWarning(problem);
        return false;
      }
    }
    setWarning(null);
    markDirty();
    setSelected(removing ? selected.filter(h => h.id !== hero.id) : [...selected, hero]);
    return true;
  }

  const notice = warning && (
    <p role="alert" className="mb-2 rounded-lg border border-accent/40 bg-accent/10 px-3 py-2 text-sm text-accent">
      {warning}
    </p>
  );

  return (
    <div role="group" aria-label="Favorite heroes">
      <input type="hidden" name={name} value={value} />

      {selected.length > 0 ? (
        <div className="mb-2 flex flex-wrap gap-1.5">
          {selected.map((h) => (
            <button
              type="button"
              key={h.id}
              onClick={() => toggle(h)}
              title={`Remove ${h.name}`} aria-label={`Remove ${h.name}`}
              className="group flex items-center gap-1.5 rounded-full border border-accent/40 bg-accent/10 py-1 pl-1 pr-2 text-xs font-medium"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={heroIcon(h)}
                alt=""
                width={20}
                height={20}
                style={{ width: 20, height: 20 }}
                className="rounded"
              />
              {h.name}
              <span className="text-muted transition-colors group-hover:text-danger">
                ×
              </span>
            </button>
          ))}
        </div>
      ) : null}

      {offered.length > 0 ? (
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted">Most played (pubs):</span>
          {offered.map((h) => (
            <button
              type="button"
              key={h.id}
              onClick={() => toggle(h)}
              aria-label={`Add ${h.name}`}
              className="flex items-center gap-1.5 rounded-full border border-dashed border-line py-1 pl-1 pr-2 text-xs font-medium transition-colors hover:border-accent/60 hover:bg-accent/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={heroIcon(h)}
                alt=""
                width={20}
                height={20}
                style={{ width: 20, height: 20 }}
                className="rounded"
              />
              <span aria-hidden>+</span>
              {h.name}
            </button>
          ))}
        </div>
      ) : null}

      {!open && notice}
      {!open ? (
        <button
          type="button"
          id="signup-heroes"
          onClick={() => setOpen(true)}
          className={buttonClasses("secondary", "sm", "min-h-11")}
        >
          + Add heroes
        </button>
      ) : (
        <div className="rounded-lg border border-line bg-surface-2/30 p-2">
          <div className="relative mb-2">
            <input
              type="text"
              value={query}
              autoFocus
              id="signup-heroes"
              aria-label="Search heroes"
              autoComplete="off"
              ref={search}
              onChange={(e) => {
                setWarning(null);
                setQuery(e.target.value);
                grid.current?.scrollTo(0, 0);
              }}
              onKeyDown={event => {
                if (event.nativeEvent.isComposing) return;
                if (event.key === "Escape") {
                  event.preventDefault();
                  close();
                }
                if (event.key !== "Enter" && event.key !== "ArrowDown") return;
                // Searching for a hero must never submit the signup.
                event.preventDefault();
                const match = findHero(query) ?? (results.length === 1 ? results[0] : null);
                if (event.key === "Enter" && match && !selectedIds.has(match.id) && !atMax) {
                  if (!toggle(match)) return;
                  setQuery("");
                  grid.current?.scrollTo(0, 0);
                } else {
                  grid.current?.querySelector<HTMLButtonElement>("button:enabled")?.focus();
                }
              }}
              placeholder="Search heroes…"
              className="h-11 w-full rounded-md border border-line bg-surface-2/50 pl-3 pr-10 text-base sm:text-sm outline-none focus:border-accent/60"
            />
            {query ? (
              <button
                type="button"
                onClick={() => { setWarning(null); setQuery(""); search.current?.focus(); grid.current?.scrollTo(0, 0); }}
                aria-label="Clear search"
                className="absolute right-0 top-1/2 grid size-11 -translate-y-1/2 place-items-center rounded-full text-muted transition-colors hover:bg-surface-2 hover:text-fg"
              >
                ✕
              </button>
            ) : null}
          </div>
          <div className="mb-2 flex items-center justify-between gap-2">
            <span role="status" className="text-xs text-muted">
              {selected.length}/{max} selected · {atMax ? "Remove one to add another" : `${results.length} found`}
            </span>
            <button type="button" onClick={close} className={buttonClasses("secondary", "sm", "min-h-10")}>
              Done
            </button>
          </div>
          {notice}
          <div ref={grid} className="grid max-h-56 grid-cols-[repeat(auto-fit,minmax(min(9rem,100%),1fr))] gap-1 overflow-y-auto">
            {results.map((h) => {
              const isSel = selectedIds.has(h.id);
              const disabled = !isSel && atMax;
              return (
                <button
                  type="button"
                  key={h.id}
                  disabled={disabled}
                  aria-pressed={isSel}
                  onClick={() => toggle(h)}
                  className={cn(
                    "flex min-h-11 items-center gap-2 rounded-md px-2 py-1.5 focus-visible:-outline-offset-2 text-left text-sm transition-colors",
                    isSel
                      ? "bg-accent/15 ring-1 ring-accent/40"
                      : "hover:bg-surface-2",
                    disabled ? "opacity-40" : "",
                  )}
                >
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={heroIcon(h)}
                    alt=""
                    loading="lazy"
                    width={22}
                    height={22}
                    style={{ width: 22, height: 22 }}
                    className="shrink-0 rounded"
                  />
                  <span className="[overflow-wrap:anywhere]">{h.name}</span>
                </button>
              );
            })}
            {results.length === 0 ? (
              <p className="col-span-full p-2 text-sm text-muted [overflow-wrap:anywhere]">
                No heroes match &ldquo;{query}&rdquo;.
              </p>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}
