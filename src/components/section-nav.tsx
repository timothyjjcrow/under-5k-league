"use client";

import { useEffect, useRef, useState } from "react";
import {
  SECTION_BAND_BOTTOM,
  aboveAllSections,
  chipBarEdges,
  chipBarMask,
  enteredSection,
  revealChipScrollLeft,
  type ChipBarEdges,
} from "@/lib/chip-bar";
import { REVEAL_EVENT, SECTION_READY, SECTION_SETTLED } from "@/lib/section-events";
import { cn } from "@/lib/utils";

/**
 * Which disclosure inside a jump target opens with it. "first" opens the first
 * `<details>` in the target (a card wrapping a folded body). "marked" opens
 * only a nested `<details data-section-jump>`, so every other disclosure in
 * the card (a danger fold, an edit form, a list) stays as the page rendered it.
 */
type NestedReveal = "first" | "marked";

/**
 * Whether React still holds this element in the hidden container it streams
 * content into (`<div hidden id="S:0">`) before moving it into the page.
 * Scrolling to it there does nothing, and the same element is moved later, so
 * a jump that counted as done never landed: the reader stayed at the top.
 */
export function stillStreaming(element: Element) {
  return element.closest('[hidden][id^="S:"]') !== null;
}

export function revealSection(id: string, focus: boolean, nestedReveal: NestedReveal) {
  const target = document.getElementById(id);
  if (!target || stillStreaming(target)) return false;
  // A closed view (a page tab) opens itself when asked, once it can.
  for (let closed = target.closest("[hidden]"); closed; closed = target.closest("[hidden]")) {
    closed.dispatchEvent(new Event(REVEAL_EVENT));
    if (closed instanceof HTMLElement && closed.hidden) return false;
  }
  const details =
    target instanceof HTMLDetailsElement
      ? target
      : target.querySelector("details");
  if (
    details?.hasAttribute("data-section-jump") &&
    details.dataset.sectionReady !== "true"
  )
    return false;
  // Some destinations are wrappers around details; others are details
  // themselves. Open only that destination and its containing sections.
  let parent: HTMLElement | null = target;
  while (parent) {
    if (parent instanceof HTMLDetailsElement) parent.open = true;
    parent = parent.parentElement;
  }
  const nested = target.querySelector<HTMLDetailsElement>(
    nestedReveal === "marked" ? "details[data-section-jump]" : "details",
  );
  if (nested) nested.open = true;
  if (focus) {
    const heading =
      target.querySelector<HTMLElement>("summary, h2, h3") ?? target;
    const tabIndex = heading.getAttribute("tabindex");
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
    // Removing tabindex while a non-interactive heading is focused blurs it
    // immediately in Chromium. Keep the programmatic target until focus moves.
    if (tabIndex === null) {
      heading.addEventListener(
        "blur",
        () => heading.removeAttribute("tabindex"),
        { once: true },
      );
    } else heading.setAttribute("tabindex", tabIndex);
  }
  target.scrollIntoView({ behavior: "instant", block: "start" });
  return true;
}

/**
 * Whether the reader has pressed, scrolled or typed since this started. The
 * second reveal after load must not move the page from then on: landing
 * between a press and its release, it turned the click into nothing.
 */
function watchReader() {
  const events = ["pointerdown", "wheel", "keydown"] as const;
  const watch = { acted: false, stop: () => events.forEach((name) => window.removeEventListener(name, act, true)) };
  function act() {
    watch.acted = true;
    watch.stop();
  }
  events.forEach((name) => window.addEventListener(name, act, { capture: true, passive: true }));
  return watch;
}

/** Focus the destination of an inline jump just like a section tab. Native
 * fragment links still work while the target or the scripts are loading. */
export function SectionLink({ id, className, children }: {
  id: string;
  className: string;
  children: React.ReactNode;
}) {
  return (
    <a href={`#${id}`} className={className} onClick={event => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
      if (!revealSection(id, true, "marked")) return;
      event.preventDefault();
      if (location.hash !== `#${id}`) history.pushState(null, "", `#${id}`);
    }}>
      {children}
    </a>
  );
}

/** A streamed section must hydrate before navigation changes its open state. */
export function SectionReady() {
  const marker = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const section = marker.current?.closest("details");
    if (section) section.dataset.sectionReady = "true";
    window.dispatchEvent(new Event(SECTION_READY));
    return () => {
      if (section) delete section.dataset.sectionReady;
    };
  }, []);
  return <span ref={marker} hidden />;
}

/**
 * SectionNav's hash-following without the chips: on arrival, after load and
 * fonts, and on back, forward or a same-page link, open and scroll to the
 * section the URL's hash names when it is one of `ids`. For a page whose own
 * navigation lives elsewhere (the admin tabs), so a link to a folded section
 * from another tab, the site or Discord still opens it.
 */
export function SectionHashReveal({
  ids,
  openNested = "first",
}: {
  ids: readonly string[];
  /** Which disclosure inside a target opens with it (see NestedReveal). */
  openNested?: NestedReveal;
}) {
  // A stable key, so a fresh array of the same ids doesn't rerun the effect.
  const key = ids.join(" ");
  useEffect(() => {
    const known = new Set(key.split(" "));
    const initialHash = window.location.hash.slice(1);
    let mounted = true;
    const reader = watchReader();
    // The element last opened, not just its id: a streamed section can be
    // replaced by a fresh, folded copy after the first reveal, and that copy
    // must open too. A section the admin folds again keeps its element, so
    // it stays folded.
    let revealed: Element | null = null;
    const resolveHash = () => {
      const id = window.location.hash.slice(1);
      if (!id || !known.has(id)) return;
      const target = document.getElementById(id);
      if (!target || target === revealed) return;
      if (revealSection(id, false, openNested)) revealed = target;
    };
    // Streamed sections may arrive after hydration.
    const mutations = new MutationObserver(resolveHash);
    mutations.observe(document.body, { childList: true, subtree: true });
    resolveHash();
    // A reload with a hash can restore the old scroll position after the
    // first reveal; reapply the same destination once layout settles.
    const revealAfterPaint = () => {
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (!mounted || reader.acted) return;
        const id = window.location.hash.slice(1);
        if (id !== initialHash || !known.has(id)) return;
        // A detail return can restore a focused row deep in this section
        // between paints. Let that more precise position win over the
        // section heading. Explicit jumps still go through resolveHash.
        if (document.getElementById(id)?.contains(document.activeElement)) return;
        revealSection(id, false, openNested);
      }));
    };
    if (document.readyState === "complete") revealAfterPaint();
    else window.addEventListener("load", revealAfterPaint, { once: true });
    void document.fonts.ready.then(revealAfterPaint);
    const onHashChange = () => {
      revealed = null;
      resolveHash();
    };
    // The reader opened a view by its tab. Leave the page where it is.
    const onSettled = () => {
      revealed = document.getElementById(window.location.hash.slice(1));
    };
    window.addEventListener("hashchange", onHashChange);
    window.addEventListener("popstate", onHashChange);
    window.addEventListener(SECTION_READY, resolveHash);
    window.addEventListener(SECTION_SETTLED, onSettled);
    return () => {
      window.removeEventListener(SECTION_SETTLED, onSettled);
      mounted = false;
      reader.stop();
      mutations.disconnect();
      window.removeEventListener("load", revealAfterPaint);
      window.removeEventListener("hashchange", onHashChange);
      window.removeEventListener("popstate", onHashChange);
      window.removeEventListener(SECTION_READY, resolveHash);
    };
  }, [key, openNested]);
  return null;
}

/**
 * Native anchors remain usable before hydration; enhanced jumps open details.
 *
 * `sticky` pins the bar under the 64px header from desktop width (`lg`) up.
 * Below that it scrolls away with the page: on a phone the header, the tab bar
 * and a pinned chip bar together took a quarter of the screen while reading a
 * match. The header offsets (`top-16`, the draft/inhouse clock bars and their
 * observers) are untouched; only this bar stops pinning.
 */
export function SectionNav({
  items,
  label,
  sticky = false,
  openNested = "first",
  wrap = false,
  followHash = true,
  bare = false,
  firstVisible = false,
}: {
  items: { id: string; label: string }[];
  label: string;
  sticky?: boolean;
  /** Keep short sections active until they leave the reading area, even
   * when another section streams in immediately below. */
  firstVisible?: boolean;
  /** Which disclosure inside a target opens on a jump (see NestedReveal). */
  openNested?: NestedReveal;
  /**
   * Reveal the section the URL's hash names on arrival, after load and
   * fonts, and on back and forward. A page whose sections already answer
   * the hash themselves (/schedule's folds) turns it off, so the bar never
   * scrolls the page on its own: a late re-scroll landed between the press
   * and release of a click on the page and swallowed it. Chips still open
   * and scroll to their section.
   */
  followHash?: boolean;
  /**
   * From desktop width (`lg`) the chips wrap onto more rows instead of
   * scrolling sideways: most desktop mice can't scroll sideways, so a bar
   * too long for the width (/admin's) hid half its chips behind the edge
   * fade. Phones keep the one swipeable row. A sticky bar gets taller, so
   * the page's jump targets need a larger desktop scroll offset.
   */
  wrap?: boolean;
  /**
   * No rule or backdrop of its own: the bar sits on a rule the page already
   * draws (/inhouse's compact title row, whose bottom border its tabs sit
   * on). Off by default, which renders exactly what shipped. Ignored with
   * `wrap`, which draws a box.
   */
  bare?: boolean;
}) {
  const [active, setActive] = useState("");
  const resolvedHash = useRef("");
  const listRef = useRef<HTMLUListElement>(null);
  // The server render assumes the bar overflows to the right, which is the
  // phone case the fade exists for; the first measurement corrects it.
  const [edges, setEdges] = useState<ChipBarEdges>({ start: false, end: true });

  // Fade only the sides that really have more chips.
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const measure = () => {
      const next = chipBarEdges(list);
      setEdges((prev) =>
        prev.start === next.start && prev.end === next.end ? prev : next,
      );
    };
    measure();
    list.addEventListener("scroll", measure, { passive: true });
    const resize = new ResizeObserver(measure);
    resize.observe(list);
    return () => {
      list.removeEventListener("scroll", measure);
      resize.disconnect();
    };
  }, [items]);

  // Keep the highlighted chip inside the bar as the reader moves down the
  // page. This scrolls the bar sideways only, never the page.
  useEffect(() => {
    const list = listRef.current;
    if (!list || list.scrollWidth <= list.clientWidth) return;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");
    // Back above every section: return the bar to its first chip too.
    if (!active) {
      if (list.scrollLeft > 0)
        list.scrollTo({ left: 0, behavior: reduce.matches ? "auto" : "smooth" });
      return;
    }
    const chip = [...list.querySelectorAll<HTMLAnchorElement>("a")].find(
      (link) => link.getAttribute("href") === `#${active}`,
    );
    if (!chip) return;
    const left = revealChipScrollLeft({
      bar: list.getBoundingClientRect(),
      chip: chip.getBoundingClientRect(),
      scrollLeft: list.scrollLeft,
    });
    if (left === null) return;
    list.scrollTo({ left, behavior: reduce.matches ? "auto" : "smooth" });
  }, [active]);
  useEffect(() => {
    const observed = new Set<string>();
    const initialHash = window.location.hash.slice(1);
    let mounted = true;
    const reader = watchReader();
    resolvedHash.current = "";
    const resolveHash = () => {
      if (!followHash) return;
      const id = window.location.hash.slice(1);
      if (
        id &&
        id !== resolvedHash.current &&
        items.some((item) => item.id === id) &&
        revealSection(id, false, openNested)
      ) {
        resolvedHash.current = id;
        setActive(id);
      }
    };
    const inBand = new Set<string>();
    // Tab buttons all share a row. Track their panels so direct links into
    // the results and keyboard tab changes both highlight the visible view.
    const panelOwners = new WeakMap<Element, string>();
    const sectionId = (target: Element) => panelOwners.get(target) ?? target.id;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const id = sectionId(entry.target);
          if (entry.isIntersecting) inBand.add(id);
          else inBand.delete(id);
        }
        // Side-by-side sections can enter together. Keep the reader's
        // explicit jump highlighted while its destination is in view.
        const selected = resolvedHash.current;
        if (inBand.has(selected)) {
          setActive(selected);
          return;
        }
        if (firstVisible) {
          const top = items.find(item => inBand.has(item.id));
          if (top) {
            setActive(top.id);
            return;
          }
        }
        const entered = enteredSection(
          entries.map((entry) => ({
            id: sectionId(entry.target),
            entered: entry.isIntersecting,
          })),
          inBand,
        );
        if (entered) {
          setActive(entered);
          return;
        }
        const remaining = inBand.values().next().value;
        if (remaining) {
          setActive((current) => inBand.has(current) ? current : remaining);
          return;
        }
        const sectionTops = items.flatMap(({ id }) => {
          const target = document.getElementById(id);
          return target ? [target.getBoundingClientRect().top] : [];
        });
        if (
          aboveAllSections({
            anyInBand: inBand.size > 0,
            sectionTops,
            viewportHeight: window.innerHeight,
          })
        )
          setActive("");
      },
      {
        rootMargin: `-129px 0px -${Math.round((1 - SECTION_BAND_BOTTOM) * 100)}% 0px`,
      },
    );
    const observeSections = () => {
      items.forEach(({ id }) => {
        const target = document.getElementById(id);
        if (target && !observed.has(id)) {
          const controls = target.matches('[role="tab"]') && target.getAttribute("aria-controls");
          const panel = controls ? document.getElementById(controls) : null;
          if (controls && !panel) return; // Still streaming.
          if (panel) panelOwners.set(panel, id);
          observer.observe(panel ?? target);
          observed.add(id);
        }
      });
      resolveHash();
    };
    // Async server sections may arrive after the navigation hydrates.
    const mutations = new MutationObserver(observeSections);
    mutations.observe(document.body, { childList: true, subtree: true });
    observeSections();
    // A reload with a hash can restore the old scroll position after the
    // first reveal, leaving the heading behind the sticky header. Reapply
    // the same destination once layout and fonts have settled.
    const revealAfterPaint = () => {
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (!mounted || reader.acted) return;
        const id = window.location.hash.slice(1);
        if (id === initialHash && items.some((item) => item.id === id))
          revealSection(id, false, openNested);
      }));
    };
    if (followHash) {
      if (document.readyState === "complete") revealAfterPaint();
      else window.addEventListener("load", revealAfterPaint, { once: true });
      void document.fonts.ready.then(revealAfterPaint);
    }
    const onHashChange = () => {
      resolvedHash.current = "";
      resolveHash();
    };
    window.addEventListener("hashchange", onHashChange);
    window.addEventListener("popstate", onHashChange);
    window.addEventListener(SECTION_READY, observeSections);
    return () => {
      mounted = false;
      reader.stop();
      observer.disconnect();
      mutations.disconnect();
      window.removeEventListener("load", revealAfterPaint);
      window.removeEventListener("hashchange", onHashChange);
      window.removeEventListener("popstate", onHashChange);
      window.removeEventListener(SECTION_READY, observeSections);
    };
  }, [items, openNested, followHash, firstVisible]);

  return (
    <nav
      aria-label={label}
      className={cn(
        // An underlined tab row on the page's own rule, not a boxed card:
        // four chips in a bordered box read as an empty card between the
        // page's hero and its first section. A bar too long for the width
        // scrolls sideways (or wraps into chips from lg, with `wrap`).
        wrap
          ? "max-w-full rounded-xl border border-line bg-bg/95 px-2 py-2 sm:w-fit"
          : bare
            ? "max-w-full"
            : "max-w-full border-b border-line-soft bg-bg/95",
        sticky && "lg:sticky lg:top-16 lg:z-20 lg:backdrop-blur",
      )}
    >
      <ul
        ref={listRef}
        className={cn(
          "flex overflow-x-auto",
          wrap
            ? "gap-1 pb-1 lg:flex-wrap lg:overflow-visible lg:pb-0"
            : "-mb-px gap-0.5 sm:gap-1",
        )}
        style={{
          maskImage: chipBarMask(edges),
          WebkitMaskImage: chipBarMask(edges),
        }}
      >
        {items.map((item) => (
          <li key={item.id}>
            <a
              href={`#${item.id}`}
              aria-current={active === item.id ? "location" : undefined}
              className={cn(
                wrap
                  ? cn(
                      "inline-flex min-h-11 items-center whitespace-nowrap rounded-lg border px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 lg:min-h-9",
                      active === item.id
                        ? "border-accent/60 bg-accent/10 text-fg"
                        : "border-transparent text-muted hover:bg-surface-2 hover:text-fg",
                    )
                  : cn(
                      "inline-flex min-h-11 items-center whitespace-nowrap border-b-2 px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60 lg:min-h-10",
                      active === item.id
                        ? "border-accent text-fg"
                        : "border-transparent text-muted hover:border-line hover:text-fg",
                    ),
              )}
              onClick={(event) => {
                if (!document.getElementById(item.id)) return;
                event.preventDefault();
                history.pushState(null, "", `#${item.id}`);
                if (revealSection(item.id, true, openNested))
                  resolvedHash.current = item.id;
                setActive(item.id);
              }}
            >
              {item.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  );
}
