"use client";

import { useEffect, useRef, useState } from "react";
import { cn, normalizeRosterName } from "@/lib/utils";

type Section = { target: HTMLElement; label: string; here: boolean };

// Read the current, visible page on demand. Streamed content, closed disclosures
// and a filtered-out result mustn't leave dead destinations in the menu.
function visibleSections() {
  const sections: Section[] = [];
  let current = -1;
  let nearest = -Infinity;
  const targets = document.querySelectorAll<HTMLElement>(
    "main h2, main [data-page-jump]",
  );
  for (const target of targets) {
    if (target.getBoundingClientRect().height <= 1 || target.closest("dialog, [hidden], [inert], [aria-hidden=true], .sr-only")) continue;
    const name = target.dataset.pageJump || target.innerText.trim().split("\n")[0];
    if (!name) continue;
    // In two concurrent games, "Available players" and "Drafted teams"
    // each appear twice. Keep their lobby labels in the menu as well.
    const group = target.dataset.pageJump && target.closest<HTMLElement>("[data-jump-group]")?.dataset.jumpGroup;
    const label = group ? `${group} · ${name}` : name;
    const top = target.getBoundingClientRect().top;
    if (top <= Math.min(200, window.innerHeight / 3) && top > nearest) {
      current = sections.length;
      nearest = top;
    }
    sections.push({ target, label, here: false });
  }
  if (current >= 0) sections[current].here = true;
  return sections;
}

function jumpTo(target: HTMLElement) {
  if (!target.isConnected) return;
  const focus = target.matches("h2") ? target : target.querySelector<HTMLElement>("h1, h2, input[type=search]") ?? target;
  if (focus.tabIndex < 0 && !focus.hasAttribute("tabindex")) {
    focus.tabIndex = -1;
    focus.addEventListener("blur", () => focus.removeAttribute("tabindex"), { once: true });
  }
  focus.focus({ preventScroll: true });
  // The compact inhouse timer can appear during the jump itself.
  const inhouse = target.closest("#live-room, #inhouse-ladder, #inhouse-1v1, #recent-inhouse, #opendota-setup");
  const draft = document.getElementById("draft-auction");
  const offset = (inhouse && document.querySelector("[data-inhouse-countdown]")) ||
    (draft && !draft.contains(target))
    ? 180
    : inhouse || target.closest(".schedule-with-tabs, [data-player-pool], [data-dashboard]") ? 134 : 96;
  window.scrollTo({ top: target.id === "main" ? 0 : window.scrollY + target.getBoundingClientRect().top - offset, behavior: "instant" });
}

/** A way out of long pages without another fixed layer over the content. */
export function PageJumps() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [available, setAvailable] = useState(false);
  const [sections, setSections] = useState<Section[]>([]);
  const [query, setQuery] = useState("");
  const search = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const term = normalizeRosterName(query);
  const matches = term
    ? sections.filter(item => normalizeRosterName(item.label).includes(term))
    : sections;
  useEffect(() => {
    let shown = false;
    const measure = () => {
      const next = window.scrollY > Math.min(window.innerHeight * 0.65, 520);
      if (next !== shown) {
        setAvailable(next);
        shown = next;
      }
    };
    measure();
    window.addEventListener("scroll", measure, { passive: true });
    window.addEventListener("resize", measure);
    return () => {
      window.removeEventListener("scroll", measure);
      window.removeEventListener("resize", measure);
    };
  }, []);

  function go(target: HTMLElement | null) {
    dialog.current?.close();
    if (target) jumpTo(target);
  }

  if (!available) return null;
  return (
    <>
      <button
        type="button"
        aria-label="Jump to section or back to top"
        title="Jump to section or back to top"
        aria-haspopup="dialog"
        className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center gap-1.5 rounded-lg text-info transition-colors hover:bg-surface-2 hover:text-fg lg:hidden lg:min-h-10 lg:@min-[5.5rem]/search:inline-flex lg:@min-[14rem]/search:px-3"
        onClick={() => {
          setQuery("");
          setSections(visibleSections());
          dialog.current?.showModal();
          if (list.current) list.current.scrollTop = 0;
          // Avoid bringing up a keyboard over half the menu on touchscreens.
          if (window.matchMedia("(pointer: fine)").matches)
            requestAnimationFrame(() => {
              if (dialog.current?.open) search.current?.focus();
            });
        }}
      >
        <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M3 10 7 6l4 4M7 6v13M15 6h6m-6 6h6m-6 6h6" />
        </svg>
        <span className="hidden text-sm font-medium lg:@min-[14rem]/search:inline">Jump to</span>
      </button>
      <dialog
        ref={dialog}
        aria-label="On this page"
        onClose={() => setSections([])}
        onClick={event => { if (event.target === event.currentTarget) dialog.current?.close(); }}
        className="fixed inset-x-0 top-[10dvh] bottom-auto mx-auto w-[calc(100%-2rem)] max-w-sm overflow-hidden rounded-2xl border border-line bg-surface p-0 text-fg shadow-2xl backdrop:bg-black/65 backdrop:backdrop-blur-sm"
      >
        <div className="flex max-h-[80dvh] flex-col">
          <div className="flex items-center justify-between border-b border-line px-4 py-2">
            <p className="font-display text-xl font-medium">On this page</p>
            <button type="button" className="min-h-11 px-2 text-sm text-muted hover:text-fg" onClick={() => dialog.current?.close()}>Close</button>
          </div>
          {sections.length >= 6 && (
            <div className="px-3 pt-3">
              <input
                ref={search}
                type="search"
                aria-label="Find a section"
                placeholder="Find a section…"
                enterKeyHint="go"
                value={query}
                onChange={event => {
                  setQuery(event.target.value);
                  if (list.current) list.current.scrollTop = 0;
                }}
                onKeyDown={event => {
                  if (event.nativeEvent.isComposing) return;
                  if (event.key === "Enter" && term && matches.length) {
                    event.preventDefault();
                    go(matches[0].target);
                  } else if (event.key === "ArrowDown") {
                    event.preventDefault();
                    list.current?.querySelector("button")?.focus();
                  } else if (event.key === "Escape" && query) {
                    event.preventDefault();
                    setQuery("");
                  }
                }}
                className="h-11 w-full rounded-lg border border-line bg-bg px-3 text-base placeholder:text-muted sm:text-sm"
              />
              <span role="status" className={term && !matches.length ? "block py-4 text-center text-sm text-muted" : "sr-only"}>
                {matches.length ? `${matches.length} sections` : "No matching sections. Try a shorter name."}
              </span>
            </div>
          )}
          <div ref={list} className="overflow-y-auto overscroll-contain p-2">
            {!term && <button type="button" className="flex min-h-12 w-full items-center gap-3 rounded-lg px-3 text-sm font-semibold text-info hover:bg-surface-2" onClick={() => go(document.getElementById("main"))}>
              <span aria-hidden className="text-lg">↑</span> Back to top
            </button>}
            {matches.map(({ target, label, here }, i) => (
              <button
                key={i}
                type="button"
                aria-current={here ? "location" : undefined}
                onClick={() => go(target)}
                className={cn("flex min-h-12 w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-sm hover:bg-surface-2", here && "bg-accent/10 font-semibold text-accent")}
              >
                <span aria-hidden className={cn("size-2 shrink-0 rounded-full", here ? "bg-accent" : "border border-muted")} />
                <span className="line-clamp-2 flex-1 [overflow-wrap:anywhere]">{label}</span>
                {here && <span className="text-xs font-normal">Here</span>}
              </button>
            ))}
          </div>
        </div>
      </dialog>
    </>
  );
}
