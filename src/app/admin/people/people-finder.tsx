"use client";

import { useId, useRef, useState } from "react";
import { nameMatchesQuery } from "@/lib/name-search";
import { revealSignups } from "@/components/admin-signup-review";
import type { ReviewGroup } from "@/components/admin/signup-review-filter";
import { cn } from "@/lib/utils";

const shortcuts = [
  ["adm-teams", "Captains"],
  ["adm-roster", "Roster moves"],
  ["adm-signups", "Players"],
  ["people-standins", "Standins"],
  ["people-removed", "Removed"],
  ["adm-reach", "Discord reach"],
  ["adm-medal-approvals", "Medal approvals"],
];

type Result = { target: HTMLElement; label: string; context: string; hidden?: boolean };

// Only inspect the names the admin already sees. Do this on interaction so a
// refresh, streamed section or change of signup filters needs no second index.
function findPeople(scope: HTMLElement, term: string) {
  const hits: Result[] = [];
  if (!term.trim()) {
    for (const [id, label] of shortcuts) {
      const target = scope.querySelector<HTMLElement>(`#${id}`);
      if (target) hits.push({ target, label, context: "" });
    }
  } else {
    for (const target of scope.querySelectorAll<HTMLElement>("[data-person-name]")) {
      const { personName = "", personTeam = "", personKind = "" } = target.dataset;
      if (!nameMatchesQuery(`${personName} ${personTeam}`, term)) continue;
      hits.push({
        target,
        label: personName,
        context: [personKind, personTeam].filter(Boolean).join(" · "),
        hidden: target.hidden,
      });
    }
  }
  return { hits: hits.sort((a, b) => Number(!!a.hidden) - Number(!!b.hidden)) };
}

function jumpTo(target: HTMLElement) {
  const fold = target.closest<HTMLDetailsElement>("details[data-section-jump]");
  if (fold) fold.open = true;
  if (!target.hasAttribute("tabindex")) target.tabIndex = -1;
  target.focus({ preventScroll: true });
  target.scrollIntoView({ behavior: "instant", block: target.dataset.personName ? "center" : "start" });
  // A short phone in landscape can otherwise centre the row behind both
  // pinned bars. Avoid scrolling the outer page on normal-height screens.
  const top = target.getBoundingClientRect().top;
  if (top < 185) window.scrollBy({ top: top - 185, behavior: "instant" });
}

export function PeopleTasks({ captains, signupCount, volunteers, freeAgents, standins, review, links }: {
  captains: number;
  signupCount: number;
  volunteers: number | null;
  freeAgents: number | null;
  standins: number;
  review: number;
  links: number;
}) {
  const tasks: { title: string; count: number; group?: ReviewGroup; id?: string }[] = [
    { title: "Captains", count: captains, id: "adm-teams" },
    { title: "Players", count: signupCount, group: "all" },
    ...(volunteers !== null ? [{ title: "Captain volunteers", count: volunteers, group: "volunteer" as const }] : []),
    ...(freeAgents !== null ? [{ title: "Free agents", count: freeAgents, group: "free" as const }] : []),
    { title: "Player review", count: review, group: "review" },
    { title: "No Discord link", count: links, group: "unlinked" },
    { title: "Standins", count: standins, id: "people-standins" },
  ];
  return (
    <div aria-label="People shortcuts" role="group" className="grid grid-cols-3 gap-1.5 sm:flex sm:flex-wrap">
      {tasks.map(({ title, count, group, id }) => (
        <button
          key={title}
          type="button"
          disabled={count === 0}
          onClick={() => {
            const target = document.getElementById(id ?? "adm-signups");
            if (!target) return;
            const controls = target.querySelector<HTMLElement>("[data-signup-review]");
            if (controls) revealSignups(controls, group);
            requestAnimationFrame(() => jumpTo(target));
          }}
          className={cn(
            "flex min-h-14 flex-col items-center justify-center rounded-lg border border-line bg-surface px-1 py-1.5 text-xs text-muted enabled:hover:border-info/70 disabled:opacity-65 sm:min-w-24 sm:flex-1 sm:px-2",
            count > 0 && "text-fg",
          )}
        >
          <strong className={cn("text-lg tabular-nums", count > 0 && (group === "review" || group === "unlinked" ? "text-accent" : "text-info"))}>{count}</strong>
          {title}
        </button>
      ))}
    </div>
  );
}

/** Jump to a row, leaving lists and their forms mounted. No form, URL state,
 * or keystroke handlers outside this tool. Only explicit choices move focus. */
export function PeopleFinder() {
  const panel = useId();
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<ReturnType<typeof findPeople> | null>(null);

  function refresh(value: string) {
    const scope = root.current?.closest("section");
    if (scope) setResults(findPeople(scope, value));
  }
  function jump(target: HTMLElement) {
    if (!target.isConnected) {
      refresh(query);
      return;
    }
    setResults(null);
    // Never focus or open an editor, a confirmation or a submit button.
    // A long list on a phone folds its later rows with CSS, not `hidden`.
    if (target.hidden || getComputedStyle(target).display === "none") {
      revealSignups(target);
      requestAnimationFrame(() => jumpTo(target));
    } else jumpTo(target);
  }

  return (
    <div
      ref={root}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setResults(null);
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Escape") {
          event.preventDefault();
          input.current?.focus({ preventScroll: true });
          setResults(null);
        } else if (results?.hits.length && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
          event.preventDefault();
          const buttons = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("[data-finder-result]")];
          const direction = event.key === "ArrowDown" ? 1 : -1;
          const index = buttons.indexOf(event.target as HTMLButtonElement);
          const next = index === -1 && direction < 0 ? buttons.length - 1 : index + direction;
          (buttons[next] ?? input.current)?.focus();
        }
      }}
      className="sticky top-[7.5rem] z-10 bg-bg/95 py-1.5 backdrop-blur lg:top-[7.125rem] [&~*_[id]]:scroll-mt-48 [&~*[id]]:scroll-mt-48 [&~*_[data-person-name]:focus]:bg-info/10 [&~*_[data-person-name]:focus]:outline-2 [&~*_[data-person-name]:focus]:outline-info"
    >
      <div className="relative max-w-xl">
        <div className="flex items-center gap-2 rounded-lg border border-line bg-surface px-3 focus-within:border-info">
          <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden className="shrink-0 text-muted">
            <circle cx="10" cy="10" r="7" /><path d="m15 15 6 6" />
          </svg>
          <input
            ref={input}
            type="text"
            role="searchbox"
            aria-label="Find a person or team on this page"
            aria-controls={results ? panel : undefined}
            autoComplete="off"
            spellCheck={false}
            placeholder="Find a person or team…"
            className="h-11 min-w-0 flex-1 text-base placeholder:text-muted focus:outline-none sm:text-sm"
            value={query}
            onFocus={() => refresh(query)}
            onClick={() => refresh(query)}
            onKeyDown={(event) => {
              if (!event.nativeEvent.isComposing && event.key === "Enter" && query.trim() && results?.hits[0]) {
                event.preventDefault();
                jump(results.hits[0].target);
              }
            }}
            onChange={(event) => {
              setQuery(event.target.value);
              refresh(event.target.value);
            }}
          />
          {query ? (
            <button type="button" className="min-h-11 text-sm text-info" onClick={() => {
              setQuery("");
              input.current?.focus();
              refresh("");
            }}>Clear</button>
          ) : null}
        </div>
        {results ? (
          <div
            id={panel}
            // Safari may blur the field before a button gets its click.
            // Keep focus here until the click moves it to the chosen row.
            onMouseDown={(event) => event.preventDefault()}
            className="league-popover absolute inset-x-0 top-full mt-1 max-h-[min(40dvh,max(5.5rem,calc(100dvh-var(--mobile-dock-height)-11rem)))] overflow-y-auto overscroll-contain rounded-xl border border-line bg-surface p-2 shadow-xl"
          >
            <p role="status" className="px-2 py-1 text-xs text-muted">
              {query.trim()
                ? results.hits.length
                  ? `${results.hits.length} ${results.hits.length === 1 ? "result" : "results"} · Enter jumps to the first`
                  : "No matching rows in view"
                : "Jump to a section"}
            </p>
            <div className={query.trim() ? "divide-y divide-line-soft" : "grid grid-cols-2"}>
              {results.hits.map(({ target, label, context, hidden }, i) => (
                <button
                  data-finder-result
                  key={i}
                  type="button"
                  className="league-menu-item flex min-h-11 w-full flex-wrap items-center justify-between gap-x-2 rounded-md px-2 py-2 text-left text-sm hover:bg-surface-2 focus-visible:bg-surface-2"
                  onClick={() => jump(target)}
                >
                  <span className="min-w-0 font-medium text-info [overflow-wrap:anywhere]">{label}</span>
                  {context ? <span className="min-w-0 text-xs text-muted [overflow-wrap:anywhere]">{context}</span> : null}
                  {hidden && <span className="text-xs text-accent">Clear filters &amp; show</span>}
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
