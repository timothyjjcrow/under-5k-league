"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition, type ReactNode } from "react";
import { textLink } from "@/components/ui";

/** Let phones reveal long names and teams below the fold without giving
 * short lists an extra control. The links stay scrollable without JS. */
export function ScenarioTeams({ label, count, children }: {
  label: string; count: number; children: ReactNode;
}) {
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflow, setOverflow] = useState(false);
  useEffect(() => {
    const el = list.current;
    if (!el || expanded) return;
    const observer = new ResizeObserver(() => {
      const clipped = el.scrollHeight > el.clientHeight;
      setOverflow(clipped);
      const selected = el.querySelector<HTMLElement>('[aria-current="true"]');
      if (clipped && selected) {
        el.scrollTop = selected.offsetTop - (el.clientHeight - selected.offsetHeight) / 2;
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [expanded, count]);
  return (
    <nav aria-label={label} className="border-t border-line-soft pt-2">
      <p aria-hidden="true" className="pb-1.5 text-xs text-muted">{label}</p>
      <div ref={list} id={id} className={"relative grid grid-cols-2 gap-2 p-0.5 sm:flex sm:flex-wrap" +
        (expanded ? "" : " max-h-48 overflow-y-auto sm:max-h-44")}>
        {children}
      </div>
      {(expanded || overflow) && (
        <button type="button" className={textLink("min-h-11 text-sm")} aria-controls={id}
          aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? "Collapse team list" : "Show all " + count + " teams"}
        </button>
      )}
    </nav>
  );
}

/** Each link contains a complete snapshot. A second pick must see the
 * updated snapshot before it can be applied, including new bracket feeders.
 * Leave real anchor behavior intact for new tabs, copy link and no JS. */
export function ScenarioNavigation({ children }: { children: ReactNode }) {
  const [pending, transition] = useTransition();
  const router = useRouter();
  const restore = useRef<Element | null>(null);
  useEffect(() => {
    if (pending || !restore.current) return;
    const trigger = restore.current;
    restore.current = null;
    // A scored series leaves the rooting cards. Keep keyboard users in that
    // section unless they already moved focus elsewhere during navigation.
    if (document.activeElement === document.body || document.activeElement === trigger) {
      document.getElementById("rooting-heading")?.focus();
    }
  }, [pending]);
  return (
    <div className="relative">
      <div data-sim-navigation aria-busy={pending} className={pending ? "space-y-5 cursor-progress [&_a]:pointer-events-none [&_button]:pointer-events-none" : "space-y-5"}
        onClickCapture={(event) => {
          if (event.defaultPrevented || event.button || event.metaKey || event.shiftKey || event.altKey || event.ctrlKey) return;
          const node = event.target instanceof Element ? event.target.closest("a,button") : null;
          if (pending && node) {
            event.preventDefault();
            event.stopPropagation();
            return;
          }
          const href = node?.getAttribute("href");
          if (!href?.startsWith("/simulator?") || node?.getAttribute("target")) return;
          event.preventDefault();
          if (event.detail === 0 && node?.closest("[data-rooting-match]")) restore.current = node;
          transition(() => router.push(href, { scroll: false }));
        }}>
        {children}
      </div>
      <div role="status" className="pointer-events-none fixed inset-x-0 bottom-20 z-40 mx-auto flex justify-center">
        {pending && <span className="rounded-full border border-line bg-surface-2 px-4 py-2 text-sm font-semibold shadow-lg">Updating picks…</span>}
      </div>
    </div>
  );
}
