"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { SAVE_LIST_CONTEXT_EVENT } from "@/lib/navigation-context";
import { useFollows } from "@/components/follows";
import { DOTA_ROLES } from "@/lib/roles";
import { cn, normalizeRosterName } from "@/lib/utils";

// Keep the cards server-rendered. Archived rosters only pass their names.
type RosterCard = {
  teamId?: string;
  names: string[];
  card: ReactNode;
  group?: string | null;
  mmr?: number;
  budget?: number;
  kickoff?: number;
  live?: boolean;
  hasRoles?: boolean;
};

// Below sm, where the page reads as a list until the reader picks cards. Keep
// it the same width as `roster-list` and `roster-bare` in globals.css.
const PHONE = "(width < 40rem)";
const watchPhone = (onChange: () => void) => {
  const media = window.matchMedia(PHONE);
  media.addEventListener("change", onChange);
  return () => media.removeEventListener("change", onChange);
};

type Sort = "default" | "name" | "mmr" | "budget" | "next";

export function filterRosters(
  rosters: RosterCard[],
  query: string,
  group = "",
  sort: Sort = "default",
) {
  const search = normalizeRosterName(query);
  const visible = search || group
    ? rosters.filter((r) =>
        (!group || r.group === group) &&
        (!search || r.names.some((name) => normalizeRosterName(name).includes(search))),
      )
    : rosters;
  // Stable ties retain the league's order. Never reorder the source cards.
  if (sort === "default") return visible;
  return [...visible].sort((a, b) => {
    if (sort === "name") return a.names[0].localeCompare(b.names[0], "en", {
      sensitivity: "base", numeric: true,
    });
    if (sort === "next") {
      return Number(!!b.live) - Number(!!a.live) ||
        (a.kickoff ?? Number.MAX_SAFE_INTEGER) - (b.kickoff ?? Number.MAX_SAFE_INTEGER);
    }
    return (b[sort] ?? -1) - (a[sort] ?? -1);
  });
}

export function RosterDirectory({
  heading,
  rosters,
  className,
  orderLabel,
  seasonId,
}: {
  heading: ReactNode;
  rosters: RosterCard[];
  className: string;
  orderLabel?: string;
  seasonId?: string;
}) {
  // The archive keeps its own search. Only /teams owns these URL keys.
  const params = useSearchParams();
  const seed = (key: string) => seasonId ? params.get(key) ?? "" : "";
  const [query, setQuery] = useState(() => seed("q"));
  const [sort, setSort] = useState(() => seed("sort"));
  const [group, setGroup] = useState(() => seed("group"));
  const hasRoles = !!seasonId && rosters.some(r => r.hasRoles);
  const [view, setView] = useState(() => seed("view"));
  const phone = useSyncExternalStore(watchPhone, () => window.matchMedia(PHONE).matches, () => false);
  const roles = hasRoles && view === "roles";
  // No choice made: CSS lists the teams on a phone (twelve open rosters ran to
  // ten screens) and shows cards from sm, so the first paint is already right.
  // `phone` only tells the List button what the reader is looking at.
  const auto = !!seasonId && !roles && view !== "list" && view !== "cards";
  const list = view === "list" || (auto && phone);
  const [following, setFollowing] = useState(() => seed("following") === "1");
  const { followed: followedIds } = useFollows("teams");
  const followed = rosters.filter((r) => r.teamId && followedIds.includes(r.teamId));
  const input = useRef<HTMLInputElement>(null);
  const groups = [...new Set(rosters.flatMap((r) => r.group ? [r.group] : []))].sort();
  const groupFilter = groups.length > 1 && groups.includes(group) ? group : "";
  const canSort = orderLabel && rosters.length > 1;
  const options: { value: Sort; label: string }[] = [];
  if (canSort) {
    options.push({ value: "default", label: orderLabel }, { value: "name", label: "Name A–Z" });
    if (rosters.some((r) => r.live || r.kickoff != null)) {
      options.push({ value: "next", label: "Next match" });
    }
    if (rosters.some((r) => r.mmr)) options.push({ value: "mmr", label: "Avg MMR ↓" });
    if (rosters.some((r) => r.budget != null)) options.push({ value: "budget", label: "Budget ↓" });
  }
  const order = options.find(({ value }) => value === sort)?.value ?? "default";
  const visible = filterRosters(following ? followed : rosters, query, groupFilter, order);
  const filtered = query.trim() || groupFilter || following;
  // Keep searches shareable, without issuing a new page request per key.
  // The return link captures this URL even on an immediate result click.
  useEffect(() => {
    if (!seasonId) return;
    const sync = () => {
      const url = new URL(window.location.href);
      if (url.pathname !== "/teams") return;
      const values = {
        q: query,
        group: groupFilter,
        sort: order === "default" ? "" : order,
        view: view === "list" || view === "cards" ? view : roles ? "roles" : "",
        following: following ? "1" : "",
      };
      for (const [key, value] of Object.entries(values)) {
        if (value) url.searchParams.set(key, value);
        else url.searchParams.delete(key);
      }
      if (url.href !== window.location.href) window.history.replaceState(null, "", url);
    };
    // Only typing needs a debounce. Discrete actions (including clearing
    // all filters) must survive an immediate reload or a trip to Home.
    const typing = query && query !== new URL(window.location.href).searchParams.get("q");
    const timer = typing ? window.setTimeout(sync, 200) : undefined;
    if (!typing) sync();
    window.addEventListener(SAVE_LIST_CONTEXT_EVENT, sync);
    window.addEventListener("pagehide", sync);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener(SAVE_LIST_CONTEXT_EVENT, sync);
      window.removeEventListener("pagehide", sync);
    };
  }, [seasonId, query, groupFilter, order, view, roles, following]);
  const clear = () => {
    setQuery("");
    input.current?.focus();
  };

  return (
    <>
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
        {heading}
        {rosters.length > 1 ? (
          <div data-page-jump={seasonId ? "Find a team or player" : undefined} className="flex min-w-0 gap-2 sm:ml-auto">
            <div className="relative min-w-0 flex-1 sm:min-w-64">
              <svg
                aria-hidden
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted"
              >
                <circle cx="10.5" cy="10.5" r="7" />
                <path d="m16 16 5 5" />
              </svg>
              <input
                ref={input}
                type="search"
                aria-label="Search by team or player"
                placeholder={seasonId ? "Team or player" : "Search by team or player"}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Escape" && query && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    clear();
                  }
                }}
                className="h-11 w-full rounded-lg border border-line bg-surface pl-9 pr-14 text-base placeholder:text-muted placeholder-shown:pr-2 focus:border-accent/60 focus:outline-none focus:ring-2 focus:ring-accent/50 sm:text-sm [&::-webkit-search-cancel-button]:hidden"
              />
              {query ? (
                <button
                  type="button"
                  aria-label="Clear roster search"
                  onClick={clear}
                  className="absolute inset-y-0 right-0 rounded-lg px-3 text-xs font-medium text-info hover:underline"
                >
                  Clear
                </button>
              ) : null}
            </div>
            {hasRoles && (
              <button
                type="button"
                aria-pressed={roles}
                aria-label="Show player roles"
                title={roles ? "Show roster cards" : "Show signup positions for every team"}
                onClick={() => setView(roles ? "" : "roles")}
                className={cn(
                  "inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-lg border px-2.5 text-sm font-medium",
                  roles ? "border-accent/50 bg-accent/10 text-accent" : "border-line bg-surface text-muted hover:text-fg",
                )}
              >
                <svg aria-hidden className="hidden size-4 sm:block" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.6">
                  <rect x="2" y="2" width="14" height="14" rx="2" />
                  <path d="M2 7h14M2 11h14M7 2v14m4-14v14" />
                </svg>
                Roles
              </button>
            )}
            {seasonId ? (
              <button
                type="button"
                aria-pressed={list}
                aria-label="Compact list"
                title={list ? "Show roster cards" : "Show compact list"}
                onClick={() => setView(list ? (phone ? "cards" : "") : phone ? "" : "list")}
                className={cn(
                  "inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-lg border px-2.5 text-sm font-medium",
                  list ? "border-accent/50 bg-accent/10 text-accent" : "border-line bg-surface text-muted hover:text-fg",
                )}
              >
                <svg aria-hidden className="hidden size-4 sm:block" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
                  <path d="M2 4h1m3 0h10M2 9h1m3 0h10M2 14h1m3 0h10" />
                </svg>
                List
              </button>
            ) : null}
          </div>
        ) : null}
        {canSort ? (
          <div className="flex items-center gap-2">
            {groups.length > 1 ? (
              <select
                aria-label="Filter by group"
                className="h-11 min-w-0 rounded-lg border border-line bg-surface px-2 text-sm"
                value={groupFilter}
                onChange={(e) => setGroup(e.target.value)}
              >
                <option value="">All groups</option>
                {groups.map((g) => <option key={g} value={g}>Group {g}</option>)}
              </select>
            ) : null}
            <label className="flex min-w-0 flex-1 items-center rounded-lg border border-line bg-surface pl-2.5 focus-within:ring-2 focus-within:ring-accent/60 sm:flex-none">
              <span aria-hidden className="shrink-0 text-xs text-muted">Sort by</span>
              <select
                aria-label="Sort teams by"
                className="h-[42px] min-w-0 flex-1 rounded-lg bg-surface px-1.5 text-sm"
                value={order}
                onChange={(e) => setSort(e.target.value)}
              >
                {options.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
          </div>
        ) : null}
      </div>
      <div className={filtered || followed.length ? "flex flex-wrap items-center gap-2.5" : "sr-only"}>
        {following || followed.length ? (
          <button
            type="button"
            aria-pressed={following}
            onClick={() => setFollowing(!following)}
            className={cn(
              "inline-flex min-h-10 items-center gap-1.5 rounded-lg border px-3 text-sm font-medium",
              following ? "border-accent/50 bg-accent/10 text-accent" : "border-line bg-surface hover:border-accent/50",
            )}
          >
            <span aria-hidden className="text-accent">★</span> Following ({followed.length})
          </button>
        ) : null}
        <p role="status" className="text-sm text-muted">
          {filtered && (visible.length
            ? `Showing ${visible.length} of ${rosters.length} teams`
            : following && !followed.length
              ? "You don’t follow any teams yet. Use the star beside a team."
              : groupFilter
                ? `No teams found in Group ${groupFilter}. Try all groups or another name.`
                : "No teams found. Try another team or player name.")}
        </p>
        {seasonId && filtered ? (
          <button
            type="button"
            className="min-h-10 rounded-lg px-1.5 text-sm font-medium text-info hover:underline"
            onClick={() => {
              setGroup("");
              setFollowing(false);
              clear();
            }}
          >
            Clear filters
          </button>
        ) : null}
      </div>
      {roles && visible.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted">
          <span className="font-semibold text-fg">Signup preferences</span>
          {DOTA_ROLES.map(role => <span key={role.key}>
            <strong className="text-fg">{role.key}</strong> {role.label}
          </span>)}
        </div>
      )}
      {visible.length ? (
        <div
          data-view={view === "list" ? "list" : roles ? "roles" : auto ? "auto" : undefined}
          data-hide-rosters={query.trim() ? undefined : view === "list" ? "" : auto ? "auto" : undefined}
          className={cn("group/directory", view === "list" ? "grid grid-cols-1 gap-2" : className, auto && "max-sm:gap-2")}
        >
          {visible.map(({ card }) => card)}
        </div>
      ) : groupFilter ? (
        <button
          type="button"
          className="min-h-11 rounded-lg border border-line bg-surface px-3 text-sm font-medium text-info hover:bg-surface-2"
          onClick={() => {
            setGroup("");
            input.current?.focus();
          }}
        >
          Search all groups
        </button>
      ) : null}
    </>
  );
}
