import { FoldChevron } from "@/components/ui";
import type { Match } from "@prisma/client";
import Link from "@/components/app-link";
import { LocalTime } from "@/components/local-time";
import { MATCH_STATUS } from "@/lib/constants";
import { formatLeagueMatchTime } from "@/lib/match-time";
import { matchRoundLabel, seriesStalled } from "@/lib/schedule";
import { cn } from "@/lib/utils";

/** Same sequence, dates and live status when switching fixtures on either
 * captain surface. Link destinations and outstanding work depend on the page. */
export function FixtureSwitcher({
  title, fixtures, selectedId, rounds, nowMs, opponent, href, status,
}: {
  title: string;
  fixtures: Match[];
  selectedId: string;
  rounds: number;
  nowMs: number;
  opponent: (match: Match) => string;
  href: (match: Match) => string;
  status: (match: Match) => string | null;
}) {
  if (fixtures.length < 2) return null;
  return (
    <details key={selectedId} open={fixtures.length <= 2} className="group/fixtures">
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-lg border border-line bg-surface px-3 py-2 text-sm font-medium text-info hover:bg-surface-2 [&::-webkit-details-marker]:hidden">
        {title}
        <span className="text-xs font-normal text-muted">{fixtures.length} open</span>
        <FoldChevron className="ml-auto group-open/fixtures:rotate-180" />
      </summary>
      <nav
        aria-label={title}
        className="mt-2 grid gap-2 [grid-template-columns:repeat(auto-fit,minmax(min(13rem,100%),1fr))]"
      >
        {fixtures.map((m) => {
          const current = m.id === selectedId;
          const note = status(m);
          return (
            <Link
              key={m.id}
              prefetch={false}
              href={href(m)}
              aria-current={current ? "page" : undefined}
              className={cn(
                "flex min-h-11 min-w-0 flex-col justify-center rounded-lg border px-3 py-2 text-sm",
                current
                  ? "border-accent/50 bg-accent/15 text-fg"
                  : "border-line text-muted hover:border-muted/60 hover:text-fg",
              )}
            >
              <span
                className={cn(
                  "flex min-w-0 items-center gap-1.5 [overflow-wrap:anywhere]",
                  current && "font-medium",
                )}
              >
                {m.status === MATCH_STATUS.LIVE && !seriesStalled(m, nowMs) ? (
                  <span aria-hidden className="h-1.5 w-1.5 shrink-0 rounded-full bg-danger" />
                ) : null}
                {matchRoundLabel(m, rounds)} · vs {opponent(m)}
              </span>
              <span className="flex min-w-0 flex-wrap items-center gap-x-2 text-xs text-muted">
                {seriesStalled(m, nowMs) ? (
                  <span>Unfinished</span>
                ) : m.status === MATCH_STATUS.LIVE ? (
                  <span>Live now</span>
                ) : m.scheduledAt ? (
                  <LocalTime
                    ts={m.scheduledAt.getTime()}
                    variant="short"
                    initial={formatLeagueMatchTime(m.scheduledAt, "short")}
                  />
                ) : (
                  <span>No kickoff yet</span>
                )}
                {note ? (
                  <span className="font-medium text-accent">
                    {note}
                  </span>
                ) : null}
              </span>
            </Link>
          );
        })}
      </nav>
    </details>
  );
}
