import type { ReactNode } from "react";
import Link from "@/components/app-link";
import { LocalTime } from "@/components/local-time";
import { TAP_SAFE, buttonClasses } from "@/components/ui";
import { formatLeagueMatchTime } from "@/lib/match-time";
import { cn } from "@/lib/utils";
import {
  WAITING_SHOWN,
  waitingCountLabel,
  type WaitingRow,
} from "@/lib/waiting-list";

/**
 * Everything that needs an answer from the viewer, one row and one button
 * each, at the top of Home (the hero's control slot). It took over from the
 * captain strip, the picks count and the check-in panel's unanswered state,
 * which each asked in their own place. An answered row leaves the list, and
 * with nothing waiting there is no card.
 */
export function WaitingCard({
  checkin,
  rows,
}: {
  /** The viewer's next check-in, answered in the card (`<WaitingCheckin>`). */
  checkin: ReactNode;
  rows: readonly WaitingRow[];
}) {
  const items: { key: string; node: ReactNode }[] = [
    ...(checkin ? [{ key: "next-checkin", node: checkin }] : []),
    ...rows.map((row) => ({ key: row.key, node: <LinkRow row={row} /> })),
  ];
  if (items.length === 0) return null;
  // Folding one row would cost the same line as showing it.
  const shown = items.length === WAITING_SHOWN + 1 ? items.length : WAITING_SHOWN;
  const more = items.slice(shown);
  const list = (part: typeof items) =>
    part.map(({ key, node }) => (
      <li key={key} className="border-t border-line-soft px-4 py-3 first:border-t-0">
        {node}
      </li>
    ));
  return (
    <section
      aria-labelledby="waiting-on-you"
      data-testid="waiting-on-you"
      className="overflow-hidden rounded-[var(--radius)] border border-accent/45 bg-surface text-sm"
    >
      <div className="flex items-baseline justify-between gap-3 border-b border-line px-4 py-2.5">
        <h2 id="waiting-on-you" className="font-display text-xl font-semibold">
          Waiting on you
        </h2>
        <span className="shrink-0 text-xs text-muted">
          {waitingCountLabel(items.length)}
        </span>
      </div>
      <ul>{list(items.slice(0, shown))}</ul>
      {more.length > 0 ? (
        <details className="group/more border-t border-line-soft">
          <summary className="flex min-h-11 cursor-pointer items-center px-4 font-medium text-info hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60 group-open/more:hidden">
            Show {more.length} more
          </summary>
          <ul>{list(more)}</ul>
        </details>
      ) : null}
    </section>
  );
}

/** A row's words on the left and its button on the right. */
function LinkRow({ row }: { row: WaitingRow }) {
  return (
    <div className="flex items-center gap-3">
      <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        <p className="font-semibold leading-snug">{row.title}</p>
        <p className="mt-0.5 text-xs leading-relaxed text-muted">
          {row.detail}
          {row.times.map((ts, i) => (
            <span key={ts}>
              {i === 0 ? " · " : " or "}
              <LocalTime
                ts={ts}
                variant="full"
                initial={formatLeagueMatchTime(new Date(ts), "full")}
              />
            </span>
          ))}
        </p>
      </div>
      <Link
        href={row.href}
        // "Answer" alone says nothing in a list of links.
        aria-label={`${row.cta}: ${row.title}, ${row.detail}`}
        className={buttonClasses("secondary", "sm", "shrink-0 sm:h-10")}
      >
        {row.cta}
      </Link>
    </div>
  );
}

/** The check-in's row: the match, its time and count, then both answers. */
export function WaitingCheckin({
  title,
  href,
  detail,
  note,
  children,
}: {
  title: string;
  href: string;
  detail: ReactNode;
  /** A booked standin's seat, and who to tell. */
  note?: ReactNode;
  /** `<CheckinAnswers>`. */
  children: ReactNode;
}) {
  return (
    <div data-checkin className="@container">
      <div className="@min-[34rem]:flex @min-[34rem]:items-center @min-[34rem]:gap-5">
      <div className="min-w-0 flex-1">
      <p className="font-semibold leading-snug">
        <Link href={href} className={cn(TAP_SAFE, "hover:text-info")}>
          {title}
        </Link>
      </p>
      <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs leading-relaxed text-muted [overflow-wrap:anywhere]">
        {detail}
      </div>
      {note}
      </div>
      <div className="mt-2.5 grid grid-cols-2 gap-2 [&_button]:w-full [&_button]:px-2 [&_form]:min-w-0 @min-[34rem]:mt-0 @min-[34rem]:flex @min-[34rem]:shrink-0 @min-[34rem]:[&_button]:px-5">
        {children}
      </div>
      </div>
    </div>
  );
}
