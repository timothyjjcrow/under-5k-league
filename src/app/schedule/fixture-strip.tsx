"use client";

import { useSpoilers } from "@/components/tv-spoilers";

import { useSearchParams } from "next/navigation";
import Link from "@/components/app-link";
import { LocalTime } from "@/components/local-time";
import type { MatchView, WeekView } from "@/components/schedule-weeks";
import { TeamCrest } from "@/components/ui";
import { sharedKickoffTs, viewerSeriesFirst } from "@/lib/schedule";
import { cn } from "@/lib/utils";

type Spotlight = {
  title: string;
  matches: MatchView[];
  period: string;
  kickoff?: MatchView;
};

/** A confirmed live score always wins. Otherwise feature the nearest
 * scheduled start, including a kickoff awaiting its first import. */
function spotlight(weeks: WeekView[], nowMs: number, skipId?: string): Spotlight | null {
  const games = weeks.flatMap((week) => week.matches).filter((m) => m.id !== skipId);
  const live = games.filter((m) => m.live);
  if (live.length) return { title: "Live now", matches: live, period: "live" };

  const pending = games.filter((m) => !m.done);
  const next = pending
    .filter((m) => m.whenTs != null && !m.unfinished && !m.awaitingResult)
    .sort((a, b) => a.whenTs! - b.whenTs!)[0];
  if (next) {
    const week = weeks.find((w) => w.matches.includes(next))!;
    return {
      title: next.whenTs! > nowMs ? "Next up" : "Scheduled",
      matches: games.filter((m) => week.matches.includes(m) && !m.done && m.whenTs === next.whenTs),
      period: String(week.week),
      kickoff: next,
    };
  }
  if (pending.length) return { title: "Pending", matches: pending, period: "open" };

  const last = weeks.filter((w) => w.matches.length).sort((a, b) => b.week - a.week)[0];
  if (!last) return null;
  return { title: "Latest results", matches: last.matches, period: "results" };
}

function preview(week: WeekView): Spotlight {
  const matches = week.matches;
  return {
    title: week.completed === week.total ? "Results" : "Fixtures",
    matches,
    period: String(week.week),
    kickoff: matches.length === 1 || sharedKickoffTs(matches) != null ? matches[0] : undefined,
  };
}

/** Wide screens lead with standings. Preview another league week here
 * without changing the reader's own filters below. The URL keeps that
 * preview in place on return from a match. Phones already lead with fixtures. */
export function FixtureStrip({
  weeks,
  viewerTeamId,
  nowMs,
  skipMatchId,
  overdueIds = [],
}: {
  weeks: WeekView[];
  viewerTeamId?: string;
  nowMs: number;
  /** The reader's next match, which has the check-in card right below. */
  skipMatchId?: string;
  /** Matches the Overdue results notice below already lists. */
  overdueIds?: readonly string[];
}) {
  const selection = useSearchParams()?.get("slate");
  const ordered = weeks.filter((week) => week.matches.length).sort((a, b) => a.week - b.week);
  const focus = spotlight(ordered, nowMs, skipMatchId);
  if (!focus) return null;
  const chosen = ordered.find((week) => String(week.week) === selection);
  // With nothing left but late results, the notice below lists them all.
  if (!chosen && focus.period === "open" && focus.matches.every((m) => overdueIds.includes(m.id))) return null;
  const { title, matches, period, kickoff } = chosen ? preview(chosen) : focus;
  const index = ordered.findIndex((week) => week.matches.includes(matches[0]));
  const current = ordered[index];
  const shown = viewerSeriesFirst(matches, viewerTeamId).slice(0, 6);
  function browse(week?: WeekView) {
    const url = new URL(window.location.href);
    if (week) url.searchParams.set("slate", String(week.week));
    else url.searchParams.delete("slate");
    // A copied preview link should open here, even after a previous jump
    // to the standings or the full fixture list.
    window.history.pushState(null, "", url.pathname + url.search);
  }
  return (
    <section
      aria-label="Featured matches"
      className="hidden overflow-hidden rounded-xl border border-line bg-surface xl:flex"
    >
      <div className="flex w-56 shrink-0 flex-col justify-center gap-1 border-r border-line bg-linear-to-br from-surface-2 to-surface px-4 py-3">
        <div aria-live="polite" aria-atomic="true" className="space-y-1">
          <h2 className={cn(
            "flex items-center gap-2 text-xs font-semibold uppercase tracking-wider",
            period === "live" ? "text-danger-soft" : "text-accent",
          )}>
            {period === "live" ? <span aria-hidden className="size-2 rounded-full bg-current" /> : null}
            {title}
            {matches.length > shown.length && (
              <span className="text-muted normal-case tracking-normal">{shown.length} of {matches.length}</span>
            )}
          </h2>
          <div className="flex items-center justify-between gap-2">
            {ordered.length > 1 && (
              <WeekStep direction="previous" target={ordered[index - 1]} browse={browse} />
            )}
            <span className="font-display text-xl font-semibold">
              {period === "live" || period === "open"
                ? `${matches.length} ${matches.length === 1 ? "match" : "matches"}`
                : `Week ${current.week}`}
            </span>
            {ordered.length > 1 && (
              <WeekStep direction="next" target={ordered[index + 1]} browse={browse} />
            )}
          </div>
          {kickoff?.whenTs != null && kickoff.whenFull ? (
            <LocalTime variant="full" ts={kickoff.whenTs} initial={kickoff.whenFull} className="block text-sm text-muted" />
          ) : chosen ? (
            <span className="block text-sm text-muted">{current.completed} of {current.total} series played</span>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-x-2">
          <Link
            href={`/schedule?week=${period}&team=all#fixtures`}
            className="inline-flex min-h-7 items-center text-sm font-medium text-info hover:underline"
          >
            {period === "live" ? "All live matches"
              : period === "open" ? "All pending matches"
              : period === "results" ? "All results"
              : `Week ${period} fixtures`} ↓
          </Link>
          {chosen && (
            <button type="button" onClick={() => browse()} className="min-h-7 text-xs font-medium text-accent hover:underline">
              {focus.title}
            </button>
          )}
        </div>
      </div>
      <div className={cn(
        "grid min-w-0 flex-1 gap-px bg-line-soft",
        shown.length === 5
          ? "grid-cols-6 [&>a]:col-span-2 [&>a:nth-last-child(-n+2)]:col-span-3"
          : shown.length === 2 || shown.length === 4 ? "grid-cols-2" : shown.length > 1 && "grid-cols-3",
      )}>
        {shown.map((m) => <FeaturedMatch key={m.id} match={m} showTime={!!chosen && !kickoff} />)}
      </div>
    </section>
  );
}

function WeekStep({ direction, target, browse }: {
  direction: "previous" | "next";
  target?: WeekView;
  browse: (week: WeekView) => void;
}) {
  return (
    <button
      type="button"
      disabled={!target}
      aria-label={`Preview ${direction} week`}
      title={target ? `Week ${target.week}` : undefined}
      onClick={() => target && browse(target)}
      className="grid size-9 place-items-center rounded-lg border border-line bg-surface text-muted enabled:hover:border-accent/70 enabled:hover:text-accent disabled:opacity-35"
    >
      <svg aria-hidden className={cn("size-4", direction === "previous" && "rotate-180")} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.75">
        <path d="m6 3 5 5-5 5" />
      </svg>
    </button>
  );
}

function FeaturedMatch({ match: m, showTime }: { match: MatchView; showTime: boolean }) {
  const { hidden, sitewide } = useSpoilers();
  const hideScore = sitewide || (hidden && !!m.liveStream);
  const scored = !hideScore && (m.live || m.done || m.unfinished);
  const score = scored ? `${m.homeScore}–${m.awayScore}` : "vs";
  const qualifier = !hideScore && m.forfeit ? "Forfeit" : m.unfinished ? "Unfinished" : m.live ? "Live" : m.awaitingResult ? "Awaiting result" : "";
  const sides = [
    { id: m.homeTeamId, name: m.homeName, logo: m.homeLogoUrl, score: m.homeScore, won: m.homeWin },
    { id: m.awayTeamId, name: m.awayName, logo: m.awayLogoUrl, score: m.awayScore, won: m.awayWin },
  ];
  return (
    <Link
      href={`/matches/${m.id}`}
      aria-label={[`${m.homeName} ${score} ${m.awayName}`, qualifier, m.groupLabel].filter(Boolean).join(", ")}
      className="group flex items-center gap-2 bg-surface px-4 py-2 text-sm font-medium leading-tight transition-colors hover:bg-surface-2 focus-visible:outline-offset-[-2px]"
    >
      <span className="grid min-w-0 flex-1 gap-1">
        {sides.map((s) => (
          <span key={s.id} className={cn("flex items-center gap-2", scored && m.done && !s.won && (m.homeWin || m.awayWin) && "text-muted")}>
            <TeamCrest name={s.name} seed={s.id} logoUrl={s.logo} size={24} className="shrink-0 rounded-md" />
            <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{s.name}</span>
            {scored && <span className={cn("font-mono text-base font-bold tabular-nums", s.won && "text-success", m.live && "text-danger-soft")}>{s.score}</span>}
          </span>
        ))}
        {qualifier ? (
          <span className={cn("text-xs text-muted", m.live && "text-danger-soft")}>{qualifier}</span>
        ) : showTime && !scored ? (
          m.whenTs != null && m.whenShort
            ? <LocalTime ts={m.whenTs} variant="short" initial={m.whenShort} className="text-xs text-muted" />
            : <span className="text-xs text-muted">Time TBD</span>
        ) : null}
      </span>
      <span aria-hidden className="text-muted group-hover:text-info">→</span>
    </Link>
  );
}
