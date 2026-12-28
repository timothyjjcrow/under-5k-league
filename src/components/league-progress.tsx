import Link from "@/components/app-link";
import { LinkArrow, textLink } from "@/components/ui";
import type { leagueProgress } from "@/lib/league-progress";

type Progress = ReturnType<typeof leagueProgress>;

/** A league-wide view, even when the viewer plays on a team. The weeks
 * themselves are the Week card's buttons, right below the hero. */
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
      <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-1 text-xs text-muted">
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
