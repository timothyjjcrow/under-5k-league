"use client";

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
} from "react";
import Link from "@/components/app-link";
import { Avatar, TeamCrest } from "@/components/ui";
import { PageSymbol } from "@/components/page-symbol";
import { HeroIcon } from "@/components/hero-icon";
import { usePlayerPins, useTeamPins } from "@/components/team-pins";
import { leagueSearch, type LeagueDirectory } from "@/lib/league-search";
import type { NavLink } from "@/lib/site-nav";
import { cn } from "@/lib/utils";

function SearchIcon() {
  return (
    <svg
      aria-hidden
      width="19"
      height="19"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
    >
      <circle cx="10.5" cy="10.5" r="7.5" />
      <path d="m16 16 5 5" />
    </svg>
  );
}

const subscribe = () => () => {};

export function SearchTrigger({ onOpen }: { onOpen: () => void }) {
  const shortcut = useSyncExternalStore(
    subscribe,
    () => /Mac|iPhone|iPad/.test(navigator.userAgent) ? "⌘ K" : "Ctrl K",
    () => "Ctrl K",
  );
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label="Search league"
      aria-haspopup="dialog"
      aria-keyshortcuts="Control+k Meta+k"
      className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-2 rounded-lg text-sm text-muted transition-colors hover:bg-surface-2 hover:text-fg lg:min-h-10 lg:@min-[7rem]/search:border lg:@min-[7rem]/search:border-line lg:@min-[7rem]/search:bg-surface lg:@min-[7rem]/search:px-3"
    >
      <SearchIcon />
      <span className="hidden lg:@min-[7rem]/search:inline">Search</span>
      <kbd
        aria-hidden
        className="hidden rounded border border-line whitespace-nowrap px-1.5 text-xs lg:@min-[11rem]/search:inline"
      >
        {shortcut}
      </kbd>
    </button>
  );
}

/** Native modal for focus containment, Escape and returning focus to the
 * opener. Keep navigation usable while names load, or if the request fails. */
export function LeagueSearch({
  pages,
  seasonId,
  onDismiss,
}: {
  pages: NavLink[];
  seasonId: string | null;
  onDismiss: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLUListElement>(null);
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState("All");
  const [attempt, setAttempt] = useState(0);
  const [directory, setDirectory] = useState<LeagueDirectory | null>(null);
  const [failed, setFailed] = useState(false);
  const hasPool = pages.some((page) => page.href === "/players");
  const hasTeams = pages.some((page) => page.href === "/teams");
  const hasHeroes = pages.some(page => page.href === "/meta");
  const { pinned } = useTeamPins(seasonId ?? "");
  const { pinned: savedPlayers } = usePlayerPins(seasonId ?? "");
  const hint = hasHeroes && hasTeams
    ? "Find a player, team, hero or page"
    : hasTeams
    ? "Find a player, team or page"
    : hasPool
      ? "Find a player or page"
      : "Go to a page";

  // Close before React removes the dialog. Only a connected dialog can
  // return focus to the trigger when it leaves the top layer.
  useLayoutEffect(() => {
    const modal = dialog.current!;
    modal.showModal();
    input.current?.focus();
    return () => modal.close();
  }, []);

  useEffect(() => {
    if (!hasPool) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      try {
        const response = await fetch("/api/league-search", {
          signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
        });
        if (!response.ok) throw new Error("Directory unavailable");
        const data: LeagueDirectory = await response.json();
        if (!signal.aborted) setDirectory(data);
      } catch {
        if (!signal.aborted) setFailed(true);
      }
    }
    void load();
    return () => controller.abort();
  }, [hasPool, attempt]);

  const followed = !query.trim() && hasTeams
    ? (directory?.teams ?? []).filter(t => pinned.includes(t.id)).map(t => ({
        ...t, label: t.name, href: "/teams/" + t.id, kind: "Team" as const,
      }))
    : [];
  const saved = !query.trim() && hasPool
    ? (directory?.players ?? []).filter(p => savedPlayers.includes(p.id)).map(p => ({
        ...p, label: p.name, href: "/players/" + p.id, kind: "Player" as const,
      }))
    : [];
  const all = leagueSearch(pages, directory, query);
  const matches = scope === "All"
    ? [...followed, ...saved, ...all.filter(r => !followed.some(t => t.href === r.href) && !saved.some(p => p.href === r.href))]
    : all.filter(item => item.kind === scope);
  const loading = hasPool && !directory && !failed;
  function navigate(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing) return;
    // A native search field otherwise consumes the first Escape to clear it.
    if (event.key === "Escape") {
      event.preventDefault();
      onDismiss();
      return;
    }
    const links = results.current?.querySelectorAll("a");
    if (!links?.length) return;
    if (event.key === "Enter" && event.target === input.current) {
      event.preventDefault();
      // A matching nickname may outrank every page once the directory
      // arrives. An explicitly focused page link is still immediately usable.
      if (loading && (scope === "All" || scope === "Player" || scope === "Team")) return;
      links[0].click();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const index = Array.from(links).indexOf(
        event.target as HTMLAnchorElement,
      );
      const next = index + (event.key === "ArrowDown" ? 1 : -1);
      if (next === -1 || next === links.length) input.current?.focus();
      else links[next < 0 ? links.length - 1 : next].focus();
    }
  }

  return (
    <dialog
      ref={dialog}
      aria-label="Search league"
      onCancel={onDismiss}
      onClick={(event) => {
        if (event.target === event.currentTarget) onDismiss();
      }}
      onKeyDown={navigate}
      className="fixed inset-x-0 top-3 bottom-auto mx-auto w-[calc(100%-1.5rem)] max-w-xl overflow-hidden rounded-2xl border border-line bg-surface p-0 text-fg shadow-2xl backdrop:bg-black/65 backdrop:backdrop-blur-sm sm:top-[12dvh]"
    >
      <div className="flex max-h-[85dvh] flex-col">
        <div className="flex items-center gap-3 border-b border-line p-3 pl-4">
          <div className="relative min-w-0 flex-1">
            <span className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted">
              <SearchIcon />
            </span>
            <input
              ref={input}
              type="search"
              autoComplete="off"
              aria-label="Search league"
              placeholder="Search league…"
              value={query}
              onChange={(event) => {
                setQuery(event.target.value);
                if (!event.target.value.trim()) setScope("All");
                results.current?.scrollTo(0, 0);
              }}
              className="h-11 w-full rounded-lg bg-bg pr-3 pl-10"
            />
          </div>
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Close search"
            className="grid size-11 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg"
          >
            <svg
              width="20"
              height="20"
              aria-hidden
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            >
              <path d="m6 6 12 12M6 18 18 6" />
            </svg>
          </button>
        </div>
        {query.trim() && (hasPool || hasHeroes) ? (
          <div role="group" aria-label="Filter search results" className="flex gap-1 border-b border-line-soft p-2 text-xs min-[375px]:text-sm">
            {["All", ...(hasPool ? ["Player"] : []), ...(hasTeams ? ["Team"] : []), ...(hasHeroes ? ["Hero"] : []), "Page"].map(kind => (
              <button type="button" key={kind} aria-pressed={kind === scope}
                className={cn("min-h-11 flex-1 rounded-lg font-medium sm:min-h-9",
                  kind === scope ? "bg-accent/15 text-accent" : "text-muted hover:bg-surface-2 hover:text-fg")}
                onClick={() => {
                  setScope(kind);
                  results.current?.scrollTo(0, 0);
                  input.current?.focus();
                }}>
                {kind === "All" ? kind : kind === "Hero" ? "Heroes" : kind + "s"}
              </button>
            ))}
          </div>
        ) : null}
        <div
          role="status"
          className="px-5 pt-4 pb-2 text-xs font-medium text-muted"
        >
          {!query.trim()
            ? hint
            : loading
              ? "Loading names…"
              : matches.length === 0
                ? all.length ? "No matches in this category. Try All." : "No matches. Try a shorter name."
                : `${matches.length} ${matches.length === 1 ? "result" : "results"}`}
          {failed && (
            <p className="mt-1 text-accent">
              Names couldn’t load. You can still search pages.
              <button type="button" className="ml-2 min-h-10 font-medium text-info underline" onClick={() => {
                setFailed(false);
                setAttempt(attempt + 1);
                input.current?.focus();
              }}>Retry</button>
            </p>
          )}
        </div>
        <ul
          ref={results}
          aria-label="Search results"
          aria-busy={loading}
          className="min-h-0 overflow-y-auto overscroll-contain px-2 pb-2"
        >
          {matches.map((item) => (
            <li key={item.kind + item.href}>
              <Link
                href={item.href}
                onNavigate={onDismiss}
                className="group flex min-h-12 items-center gap-3 rounded-lg px-3 text-sm hover:bg-surface-2 focus-visible:bg-surface-2 focus-visible:outline-offset-[-2px]"
              >
                <span
                  aria-hidden
                  className="grid size-7 shrink-0 place-items-center text-muted"
                >
                  {item.kind === "Team" ? (
                    <TeamCrest
                      name={item.label}
                      seed={item.id}
                      logoUrl={item.logoUrl}
                      size={28}
                    />
                  ) : item.kind === "Player" ? (
                    <Avatar name={item.label} src={item.avatar} size={28} />
                  ) : item.kind === "Hero" ? (
                    <HeroIcon hero={item.hero} size={26} />
                  ) : (
                    <PageSymbol href={item.href} />
                  )}
                </span>
                <span className="min-w-0 flex-1 font-medium [overflow-wrap:anywhere]">
                  {item.label}
                </span>
                {item.kind === "Team" && pinned.includes(item.id) && (
                  <span className="text-accent" aria-label="Pinned in this browser" role="img">★</span>
                )}
                {item.kind === "Player" && savedPlayers.some(id => item.href === "/players/" + id) && (
                  <span className="text-accent" aria-label="Saved player" role="img">★</span>
                )}
                <span className="text-xs text-muted">{item.kind}</span>
                <span
                  aria-hidden
                  className="text-muted group-hover:text-accent"
                >
                  →
                </span>
              </Link>
            </li>
          ))}
        </ul>
        <div className="hidden justify-between border-t border-line-soft bg-bg/40 px-5 py-3 text-xs text-muted sm:flex">
          <span>↑ ↓ Navigate</span>
          <span>Enter to open</span>
          <span>Esc to close</span>
        </div>
      </div>
    </dialog>
  );
}
