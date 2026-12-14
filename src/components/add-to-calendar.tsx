"use client";

// One "Add to calendar" control: a subscription for Apple Calendar or Outlook
// (webcal://), the same subscription through Google Calendar's add-by-URL
// page (Google won't open webcal links), or a one-off .ics download. It
// offers the team whose fixtures are on screen (the ?team= filter, else the
// reader's own team), with the whole league one tap away.

import { useId, useLayoutEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { buttonClasses } from "@/components/ui";
import { calendarFeedLinks } from "@/lib/calendar-links";
import { scheduleFilterTeamId } from "@/lib/schedule";
import { cn } from "@/lib/utils";

const OPTION =
  "league-menu-item flex min-h-11 items-center justify-between gap-3 rounded-lg px-3 text-sm text-fg hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60";

export function AddToCalendar({
  site,
  teams,
  initialTeamId,
}: {
  /** Canonical site origin, resolved on the server. */
  site: string;
  teams: { id: string; name: string }[];
  /** The reader's own team, offered when the URL picks none. */
  initialTeamId?: string | null;
}) {
  const params = useSearchParams();
  const teamId = scheduleFilterTeamId(
    params.get("team"),
    initialTeamId,
    teams.map((team) => team.id),
  );
  const team = teams.find((entry) => entry.id === teamId) ?? null;
  const [wholeLeague, setWholeLeague] = useState(false);
  const [open, setOpen] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const panelId = useId();

  useLayoutEffect(() => {
    const menu = panel.current;
    const trigger = root.current;
    if (!open || !menu || !trigger) return;

    // The same button sits at the right of a team card or beside the league
    // time on Schedule. Without a time it can be flush with the left edge.
    const align = () => {
      const right = trigger.getBoundingClientRect().right;
      menu.style.right = Math.min(0, right - menu.offsetWidth - 16) + "px";
    };
    align();
    // The document reserves space for the phone dock via scroll-padding.
    // Scroll only as far as needed, leaving the trigger in reach.
    menu.scrollIntoView({ block: "nearest", behavior: "instant" });
    const closeOutside = (event: Event) => {
      if (!trigger.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.isComposing || event.key !== "Escape") return;
      setOpen(false);
      button.current?.focus();
    };
    window.addEventListener("resize", align);
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("focusin", closeOutside);
    document.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("resize", align);
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("focusin", closeOutside);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const chosen = team && !wholeLeague ? team : null;
  const links = calendarFeedLinks(chosen?.id, site);
  const scopeButton = (active: boolean) =>
    cn(
      "min-h-11 min-w-0 truncate rounded-md px-2 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60",
      active ? "bg-surface text-fg shadow-sm" : "text-muted hover:text-fg",
    );

  return (
    <div ref={root} className="relative">
      <button
        ref={button}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((value) => !value)}
        className={buttonClasses("secondary", "sm", "league-menu-trigger")}
      >
        Add to calendar
        <svg
          aria-hidden="true"
          width="14"
          height="14"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={cn("motion-safe:transition-transform", open && "rotate-180")}
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {open ? (
        <div
          ref={panel}
          id={panelId}
          className="league-popover absolute right-0 top-full z-30 mt-2 max-h-[calc(100dvh-var(--mobile-dock-height)-9rem)] w-[min(20rem,calc(100vw-4rem))] scroll-mt-32 overflow-y-auto overscroll-contain rounded-xl border border-line bg-surface p-2 shadow-xl shadow-black/30"
        >
          {team ? (
            <div
              role="group"
              aria-label="Matches to add"
              className="mb-2 grid grid-cols-2 gap-1 rounded-lg bg-surface-2/60 p-1"
            >
              <button
                type="button"
                aria-pressed={!wholeLeague}
                title={team.name}
                onClick={() => setWholeLeague(false)}
                className={scopeButton(!wholeLeague)}
              >
                {team.name}
              </button>
              <button
                type="button"
                aria-pressed={wholeLeague}
                onClick={() => setWholeLeague(true)}
                className={scopeButton(wholeLeague)}
              >
                Whole league
              </button>
            </div>
          ) : null}
          <ul aria-label="Calendar apps">
            <li>
              <a href={links.subscribe} className={OPTION}>
                Apple Calendar or Outlook
              </a>
            </li>
            <li>
              <a
                href={links.google}
                target="_blank"
                rel="noopener noreferrer"
                className={OPTION}
              >
                <span>
                  Google Calendar
                  <span className="sr-only"> (opens in a new tab)</span>
                </span>
                <span aria-hidden className="text-muted">
                  ↗
                </span>
              </a>
            </li>
            <li>
              <a href={links.download} className={OPTION}>
                Download .ics file
              </a>
            </li>
          </ul>
          <p className="px-3 pb-1 pt-2 text-xs leading-relaxed text-muted [overflow-wrap:anywhere]">
            {chosen ? `${chosen.name}'s matches` : "Every league match"}. Apple,
            Outlook and Google follow schedule changes. A downloaded
            file is a one-time copy.
          </p>
        </div>
      ) : null}
    </div>
  );
}
