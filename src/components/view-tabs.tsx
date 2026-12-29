"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { REVEAL_EVENT, SECTION_READY, SECTION_SETTLED } from "@/lib/section-events";
import { cn } from "@/lib/utils";

/**
 * Tabs for one card's views of the same thing (Schedule's standings: the
 * table, the head-to-head grid, the playoff race). The server renders every
 * panel; the inactive ones are `hidden`, so the first view shows before
 * hydration. `<ViewTabList>` sits in the card's header and each
 * `<ViewTabPanel>` in its body, joined by context.
 *
 * A tab with an `anchor` takes that id, so a link to `#head-to-head` (and
 * the schedule's jump bar, which focuses its target) lands on the tab and
 * selects it: tabs activate on focus, as the ARIA tabs pattern's automatic
 * activation does.
 *
 * `page` tabs are a page's own views (Schedule's Matches, Table and
 * Bracket). They put the open view's `hash` in the address, so a reload, a
 * shared link and Back return to it, and any link to a section inside a
 * closed view opens that view first (see REVEAL_EVENT).
 */
export type ViewTab = {
  key: string;
  label: string;
  anchor?: string;
  /** Shown after the label (a game tab's winner). */
  mark?: ReactNode;
  /** The section this view's address names, for `page` tabs. */
  hash?: string;
  /** Sections of this view that mount later, so no panel holds them yet. */
  owns?: readonly string[];
};

const Ctx = createContext<{
  tabs: ViewTab[];
  selected: string;
  /** Show a view. */
  select: (key: string) => void;
  /** Show a view because the reader picked its tab. */
  pick: (key: string) => void;
  panels: Map<string, HTMLElement>;
  idBase: string;
} | null>(null);

function useTabs() {
  const ctx = useContext(Ctx);
  if (!ctx) throw new Error("ViewTabList and ViewTabPanel need a <ViewTabs>.");
  return ctx;
}

/** The open view, and a way to open another. */
export function useViewTab() {
  const { selected, pick } = useTabs();
  return [selected, pick] as const;
}

// The hash must pick its view before the first paint after hydration. The
// server has no layout to run the effect in.
const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

export function ViewTabs({
  tabs,
  children,
  initial,
  page = false,
}: {
  tabs: ViewTab[];
  children: ReactNode;
  /** The view that opens first when the address names none. */
  initial?: string;
  page?: boolean;
}) {
  const [selected, setSelected] = useState(
    tabs.find((tab) => tab.key === initial)?.key ?? tabs[0]?.key ?? "",
  );
  const idBase = useId();
  const [panels] = useState(() => new Map<string, HTMLElement>());
  // Showing a view changes the page at once, not on React's next render:
  // whoever asked is about to scroll to something inside it.
  const select = useCallback((key: string) => {
    if (panels.has(key)) for (const [name, node] of panels) node.toggleAttribute("hidden", name !== key);
    setSelected(key);
  }, [panels]);
  const pick = useCallback((key: string) => {
    select(key);
    const tab = tabs.find((t) => t.key === key);
    if (!page || !tab?.hash) return;
    if (window.location.hash !== "#" + tab.hash) {
      window.history.replaceState(null, "", window.location.pathname + window.location.search + "#" + tab.hash);
      window.dispatchEvent(new Event(SECTION_SETTLED));
    }
    // From deep in one view, start the next at its top.
    const panel = panels.get(key);
    if (panel && panel.getBoundingClientRect().top < 64) panel.scrollIntoView({ block: "start", behavior: "instant" });
  }, [page, panels, select, tabs]);

  // Keep the current tabs for listeners that should attach once.
  const reveal = useCallback((hash: string) => {
    if (!hash) return;
    const tab = tabs.find((t) => t.anchor === hash || t.owns?.includes(hash) || (page && t.hash === hash));
    if (tab) return select(tab.key);
    if (!page) return;
    const target = document.getElementById(hash);
    for (const [key, node] of panels) if (target && node.contains(target)) return select(key);
  }, [page, panels, select, tabs]);

  useIsomorphicLayoutEffect(() => {
    // The URL's hash names a tab when someone shares or follows a link to it.
    const fromHash = () => reveal(window.location.hash.slice(1));
    fromHash();
    window.addEventListener("hashchange", fromHash);
    window.addEventListener("popstate", fromHash);
    return () => {
      window.removeEventListener("hashchange", fromHash);
      window.removeEventListener("popstate", fromHash);
    };
  }, [reveal]);

  useEffect(() => {
    // A link to this same page changes the address without a hashchange, and
    // the router can only scroll to a section that is already showing.
    const onClick = (event: MouseEvent) => {
      if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest("a") : null;
      if (!link || link.target || link.origin !== location.origin || link.pathname !== location.pathname) return;
      reveal(link.hash.slice(1));
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [reveal]);

  const value = useMemo(
    () => ({ tabs, selected, select, pick, panels, idBase }),
    [tabs, selected, select, pick, panels, idBase],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

const tabId = (idBase: string, tab: ViewTab) =>
  tab.anchor ?? `${idBase}-tab-${tab.key}`;
const panelId = (idBase: string, key: string) => `${idBase}-panel-${key}`;

export function ViewTabList({
  label,
  className,
  wide = false,
}: {
  /** The tablist's accessible name ("Standings views"). */
  label: string;
  className?: string;
  /** Full-width tabs for a page's own views. */
  wide?: boolean;
}) {
  const { tabs, selected, pick, idBase } = useTabs();
  const buttons = useRef(new Map<string, HTMLButtonElement>());
  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      const at = tabs.findIndex((t) => t.key === selected);
      const next =
        event.key === "ArrowRight"
          ? (at + 1) % tabs.length
          : event.key === "ArrowLeft"
            ? (at - 1 + tabs.length) % tabs.length
            : event.key === "Home"
              ? 0
              : event.key === "End"
                ? tabs.length - 1
                : null;
      if (next === null) return;
      event.preventDefault();
      // Focusing the tab selects it (onFocus below).
      buttons.current.get(tabs[next].key)?.focus();
    },
    [tabs, selected],
  );
  return (
    <div
      role="tablist"
      aria-label={label}
      onKeyDown={onKeyDown}
      className={cn(
        wide
          ? "flex w-full gap-1 border-b border-line bg-bg"
          : "inline-flex max-w-full shrink-0 gap-0.5 self-center rounded-lg border border-line bg-surface-2/40 p-0.5",
        className,
      )}
    >
      {tabs.map((tab) => {
        const active = tab.key === selected;
        return (
          <button
            key={tab.key}
            ref={(node) => {
              if (node) buttons.current.set(tab.key, node);
              else buttons.current.delete(tab.key);
            }}
            type="button"
            role="tab"
            id={tabId(idBase, tab)}
            aria-selected={active}
            aria-controls={panelId(idBase, tab.key)}
            tabIndex={active ? 0 : -1}
            onClick={() => pick(tab.key)}
            onFocus={() => {
              if (!active) pick(tab.key);
            }}
            className={wide ? cn(
              "-mb-px min-h-12 min-w-0 flex-1 border-b-2 px-3 text-base font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60 sm:flex-none sm:px-6",
              active
                ? "border-accent text-fg"
                : "border-transparent text-muted hover:border-line hover:text-fg",
            ) : cn(
              // Fit all three standings views inside the card on a 320px
              // phone. Allow taller labels when the reader enlarges text.
              "min-h-10 min-w-0 grow scroll-mt-24 rounded-md px-1 text-sm font-medium text-balance transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 min-[360px]:px-2 min-[400px]:px-3 sm:min-h-8",
              active
                ? "bg-accent/15 text-accent"
                : "text-muted hover:bg-surface-2 hover:text-fg",
            )}
          >
            {tab.mark ? (
              <span className="inline-flex max-w-full items-center justify-center gap-2">{tab.label}{tab.mark}</span>
            ) : tab.label}
          </button>
        );
      })}
    </div>
  );
}

export function ViewTabPanel({
  tab,
  children,
  className,
}: {
  tab: string;
  children: ReactNode;
  className?: string;
}) {
  const { tabs, selected, select, panels, idBase } = useTabs();
  const owner = tabs.find((t) => t.key === tab);
  const [node, setNode] = useState<HTMLElement | null>(null);
  useIsomorphicLayoutEffect(() => {
    if (!node) return;
    panels.set(tab, node);
    const show = () => select(tab);
    node.addEventListener(REVEAL_EVENT, show);
    // A jump that arrived before this view could open can land now.
    window.dispatchEvent(new Event(SECTION_READY));
    return () => {
      panels.delete(tab);
      node.removeEventListener(REVEAL_EVENT, show);
    };
  }, [node, panels, select, tab]);
  return (
    <div
      ref={setNode}
      role="tabpanel"
      id={panelId(idBase, tab)}
      aria-labelledby={owner ? tabId(idBase, owner) : undefined}
      hidden={tab !== selected}
      className={className}
    >
      {children}
    </div>
  );
}
