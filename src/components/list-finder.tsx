"use client";

import { createContext, Fragment, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";
import { Card, CardBody, CardHeader, textLink } from "@/components/ui";

type Entry = { id: string; label: string; keywords?: string; content: ReactNode };

function words(text: string) {
  return text.toLowerCase().normalize("NFD").replace(/\p{M}|['’]/gu, "").replace(/[-/]/g, " ");
}

const Terms = createContext<string[]>([]);

/** A result can contain several paragraphs. Highlight matches in the original
 * copy, even when a search omitted an accent or an apostrophe. No user regex. */
export function finderRanges(text: string, tokens: string[]) {
  let folded = "";
  const offsets: number[] = [];
  let offset = 0;
  for (const character of text) {
    const part = words(character);
    folded += part;
    for (let i = 0; i < part.length; i++) offsets.push(offset);
    offset += character.length;
  }
  offsets.push(offset);
  const hits: [number, number][] = [];
  for (const token of new Set(tokens)) {
    if (!token) continue;
    for (let i = folded.indexOf(token); i >= 0; i = folded.indexOf(token, i + token.length)) {
      hits.push([offsets[i], offsets[i + token.length]]);
    }
  }
  const spans: [number, number][] = [];
  for (const hit of hits.sort((a, b) => a[0] - b[0])) {
    const last = spans.at(-1);
    if (last && last[1] >= hit[0]) last[1] = Math.max(last[1], hit[1]);
    else spans.push(hit);
  }
  return spans;
}

export function FinderText({ text }: { text: string }) {
  const tokens = useContext(Terms);
  if (!tokens.length) return text;
  const ranges = finderRanges(text, tokens);
  if (!ranges.length) return text;
  return (
    <>
      {ranges.map(([start, end], i) => (
        <Fragment key={start}>
          {text.slice(i ? ranges[i - 1][1] : 0, start)}
          <mark className="rounded-sm bg-accent/25 text-amber-100">{text.slice(start, end)}</mark>
        </Fragment>
      ))}
      {text.slice(ranges[ranges.length - 1][1])}
    </>
  );
}

/**
 * One titled section of a finder. From lg it is an ordinary open card. A phone
 * starts with it folded to its title, so sixteen sections read as a list; a
 * tap, a jump to its anchor or any search opens it. The text is always in the
 * page: only CSS hides it.
 */
export function FinderSection({ id, title, className, children }: {
  id: string;
  title: string;
  className?: string;
  children: ReactNode;
}) {
  const searching = useContext(Terms).length > 0;
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const target = "#" + id;
    const onHash = () => {
      if (window.location.hash === target) setOpen(true);
    };
    // The same link twice doesn't change the hash.
    const onClick = (event: MouseEvent) => {
      const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (link?.getAttribute("href") === target) setOpen(true);
    };
    onHash();
    window.addEventListener("hashchange", onHash);
    document.addEventListener("click", onClick);
    return () => {
      window.removeEventListener("hashchange", onHash);
      document.removeEventListener("click", onClick);
    };
  }, [id]);
  const shown = open || searching;
  return (
    <Card id={id} className={className}>
      <CardHeader
        className="items-center gap-x-2 py-1.5 max-lg:border-b-0 [&>div]:basis-32"
        headingLevel={2}
        title={
          <>
            <span className="max-lg:hidden">{title}</span>
            <button
              type="button"
              aria-expanded={shown}
              aria-controls={id + "-body"}
              onClick={() => setOpen(!shown)}
              className="flex min-h-11 w-full items-center justify-between gap-3 rounded text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 lg:hidden"
            >
              {title}
              <span aria-hidden className={cn("text-muted transition-transform motion-reduce:transition-none", shown && "rotate-180")}>▾</span>
            </button>
          </>
        }
      />
      <CardBody id={id + "-body"} className={cn(!shown && "max-lg:hidden", "max-lg:border-t max-lg:border-line-soft")}>
        {children}
      </CardBody>
    </Card>
  );
}

/** Filter server-rendered items locally. Never send the query to an external
 * service or recreate a ranking from the subset on screen. */
export function ListFinder({
  entries, label, placeholder, indexLabel, className, ordered = false,
}: {
  entries: Entry[];
  label: string;
  placeholder: string;
  indexLabel?: string;
  className: string;
  ordered?: boolean;
}) {
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const tokens = words(query).split(/\s+/).filter(Boolean);
  const results = !tokens.length ? entries : entries.filter((entry) => {
    const content = words(entry.label + " " + (entry.keywords ?? ""));
    return tokens.every((token) => content.includes(token));
  });
  const top = useRef<HTMLDivElement>(null);
  function update(value: string) {
    setQuery(value);
    if (indexLabel && top.current && top.current.getBoundingClientRect().top < 64) {
      top.current.scrollIntoView({ block: "start", behavior: "instant" });
    }
  }
  function jump(id: string) {
    const target = document.getElementById(id);
    if (!target) return;
    window.location.hash = id;
    target.scrollIntoView({ block: "start", behavior: "instant" });
    target.tabIndex = -1;
    target.focus({ preventScroll: true });
  }
  function clear() {
    update("");
    input.current?.focus();
  }
  useEffect(() => {
    if (!indexLabel || !query) return;
    // A browser Back to a bookmark may point at a section filtered out.
    const onHash = () => {
      const id = window.location.hash.slice(1);
      if (!entries.some((entry) => entry.id === id) || document.getElementById(id)) return;
      setQuery("");
      requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView());
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, [entries, indexLabel, query]);
  const List = ordered ? "ol" : "div";
  const search = (
    <div className={cn(!indexLabel && "border-b border-line-soft p-3")}>
      <div className="flex items-center gap-2">
        <div className="relative flex min-w-0 flex-1 items-center">
          <svg aria-hidden viewBox="0 0 24 24" className="pointer-events-none absolute left-3 size-5 text-muted" fill="none" stroke="currentColor" strokeWidth={2}>
            <circle cx="10" cy="10" r="7" /><path d="m15 15 6 6" />
          </svg>
          <input
            ref={input}
            type="search"
            aria-label={label}
            placeholder={placeholder}
            className="min-h-11 w-full rounded-lg border border-line bg-surface-2 py-2 pr-16 pl-10 text-base text-fg placeholder:text-muted focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/30 sm:text-sm [&::-webkit-search-cancel-button]:hidden"
            value={query}
            onChange={(event) => update(event.currentTarget.value)}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing) return;
              if (event.key === "Escape") clear();
              if (indexLabel && event.key === "Enter" && results.length) {
                event.preventDefault();
                jump(results[0].id);
              }
            }}
          />
          {query ? <button type="button" className="absolute right-0 min-h-11 px-3 text-sm font-medium text-info" onClick={clear}>Clear</button> : null}
        </div>
        {indexLabel && results.length > 1 && (
          <label className="league-select-trigger relative flex min-h-11 shrink-0 items-center gap-1 rounded-lg border border-line bg-surface px-2 text-sm text-info focus-within:ring-2 focus-within:ring-accent lg:hidden">
            Topics
            <select aria-label="Jump to topic" value="" onChange={event => jump(event.target.value)}
              className="absolute inset-0 size-full cursor-pointer text-base opacity-0">
              <option value="" disabled>Jump to topic</option>
              {results.map(entry => <option key={entry.id} value={entry.id}>{entry.label}</option>)}
            </select>
          </label>
        )}
      </div>
      <p role="status" className={tokens.length ? "mt-2 text-sm text-muted" : "sr-only"}>
        {tokens.length ? results.length
          ? `Showing ${results.length} of ${entries.length}`
          : "No matches. Try another name or keyword." : ""}
      </p>
    </div>
  );
  const list = results.length ? (
    <List className={className}>
      {results.map(({ id, content }) => <Fragment key={id}>{content}</Fragment>)}
    </List>
  ) : null;
  if (!indexLabel) return <>{search}{list}</>;
  return (
    <div ref={top} className="grid min-w-0 scroll-mt-16 items-start gap-3 lg:grid-cols-[17rem_minmax(0,1fr)] lg:gap-6">
      <div className="sticky top-16 z-10 min-w-0 bg-bg py-2 lg:top-20 lg:flex lg:max-h-[calc(100dvh-6rem)] lg:flex-col lg:gap-2 lg:rounded-xl lg:border lg:border-line lg:bg-surface lg:p-3">
        {search}
        {results.length > 1 && (
          // A phone has the Topics menu beside the search instead.
          <nav aria-label={indexLabel} className="hidden overflow-auto overscroll-contain lg:block">
            <ul className="flex flex-col divide-y divide-line-soft">
              {results.map(({ id, label }) => (
                <li key={id}>
                  <a href={`#${id}`} className={textLink("my-0 flex min-h-11 items-center rounded-md px-2 py-1 text-sm leading-snug hover:bg-surface-2 lg:min-h-10")}>{label}</a>
                </li>
              ))}
            </ul>
          </nav>
        )}
      </div>
      <Terms.Provider value={tokens}>{list}</Terms.Provider>
    </div>
  );
}
