"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useInteractive } from "@/components/use-interactive";
import { cn } from "@/lib/utils";

/** Home owns the feed query and its lifetime. The header just provides space
 * next to the matching account, so other routes never load the inbox. */
export function FollowingMenu({ userId, unread, children }: {
  userId: string;
  unread: number;
  children: ReactNode;
}) {
  const ready = useInteractive();
  const slot = ready ? document.getElementById(`home-following-${userId}`) : null;
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();

  useEffect(() => {
    if (!open || !slot) return;
    function dismissOutside(event: Event) {
      if (!slot?.contains(event.target as Node)) setOpen(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      setOpen(false);
      trigger.current?.focus({ preventScroll: true });
    }
    document.addEventListener("pointerdown", dismissOutside);
    document.addEventListener("focusin", dismissOutside);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismissOutside);
      document.removeEventListener("focusin", dismissOutside);
      document.removeEventListener("keydown", escape);
    };
  }, [open, slot]);

  if (!slot) return null;
  const label = unread ? `Following · ${unread} unread` : "Following";
  return createPortal(
    <>
      <button
        ref={trigger}
        type="button"
        aria-label={label}
        title={label}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(value => !value)}
        className={cn(
          "relative grid size-11 place-items-center rounded-full text-muted transition-colors hover:bg-surface-2 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
          open && "bg-surface-2 text-fg",
        )}
      >
        <svg aria-hidden width="20" height="20" viewBox="0 0 24 24" fill="none"
          stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
          <path d="M18 9a6 6 0 0 0-12 0c0 5-2.5 6-2.5 8h17C20.5 15 18 14 18 9ZM10 20a2.4 2.4 0 0 0 4 0" />
        </svg>
        {unread > 0 && (
          <span aria-hidden className="absolute right-2.5 top-2.5 size-2 rounded-full bg-accent ring-2 ring-bg" />
        )}
      </button>
      {open && (
        <nav
          id={id}
          aria-label="Following"
          className="league-popover absolute right-0 top-full z-40 mt-3 max-h-[calc(100dvh-var(--mobile-dock-height)-6rem)] w-[22rem] max-w-[calc(100vw-2rem)] overflow-y-auto rounded-xl border border-line p-2 text-sm [overflow-wrap:anywhere] max-[360px]:max-w-[calc(100vw-1rem)]"
        >
          {children}
        </nav>
      )}
    </>,
    slot,
  );
}
