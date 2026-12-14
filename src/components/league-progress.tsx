import Link from "@/components/app-link";
import { LinkArrow, textLink } from "@/components/ui";
import type { leagueProgress } from "@/lib/league-progress";
import { cn } from "@/lib/utils";

type Progress = ReturnType<typeof leagueProgress>;

/** A league-wide view, even when the viewer plays on a team. Each week
 * opens exactly the fixtures counted by its progress bar. */
export function RegularSeasonProgress({ progress }: { progress: Progress }) {
  if (!progress.total) return null;
  const complete = progress.completed === progress.total;
  const states = [
    { count: progress.live, label: "live", text: "text-danger-soft" },
    { count: progress.untimed, label: "time TBC", text: "text-fg" },
    { count: progress.awaiting.length, label: "overdue", text: "text-accent" },
  ].filter((state) => state.count > 0);

  return (
    <div className="@container w-full min-w-0 text-left">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <p className="font-semibold">
          {progress.focusWeek != null ? (
            <>
              Week {progress.focusWeek}{" "}
              <span className="text-sm font-normal text-muted">
                of {progress.totalWeeks} weeks
              </span>
            </>
          ) : complete ? (
            "Results complete"
          ) : (
            "Results pending"
          )}
        </p>
        <Link
          href="/schedule#fixtures"
          className={textLink("text-sm font-medium")}
        >
          Schedule <LinkArrow />
        </Link>
      </div>
      {progress.totalWeeks > 1 ? (
        <ol
          aria-label="Regular-season weeks"
          className="mt-2 grid gap-1.5"
          style={{
            gridTemplateColumns:
              "repeat(auto-fit, minmax(min(2.5rem, 100%), 1fr))",
          }}
        >
          {progress.weeks.map(({ week, total, completed }) => {
            const current = week === progress.focusWeek;
            const label = `Week ${week}: ${completed} of ${total} series final${current ? " · current week" : ""}`;
            const content = (
              <>
                <span
                  aria-hidden="true"
                  className="text-xs font-semibold tabular-nums"
                >
                  W{week}
                </span>
                <span
                  aria-hidden="true"
                  className="h-1 w-full overflow-hidden rounded-full bg-line"
                >
                  <span
                    className={cn(
                      "block h-full rounded-full",
                      current ? "bg-accent" : "bg-teal-300",
                    )}
                    style={{
                      width: total > 0 ? `${(100 * completed) / total}%` : 0,
                    }}
                  />
                </span>
              </>
            );
            return (
              <li key={week} className="min-w-0">
                {total > 0 ? (
                  <Link
                    href={`/schedule?week=${week}&team=all#fixtures`}
                    aria-label={label}
                    title={label}
                    aria-current={current ? "step" : undefined}
                    className={cn(
                      "flex min-h-11 flex-col items-center justify-center gap-1.5 rounded-md border px-1.5 transition-colors hover:border-accent/80 hover:text-accent",
                      current
                        ? "border-accent/55 bg-accent/15 text-accent"
                        : "border-line bg-surface/90 text-fg",
                    )}
                  >
                    {content}
                  </Link>
                ) : (
                  <span
                    role="img"
                    aria-label={`Week ${week}, no matches`}
                    className="flex min-h-11 flex-col items-center justify-center gap-1.5 px-1.5 text-muted"
                  >
                    {content}
                  </span>
                )}
              </li>
            );
          })}
        </ol>
      ) : null}
      <div className="mt-2 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs text-muted">
        <p
          role="progressbar"
          aria-label="Regular-season series complete"
          aria-valuemin={0}
          aria-valuemax={progress.total}
          aria-valuenow={progress.completed}
          aria-valuetext={`${progress.completed} of ${progress.total} series complete`}
        >
          <span className="font-semibold tabular-nums text-fg">
            {progress.completed} / {progress.total}
          </span>{" "}
          series final
        </p>
        {states.map((state) => (
          <span key={state.label}>
            <span className={`font-semibold tabular-nums ${state.text}`}>
              {state.count}
            </span>{" "}
            {state.label}
          </span>
        ))}
      </div>
      {progress.tiebreakerTotal > 0 ? (
        <p className="mt-2 text-xs text-accent">
          {progress.tiebreakerPending > 0
            ? `Tiebreaker week${progress.tiebreakerFocusWeek != null ? ` ${progress.tiebreakerFocusWeek}` : ""} in progress · See the full tiebreaker bracket for remaining games`
            : `${progress.tiebreakerCompleted} tiebreaker series complete`}
        </p>
      ) : null}
    </div>
  );
}
