"use client";

import { useId, useRef, useState } from "react";
import Link from "@/components/app-link";
import { useRouter } from "next/navigation";
import { heroPagePath, inhouseHeroPath, searchHeroes, type Hero } from "@/lib/heroes";
import { HeroIcon } from "@/components/hero-icon";
import { buttonClasses } from "@/components/ui";
import { cn } from "@/lib/utils";

/**
 * "Find a hero": type a name or a shorthand ("jugg", "am") and pick from the
 * matches, or press Enter for the best one. Every hero has a page, picked or
 * not. Without scripts the form still works: it GETs /meta/find, which
 * redirects to the best match.
 */
export function HeroSearch({
  seasonId,
  inhouse = false,
  className,
  onFilter,
}: {
  /** An archived season's id, kept on the hero page the search opens. */
  seasonId?: string;
  /** Opens the hero's inhouse games instead of its league ones. */
  inhouse?: boolean;
  className?: string;
  /** The table under the box narrows as they type, so no list opens over it;
   *  Enter still opens the best match's page. */
  onFilter?: (query: string) => void;
}) {
  const router = useRouter();
  const inputId = useId();
  const input = useRef<HTMLInputElement>(null);
  const listId = useId();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const matches = searchHeroes(query);
  const pathOf = (hero: Hero) => inhouse ? inhouseHeroPath(hero) : heroPagePath(hero, seasonId);
  const showList = !onFilter && open && query.trim().length > 0;

  return (
    <form
      role="search"
      aria-label="Hero search"
      data-page-jump="Find a hero"
      action="/meta/find"
      method="get"
      className={cn("relative", className)}
      onSubmit={(event) => {
        event.preventDefault();
        const best = matches[0];
        if (best) router.push(pathOf(best));
        else setOpen(true);
      }}
      onBlur={(event) => {
        // Close only when focus leaves the whole search (input and list).
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          setOpen(false);
        }
      }}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (onFilter) {
          if (event.key === "Escape" && query) {
            event.preventDefault();
            setQuery("");
            onFilter("");
          }
          return;
        }
        if (event.key === "Escape" && showList) {
          event.preventDefault();
          input.current?.focus();
          setOpen(false);
          return;
        }
        if (!matches.length || !query.trim() || !["ArrowDown", "ArrowUp"].includes(event.key)) return;
        event.preventDefault();
        if (!showList) {
          setOpen(true);
          return;
        }
        const links = Array.from(event.currentTarget.querySelectorAll<HTMLAnchorElement>("ul a"));
        const index = links.indexOf(event.target as HTMLAnchorElement);
        const next = index < 0
          ? event.key === "ArrowDown" ? 0 : links.length - 1
          : index + (event.key === "ArrowDown" ? 1 : -1);
        (links[next] ?? input.current)?.focus();
      }}
    >
      <label htmlFor={inputId} className="sr-only">
        Find a hero
      </label>
      {seasonId ? <input type="hidden" name="season" value={seasonId} /> : null}
      {inhouse ? <input type="hidden" name="games" value="inhouse" /> : null}
      <div className="flex gap-2">
        <input
          ref={input}
          id={inputId}
          name="q"
          type="search"
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setOpen(true);
            onFilter?.(event.target.value);
          }}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          placeholder="Find a hero (try “jugg” or “am”)"
          autoComplete="off"
          aria-controls={showList ? listId : undefined}
          className="h-11 min-w-0 flex-1 rounded-lg border border-line bg-surface px-3 text-sm text-fg placeholder:text-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 sm:h-10"
        />
        {onFilter ? null : (
          <button type="submit" className={buttonClasses("secondary", "md")}>
            Go
          </button>
        )}
      </div>
      {showList ? (
        <div
          id={listId}
          className="league-popover absolute inset-x-0 top-full z-20 mt-1 overflow-hidden rounded-xl border border-line bg-surface-3 shadow-lg shadow-black/30"
        >
          {matches.length > 0 ? (
            <ul aria-label="Matching heroes" className="max-h-[min(45dvh,20rem)] overflow-y-auto overscroll-contain p-1">
              {matches.map((hero) => (
                <li key={hero.id}>
                  <Link
                    href={pathOf(hero)}
                    prefetch={false}
                    onClick={() => setOpen(false)}
                    className="league-menu-item flex min-h-11 items-center gap-2.5 rounded-lg px-3 text-sm text-fg hover:bg-surface-2 focus-visible:bg-accent/15 focus-visible:text-accent focus-visible:outline-offset-[-2px] sm:min-h-10"
                  >
                    <span aria-hidden="true" className="flex shrink-0">
                      <HeroIcon hero={hero} size={24} className="rounded" />
                    </span>
                    <span className="min-w-0 truncate">{hero.name}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p role="status" className="max-h-[45dvh] overflow-y-auto px-3 py-2.5 text-sm text-muted [overflow-wrap:anywhere]">
              {`No hero matches “${query.trim()}”.`}
            </p>
          )}
        </div>
      ) : null}
    </form>
  );
}
