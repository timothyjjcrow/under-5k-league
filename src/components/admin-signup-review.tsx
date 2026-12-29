"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import {
  signupReview,
  type ReviewFacts,
  type ReviewGroup,
  type ReviewSort,
} from "./admin/signup-review-filter";

/** Rows a phone shows before "Show all". From md the list scrolls in its own box. */
const PHONE_ROWS = 12;

const KIND = { captain: "Captain", player: "Player", standin: "Standin", removed: "Removed" };

export type SignupReviewRow = ReviewFacts & {
  key: string;
  node: ReactNode;
};

/** Only an explicit jump may clear signup filters. The header's finder can
 * target a hidden row, or request a particular queue, without reloading the
 * page or destroying an unsaved rank edit. */
export function revealSignups(target: HTMLElement, group: ReviewGroup = "all") {
  target.dispatchEvent(new CustomEvent("reveal-signups", { bubbles: true, detail: group }));
}

function queueLabel({ id, count }: { id: ReviewGroup; count: number }) {
  switch (id) {
    case "all": return `All (${count})`;
    case "review": return `Needs review (${count})`;
    case "volunteer": return `Wants captain (${count})`;
    case "unlinked": return `No Discord link (${count})`;
    case "flagged": return `Signup flags (${count})`;
    case "captain": return `Captains (${count})`;
    case "player": return `Players (${count})`;
    case "free": return `Free agents (${count})`;
    case "standin": return `Standins (${count})`;
    case "removed": return `Removed (${count})`;
  }
}

export function AdminSignupReview({
  label,
  rows,
  listClassName,
  rowClassName,
}: {
  label: string;
  rows: SignupReviewRow[];
  listClassName?: string;
  rowClassName?: string;
}) {
  const list = useRef<HTMLDivElement>(null);
  const [group, setGroup] = useState<ReviewGroup>("all");
  const [order, setOrder] = useState<ReviewSort>("default");
  const [query, setQuery] = useState("");
  const [showAll, setShowAll] = useState(false);
  const { counts, active, ordered, visible } = signupReview(rows, group, query, order);
  const filtered = active !== "all" || query.trim().length > 0;
  // Any search, filter or sort is a deliberate look: show everything it finds.
  const folded = !showAll && !filtered && order === "default" && rows.length > PHONE_ROWS + 3;
  const searchable = rows.length > 8;
  const options = counts.filter(c => c.count > 0);
  useEffect(() => {
    const root = list.current;
    const reveal = (event: Event) => {
      setQuery("");
      setGroup((event as CustomEvent<ReviewGroup>).detail);
      setShowAll(true);
    };
    root?.addEventListener("reveal-signups", reveal);
    return () => root?.removeEventListener("reveal-signups", reveal);
  }, []);

  return (
    <div ref={list} data-signup-review>
      {searchable || options.length > 1 || filtered || order !== "default" ? (
        <div className="mb-3 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            {searchable || query ? (
              <input
                type="search"
                value={query}
                onChange={event => setQuery(event.target.value)}
                placeholder="Name or team"
                aria-label={`Find a player in ${label}`}
                className="h-11 min-w-0 flex-1 basis-40 rounded-lg border border-line bg-surface-2/50 px-3 text-base outline-none focus:border-accent/60 sm:h-10 sm:max-w-xs sm:text-sm"
              />
            ) : null}
            {searchable || order !== "default" ? (
              <select aria-label={`Sort ${label}`} value={order}
                onChange={event => setOrder(event.target.value as ReviewSort)}
                className="h-11 min-w-0 max-w-full rounded-lg border border-line bg-surface-2/50 px-2 text-base sm:h-10 sm:text-sm">
                <option value="default">Default order</option>
                <option value="name">Name A–Z</option>
                <option value="high">Highest MMR</option>
                <option value="low">Lowest MMR</option>
              </select>
            ) : null}
            <span role="status" className="text-xs tabular-nums text-muted">
              {folded ? <span className="md:hidden">{PHONE_ROWS}</span> : null}
              <span className={folded ? "max-md:hidden" : undefined}>{visible.size}</span>
              {" "}of {rows.length} shown
            </span>
            {filtered || order !== "default" ? (
              <button type="button" className="min-h-10 px-2 text-sm text-info" onClick={() => {
                setGroup("all"); setQuery(""); setOrder("default");
              }}>Reset filters</button>
            ) : null}
          </div>
          {options.length > 1 ? (
            <div role="group" aria-label="Which signups to show"
              className="flex flex-wrap gap-1.5">
              {options.map(option => (
                <button key={option.id} type="button"
                  aria-pressed={active === option.id}
                  onClick={() => setGroup(option.id)}
                  className={cn(
                    "min-h-11 rounded-lg border px-2 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-info sm:min-h-9 sm:px-3 sm:text-sm",
                    active === option.id ? "border-accent/50 bg-accent/10 text-accent" : "border-line text-muted hover:border-info/60 hover:text-fg",
                  )}>
                  {queueLabel(option)}
                </button>
              ))}
            </div>
          ) : null}
          {active === "review" || active === "flagged" ? (
            <p className="text-xs leading-relaxed text-muted">
              Review the signup flags{active === "review" ? " or missing Discord link" : ""} before deciding.
              These checks are advisory.
            </p>
          ) : null}
          {visible.size === 0 ? (
            <p className="rounded-lg bg-bg/50 p-3 text-sm text-muted">
              Nobody matches in this view. Reset filters to see everyone.
            </p>
          ) : null}
        </div>
      ) : null}
      <ul aria-label={label} className={listClassName}>
        {ordered.map((r, i) => (
          <li key={r.key}
            data-person-name={r.name}
            data-person-team={r.team}
            data-person-kind={KIND[r.kind ?? "player"]}
            tabIndex={-1}
            hidden={!visible.has(r)}
            className={cn(rowClassName, folded && i >= PHONE_ROWS && "max-md:hidden")}>
            {r.node}
          </li>
        ))}
      </ul>
      {folded ? (
        <button type="button" onClick={() => setShowAll(true)}
          className="mt-2 min-h-11 w-full rounded-lg border border-line text-sm font-medium text-info focus-visible:outline-2 focus-visible:outline-info md:hidden">
          Show all {rows.length} ↓
        </button>
      ) : null}
    </div>
  );
}
