"use client";

import { FoldChevron } from "@/components/ui";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { cn } from "@/lib/utils";

/** The panel's `w-52`, in pixels. */
const PANEL_WIDTH = 208;

/**
 * "More": a short list of links behind one button, for a row that has no room
 * for all of them on a phone. A native disclosure, so it works before the page
 * hydrates; then a tap outside, Escape or choosing a link closes it. Give the
 * row it sits in a z-index: the panel opens over what follows.
 */
export function MoreMenu({ label, children }: {
  /** What the links are for: the button's spoken name. */
  label: string;
  children: ReactNode;
}) {
  const root = useRef<HTMLDetailsElement>(null);
  const [fromLeft, setFromLeft] = useState(false);
  useEffect(() => {
    const menu = root.current;
    if (!menu) return;
    const outside = (event: Event) => {
      if (!menu.contains(event.target as Node)) menu.open = false;
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !menu.open) return;
      menu.open = false;
      menu.querySelector("summary")?.focus();
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("focusin", outside);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", outside);
      document.removeEventListener("focusin", outside);
      document.removeEventListener("keydown", onKey);
    };
  }, []);
  return (
    <details
      ref={root}
      className="relative"
      onToggle={() => {
        // The panel hangs from the button's right edge. Where the row wrapped
        // and left the button at the screen's left, that ran off the page.
        const menu = root.current;
        if (menu?.open) setFromLeft(menu.getBoundingClientRect().right < PANEL_WIDTH);
      }}
    >
      <summary
        aria-label={label}
        className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1 rounded px-1 text-[0.8125rem] text-info focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 [&::-webkit-details-marker]:hidden"
      >
        More <FoldChevron />
      </summary>
      <div
        onClick={(event) => {
          if (root.current && (event.target as HTMLElement).closest("a")) root.current.open = false;
        }}
        className={cn(
          "league-popover absolute top-full z-20 flex w-52 flex-col rounded-xl border border-line bg-surface p-2 [text-shadow:none] [&_a]:w-full [&_a]:px-2 [&_button]:px-2",
          fromLeft ? "left-0" : "right-0",
        )}
      >
        {children}
      </div>
    </details>
  );
}
