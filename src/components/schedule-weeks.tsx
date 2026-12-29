"use client";

// The /schedule scoreboards: a team filter, compact completed weeks,
// and visible progress for each round. Fully played past weeks start closed
// (under a team filter too) and show one line of results per series.
// The server page serializes everything (dates preformatted so hydration
// never disagrees on locale); this component only filters and toggles.

import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import Link from "@/components/app-link";
import { ViewerActions } from "./viewer-actions";
import { WatchLink } from "./watch-link";
import type { CastListing } from "@/lib/cast-planning";
import { useHideResults, useSpoilers } from "./tv-spoilers";
import { useSearchParams } from "next/navigation";
import { Badge, Button, LinkArrow, TeamCrest, textLink } from "@/components/ui";
import { useFollows } from "@/components/follows";
import { useInteractive } from "@/components/use-interactive";
import { LocalTime, useLocalTimeText } from "@/components/local-time";
import { cn } from "@/lib/utils";
import { MATCH_ANCHOR, matchAnchorPath } from "@/lib/match-anchors";
import {
  scheduleFilterTeamId,
  sharedKickoffTs,
  viewerSeriesFirst,
  weekStartsCollapsed,
} from "@/lib/schedule";
import type { PlayoffPathLine } from "@/components/playoff-outlook";

/** A settled team's playoff status on its next fixture (fixtureStake). */
type SettledStake = { text: string; tone: "success" | "accent" | "neutral" };

export type RsvpSide = {
  confirmed: number;
  out: number;
  /** Expected match-night side size, including any unfilled roster seat. */
  expected: number;
};

export type MatchView = {
  id: string;
  homeTeamId: string;
  awayTeamId: string;
  homeName: string;
  awayName: string;
  /** Current places within the group or league, on pending fixtures only. */
  homeRank?: number;
  awayRank?: number;
  homeLogoUrl?: string | null;
  awayLogoUrl?: string | null;
  homeScore: number;
  awayScore: number;
  playoffPaths?: {
    home: PlayoffPathLine[];
    away: PlayoffPathLine[];
  };
  /** In place of the paths once nothing can change a side's playoff fate. */
  playoffSettled?: {
    home: SettledStake | null;
    away: SettledStake | null;
  };
  done: boolean;
  /** Ruled/defaulted result — the score was never played; badge it. */
  forfeit: boolean;
  awaitingResult?: boolean;
  /** The viewer captains a side of this overdue fixture and can report it. */
  reportResult?: boolean;
  /** Series in progress — some games imported, not decided (auto-sync makes
   *  "Bo3 at 1–0" a common minutes-fresh state worth showing live). */
  live: boolean;
  /** A series stopped partway, kickoff past the result window
   *  (`seriesStalled`): its partial score shows, labelled "Unfinished". */
  unfinished?: boolean;
  homeWin: boolean;
  awayWin: boolean;
  /** Pre-formatted on the server; null when unscheduled. */
  whenDate: string | null;
  whenFull: string | null;
  whenShort: string | null;
  /** Epoch ms — lets the client re-render times in the viewer's timezone. */
  whenTs: number | null;
  isFinalPhase: boolean;
  /** Distinguishes the upper and lower series on a shared playday. */
  playoffLabel?: string;
  /** "Group A" on a group-stage fixture; unset in a one-table season. */
  groupLabel?: string;
  standins: string[];
  rsvp?: { home: RsvpSide; away: RsvpSide };
  /** Public advance signup summary. Even an empty plan means a series is open. */
  castPlan?: {
    caster?: string; count: number; interested: number; backup?: string; backupCount?: number;
    controls?: { listing: CastListing; viewerId: string };
  };
  liveStream?: { href: string; name: string; more: number } | null;
  /** Pending reschedule: proposer + epoch so the tooltip renders viewer-local. */
  reschedulePending: {
    by: string;
    ts: number | null;
    /** Server-formatted fallback for the first paint. */
    initial: string | null;
    /** Times on offer in the ready check (`ts` is the earliest). */
    optionCount?: number;
  } | null;
};

export type WeekView = {
  week: number;
  /** Independent disclosure key when playoff rounds share a league week. */
  roundKey?: number;
  /** Rendered in place of "Week N" (playoff rounds: "Semifinals", "Grand final"). */
  label?: string;
  completed: number;
  total: number;
  isCurrent: boolean;
  /** Every unreported fixture is older than the result-sync window. */
  isOverdue: boolean;
  matches: MatchView[];
  /** Teams sitting out this week (odd team counts rotate a bye). */
  byes: { id: string; name: string }[];
  /** Earliest kickoff of the week (epoch ms) — null when nothing scheduled. */
  nightTs?: number | null;
  /** Server-formatted date-only fallback for the first paint. */
  nightInitial?: string | null;
  /** Before the league's current week — listed newest first under a
   *  small "Earlier weeks" heading (see orderScheduleWeeks). */
  earlier?: boolean;
  /** A finished regular week's wrap page (weekWrapPath), else null. */
  wrapHref?: string | null;
};

const statusFilters = [
  {
    value: "live",
    label: "Live now",
    empty: "No live matches",
    test: (m: MatchView) => m.live,
  },
  {
    value: "watch",
    label: "On TV",
    empty: "No matches are streaming",
    test: (m: MatchView) => !!m.liveStream,
  },
  {
    value: "cast",
    label: "Needs a streamer",
    empty: "No upcoming matches need a streamer",
    test: (m: MatchView) => needsStreamer(m),
  },
  {
    value: "open",
    label: "Pending",
    empty: "No pending matches",
    test: (m: MatchView) => !m.done,
  },
  {
    value: "results",
    label: "Results",
    empty: "No results yet",
    test: (m: MatchView) => m.done,
  },
];

/** Keep the chosen team on the same side all season. This is a display
 * copy of the fixture only. Pair every score and team-specific note with
 * its side, including live series and unsettled playoff paths. */
function teamFirst(m: MatchView, team: string): MatchView {
  if (m.awayTeamId !== team) return m;
  return {
    ...m,
    homeTeamId: m.awayTeamId, awayTeamId: m.homeTeamId,
    homeName: m.awayName, awayName: m.homeName,
    homeLogoUrl: m.awayLogoUrl, awayLogoUrl: m.homeLogoUrl,
    homeRank: m.awayRank, awayRank: m.homeRank,
    homeWin: m.awayWin, awayWin: m.homeWin,
    homeScore: m.awayScore, awayScore: m.homeScore,
    rsvp: m.rsvp && { home: m.rsvp.away, away: m.rsvp.home },
    playoffPaths: m.playoffPaths && { home: m.playoffPaths.away, away: m.playoffPaths.home },
    playoffSettled: m.playoffSettled && { home: m.playoffSettled.away, away: m.playoffSettled.home },
  };
}

/** A rescheduled side can play on a different night from the rest of its week. */
function filteredWeek(week: WeekView, test: (match: MatchView) => boolean): WeekView {
  const matches = week.matches.filter(test);
  const first = matches.reduce<MatchView | null>((earliest, m) =>
    m.whenTs != null && (earliest?.whenTs == null || m.whenTs < earliest.whenTs) ? m : earliest,
  null);
  return {
    ...week,
    matches,
    nightTs: first?.whenTs ?? null,
    nightInitial: first?.whenDate ?? null,
  };
}

/** What happened in a week from the chosen side's perspective. A postponed
 * double-header still needs a count, not one of its two different results. */
function weekSummary(week: WeekView, team: string) {
  const matches = week.matches;
  if (!matches.length) return { text: "Bye", detail: "bye", tone: "text-muted" };
  if (matches.some((m) => m.live)) return { text: "Live", detail: "live now", tone: "text-danger-soft" };
  if (team !== "all" && matches.length === 1 && matches[0].done) {
    const m = matches[0];
    const won = m.homeWin;
    const lost = m.awayWin;
    const score = `${m.homeScore}–${m.awayScore}`;
    const text = won ? "Win" : lost ? "Loss" : "Draw";
    return {
      text,
      detail: `${text} ${score} vs ${m.awayName}${m.forfeit ? " by forfeit" : ""}`,
      tone: won ? "text-success" : lost ? "text-danger-soft" : "text-accent",
    };
  }
  const done = matches.filter((m) => m.done).length;
  return {
    text: `${done}/${matches.length}`,
    detail: `${done} of ${matches.length} played`,
    tone: done === matches.length ? "text-success" : "text-muted",
  };
}

const filterClasses =
  "block min-h-11 w-full min-w-0 cursor-pointer truncate rounded-lg border bg-surface-2 px-2 text-sm font-medium text-fg hover:border-muted sm:px-3 lg:min-h-10";

function ScheduleFilters({
  seasonId,
  heading,
  teams,
  team,
  viewerTeamId,
  setTeam,
  weeks,
  period,
  setPeriod,
  shown,
}: {
  heading?: ReactNode;
  seasonId?: string;
  teams: { id: string; name: string; logoUrl?: string | null }[];
  team: string;
  viewerTeamId?: string;
  setTeam: (value: string) => void;
  /** Regular weeks only, already narrowed to the selected team. */
  weeks: WeekView[];
  period: string;
  setPeriod: (value: string) => void;
  shown: number;
}) {
  const hideResults = useHideResults();
  const viewerTeam = teams.find((t) => t.id === viewerTeamId);
  const interactive = useInteractive();
  const { followed: followedIds } = useFollows("teams");
  const followed = seasonId ? teams.filter(t => followedIds.includes(t.id)) : [];
  const selectedTeam = teams.find((t) => t.id === team);
  // The list leads with this week. The week buttons are always
  // chronological, including byes.
  const ordered = [...weeks].sort((a, b) => a.week - b.week);
  const matches = weeks.flatMap((w) => w.matches);
  const statuses = statusFilters.map(({ value, label, test }) => ({
    value,
    label,
    count: matches.filter(test).length,
  }));
  const status = statuses.some(({ value }) => value === period) ? period : "all";
  const live = statuses.find((status) => status.value === "live")?.count ?? 0;
  const played = matches.filter((m) => m.done);
  const wins = played.filter((m) => m.homeWin).length;
  const losses = played.filter((m) => m.awayWin).length;
  const draws = played.length - wins - losses;

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        {heading}
        {live > 0 ? (
          <Button
            variant="ghost"
            size="sm"
            type="button"
            aria-pressed={period === "live"}
            className="text-danger-soft hover:text-danger-soft aria-pressed:bg-danger/10"
            onClick={() => setPeriod(period === "live" ? "all" : "live")}
          >
            <span aria-hidden className="size-2 rounded-full bg-current" />
            {live} live now
          </Button>
        ) : null}
        {teams.length > 1 ? (
          <div className="flex w-full min-w-0 gap-2 sm:ml-auto sm:w-auto">
            <select
              aria-label="Show matches for"
              disabled={!interactive}
              value={team}
              onChange={(event) => setTeam(event.target.value)}
              className={cn(
                filterClasses,
                "sm:w-44 md:w-56",
                team === "all" ? "border-line" : "border-accent/60",
              )}
            >
              <option value="all">All teams</option>
              {viewerTeam ? (
                <option value={viewerTeam.id}>My team · {viewerTeam.name}</option>
              ) : null}
              {teams.filter((t) => t.id !== viewerTeamId).map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
            {ordered.length ? (
              <select
                aria-label="Filter by status"
                disabled={!interactive}
                // The week buttons below pick a week; this reads "Any status" then.
                value={status}
                onChange={(event) => setPeriod(event.target.value)}
                className={cn(
                  filterClasses,
                  "min-w-36 sm:w-40 md:w-44",
                  status === "all" ? "border-line" : "border-accent/60",
                )}
              >
                <option value="all">Any status</option>
                  {statuses.map(({ value, label, count }) => count || value === period ? (
                    <option key={value} value={value}>
                      {label} ({count})
                    </option>
                  ) : null)}
              </select>
            ) : null}
            <span role="status" className="sr-only">{shown} series shown</span>
          </div>
        ) : null}
      </div>
      {followed.length > 0 && (
        <div role="group" aria-label="Teams you follow" className="flex w-full min-w-0 items-center gap-2 overflow-x-auto py-1">
          <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-muted">
            <span aria-hidden className="text-accent">★</span> Following
          </span>
          {followed.map(t => (
            <button key={t.id} type="button" aria-pressed={team === t.id}
              onClick={() => setTeam(team === t.id ? "all" : t.id)}
              className="inline-flex min-h-11 max-w-[68%] shrink-0 items-center gap-2 rounded-lg border border-line bg-surface px-2 text-sm font-medium hover:border-muted aria-pressed:border-accent/60 aria-pressed:bg-accent/10 aria-pressed:text-accent">
              <TeamCrest name={t.name} seed={t.id} logoUrl={t.logoUrl ?? null} size={24} className="shrink-0 text-xs" />
              <span className="truncate">{t.name}</span>
              {team === t.id && <span aria-hidden>×</span>}
            </button>
          ))}
        </div>
      )}
      {selectedTeam && matches.length > 0 && ordered.length > 1 ? (
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-5 gap-y-1 rounded-xl border border-line bg-surface px-3 py-2">
          <div className="flex min-w-0 items-center gap-2">
            <TeamCrest name={selectedTeam.name} seed={selectedTeam.id} logoUrl={selectedTeam.logoUrl} size={32} className="shrink-0 rounded-lg" />
            <div className="min-w-0">
              <p className="text-sm font-semibold [overflow-wrap:anywhere]">{selectedTeam.name}</p>
              <p className="text-xs text-muted">Listed first in every matchup</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums">
            <span className="text-muted">Season · {played.length} of {matches.length} played</span>
            {!hideResults && !!played.length && (
              <span role="img" aria-label={`${wins} wins, ${draws} draws, ${losses} losses`} className="flex gap-2 font-semibold">
                <span className="text-success">{wins}W</span>
                <span className="text-accent">{draws}D</span>
                <span className="text-danger-soft">{losses}L</span>
              </span>
            )}
          </div>
        </div>
      ) : null}
      {ordered.length > 1 ? (
        <div
          role="group"
          aria-label="Season by week"
          className="grid w-full grid-cols-[repeat(auto-fit,minmax(2.75rem,1fr))] gap-1 sm:flex sm:flex-wrap sm:gap-1.5"
        >
          <button
            type="button"
            aria-label="View full season"
            aria-pressed={period === "all"}
            onClick={() => setPeriod("all")}
            className="min-h-12 rounded-lg border border-line bg-surface px-1 text-sm font-semibold hover:border-muted aria-pressed:border-accent/70 aria-pressed:bg-accent/10 aria-pressed:text-accent sm:min-w-20"
          >
            All<span className="hidden sm:inline"> weeks</span>
          </button>
          {ordered.map((week) => {
            const summary = weekSummary(week, hideResults ? "all" : team);
            const active = period === String(week.week);
            const label = `W${week.week}${week.isCurrent ? " · current week" : ""} · ${summary.detail}`;
            return (
              <button
                key={week.week}
                type="button"
                aria-label={`Show ${label}`}
                aria-pressed={active}
                aria-current={week.isCurrent ? "date" : undefined}
                title={label}
                onClick={() => setPeriod(String(week.week))}
                className="flex min-h-12 flex-col items-center justify-center gap-x-2 rounded-lg border border-line bg-surface text-sm tabular-nums hover:border-muted aria-pressed:border-accent/70 aria-pressed:bg-accent/10 sm:min-w-24 sm:flex-1 sm:py-1.5 xl:min-w-36 xl:flex-row xl:justify-between xl:px-3"
              >
                <span className="flex flex-col sm:gap-0.5 xl:items-start">
                  <span className={cn("font-semibold", (week.isCurrent || active) && "text-accent")}>
                    <span className="sm:hidden">W</span><span className="hidden sm:inline">Week </span>{week.week}
                  </span>
                  {week.nightTs != null && week.nightInitial && (
                    <LocalTime variant="date" ts={week.nightTs} initial={week.nightInitial} className="hidden text-xs text-muted sm:block" />
                  )}
                </span>
                <span className={cn("text-xs font-medium xl:rounded-md xl:bg-surface-2 xl:px-2 xl:py-1", summary.tone)}>{summary.text}</span>
              </button>
            );
          })}
        </div>
      ) : null}
    </>
  );
}

// Pushes update immediately. Back/Forward over native history entries can skip
// a useSearchParams update in Next 16.4, so read those from popstate as well.
function useScheduleAddress() {
  const search = useSearchParams().toString();
  const [seen, setSeen] = useState(search);
  const [address, setAddress] = useState(search);
  if (seen !== search) {
    setSeen(search);
    setAddress(search);
  }
  useEffect(() => {
    const onPopState = () => setAddress(window.location.search);
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);
  const update = (key: string, value: string) => {
    const url = new URL(window.location.href);
    if (key === "week" && value === "all") url.searchParams.delete(key);
    else url.searchParams.set(key, value);
    // A copied filter link should land on what was filtered, even if the
    // reader previously jumped to a standings tab.
    if (key === "week" || key === "team") {
      url.hash = "fixtures";
      const fixtures = document.getElementById("fixtures");
      if (fixtures && fixtures.getBoundingClientRect().top < 64)
        fixtures.scrollIntoView({ block: "start", behavior: "instant" });
    }
    setAddress(url.search);
    window.history.pushState(null, "", url.pathname + url.search + url.hash);
  };
  return [new URLSearchParams(address), update] as const;
}

export function ScheduleWeeks({
  seasonId,
  weeks,
  teams,
  initialTeamId,
  viewerTeamId,
  openThrough,
  heading,
}: {
  weeks: WeekView[];
  seasonId?: string;
  /** A team the filter starts on when the URL names none. */
  initialTeamId?: string;
  /** The reader's own team: its series lead each week and are marked. */
  viewerTeamId?: string;
  /** The last week that opens as full cards (see weekStartsCollapsed). */
  openThrough?: number | null;
  teams: { id: string; name: string; logoUrl?: string | null }[];
  /** The section's title, set on one line with the team filter. */
  heading?: ReactNode;
}) {
  const [params, update] = useScheduleAddress();
  const filterTeam = scheduleFilterTeamId(
    params.get("team"),
    initialTeamId,
    teams.map((team) => team.id),
  );
  const setTeam = (value: string) => update("team", value);
  const setPeriod = (value: string) => update("week", value);
  // Per-week collapsed overrides on top of the default rule (past weeks with
  // every result in start collapsed).
  // Separate regular weeks from playoff rounds; both can appear on this page.
  // URL state also restores opened past weeks after visiting a match.
  const weekParam = weeks.some((week) => week.label) ? "rounds" : "weeks";
  // The regular season picker never hides tiebreaker or playoff rounds.
  const regular = weekParam === "weeks";
  const requested = regular ? params.get("week") : null;
  const { hidden, sitewide } = useSpoilers();
  const interactive = useInteractive();
  const statusFilter = statusFilters.find((s) => s.value === requested);
  const period = requested && (statusFilter || weeks.some((w) => String(w.week) === requested))
    ? requested
    : "all";
  const collapsedOverride: Record<number, boolean> = {};
  for (const value of (params.get(weekParam) ?? "").split(",")) {
    if (!/^-?[1-9]\d*$/.test(value)) continue;
    const week = Math.abs(Number(value));
    if (weeks.some((entry) => (entry.roundKey ?? entry.week) === week))
      collapsedOverride[week] = Number(value) < 0;
  }
  const setWeekCollapsed = (week: number, collapsed: boolean) => {
    const overrides = { ...collapsedOverride, [week]: collapsed };
    update(
      weekParam,
      Object.entries(overrides)
        .map(([number, closed]) => `${closed ? "-" : ""}${number}`)
        .join(","),
    );
  };

  const currentWeek = weeks.find((w) => w.isCurrent)?.week;

  const teamWeeks = useMemo(() => {
    if (!filterTeam)
      return weeks.map((w) => ({
        ...w,
        matches: viewerSeriesFirst(w.matches, viewerTeamId),
      }));
    return (
      weeks
        .map((w) => filteredWeek(
          w,
          (m) => m.homeTeamId === filterTeam || m.awayTeamId === filterTeam,
        ))
        .map((w) => ({ ...w, matches: w.matches.map((m) => teamFirst(m, filterTeam)) }))
        // A bye week is part of the team's season — keep it visible.
        .filter(
          (w) =>
            w.matches.length > 0 || w.byes.some((b) => b.id === filterTeam),
        )
    );
  }, [weeks, filterTeam, viewerTeamId]);
  const visibleWeeks = statusFilter
    ? teamWeeks
        .map((w) => ({ ...filteredWeek(w, statusFilter.test), byes: [] }))
        .filter((w) => w.matches.length > 0)
    : teamWeeks.filter((w) => period === "all" || String(w.week) === period);
  const shown = visibleWeeks.reduce((sum, w) => sum + w.matches.length, 0);

  return (
    <div className="space-y-3">
      {heading || teams.length > 1 ? (
        <ScheduleFilters
          seasonId={seasonId}
          heading={heading}
          teams={teams}
          team={filterTeam ?? "all"}
          viewerTeamId={viewerTeamId}
          setTeam={setTeam}
          period={period}
          setPeriod={setPeriod}
          weeks={regular ? teamWeeks : []}
          shown={shown}
        />
      ) : null}

      {visibleWeeks.length === 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line-soft bg-surface px-4 py-3 text-sm text-muted">
          <span className="min-w-0 [overflow-wrap:anywhere]">
            {statusFilter?.empty ?? "No matches"}
            {filterTeam ? ` for ${teams.find((t) => t.id === filterTeam)?.name}` : ""}.
          </span>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => period !== "all" ? setPeriod("all") : setTeam("all")}
          >
            {period === "all" ? "Show every team" : "Show all weeks"}
          </Button>
        </div>
      ) : null}

      <div className="space-y-3">
        {visibleWeeks.map((w, index) => {
          const completed = filterTeam || statusFilter
            ? w.matches.filter((match) => match.done).length
            : w.completed;
          const total = filterTeam || statusFilter ? w.matches.length : w.total;
          // The same collapse rules apply under a team filter: a finished
          // past week is one line of results, not a full card, so a player's
          // own season never buries the standings below it.
          const key = w.roundKey ?? w.week;
          const collapsed =
            collapsedOverride[key] ??
            (period !== String(w.week) && weekStartsCollapsed(
              { week: w.week, completed, total },
              currentWeek,
              openThrough,
            ));
          // Mid-season, a finished week is its heading alone: the week being
          // played starts near the top however late in the season it is. A
          // team filter keeps the results, which are one line a week.
          const headingOnly = collapsed && regular && !filterTeam && !statusFilter &&
            openThrough != null && w.week < openThrough && completed === total;
          // One kickoff for the whole week is printed once, here; a card
          // then shows a time only when its own differs.
          const sharedTs = sharedKickoffTs(w.matches);
          // Only a heading when something current or upcoming sits above it;
          // a list that is ALL earlier weeks needs no divider.
          const earlierHeading =
            w.earlier && index > 0 && !visibleWeeks[index - 1].earlier;
          const shownByes = filterTeam
            ? w.byes.filter((b) => b.id === filterTeam)
            : w.byes;
          // Said once for the week, not on every card of it.
          const needStreams = period === "cast" ? 0 : w.matches.filter(needsStreamer).length;
          const byeRow =
            shownByes.length > 0 ? (
              <div className="flex items-center gap-2 border-t border-line-soft px-4 py-3 text-xs text-muted first:border-t-0 sm:px-5">
                <span className="rounded bg-surface-2 px-2 py-1 text-xs font-semibold uppercase tracking-wider">
                  Bye
                </span>
                <span>{shownByes.map((b) => b.name).join(", ")}</span>
              </div>
            ) : null;
          return (
            <Fragment key={key}>
              {earlierHeading ? (
                <h3 className="pt-2 text-xs font-semibold uppercase tracking-[0.12em] text-muted">
                  Earlier weeks
                </h3>
              ) : null}
              <div
                // Deep-link target ("/schedule#this-week"); scroll-mt clears
                // the sticky site header.
                id={w.isCurrent ? "this-week" : undefined}
                className={cn(
                  // @container: the week's cards go two and three across by
                  // the week's own width, which is the page's full width on
                  // playoff pages and a column beside the table mid-season.
                  "@container overflow-hidden rounded-xl border bg-surface",
                  w.isCurrent
                    ? "scroll-mt-32 border-accent/50"
                    : "border-line-soft",
                )}
              >
                <h3
                  className={cn(
                    "flex items-center gap-2 px-3 sm:gap-3 sm:px-5",
                    headingOnly ? "py-0.5" : "py-2 sm:py-3",
                    w.isCurrent ? "bg-accent/[0.05]" : "bg-surface-2/30",
                  )}
                >
                  <WeekProgress
                    completed={completed}
                    total={total}
                    current={w.isCurrent}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-x-2 gap-y-1 sm:gap-x-3">
                      <button
                        type="button"
                        aria-label={w.label ?? `Week ${w.week}`}
                        aria-expanded={!collapsed}
                        disabled={!interactive}
                        onClick={() => setWeekCollapsed(key, !collapsed)}
                        className="flex min-h-11 items-center gap-2 rounded text-left text-base font-semibold text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/60"
                      >
                        <span>{w.label ?? `Week ${w.week}`}</span>
                        <svg
                          aria-hidden
                          viewBox="0 0 16 16"
                          className={cn(
                            "h-4 w-4 text-muted transition-transform",
                            collapsed ? "-rotate-90" : "",
                          )}
                          fill="none"
                        >
                          <path
                            d="m4 6 4 4 4-4"
                            stroke="currentColor"
                            strokeWidth="1.5"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        </svg>
                      </button>
                      {headingOnly && w.nightTs != null && w.nightInitial ? (
                        <LocalTime
                          ts={w.nightTs}
                          variant="date"
                          initial={w.nightInitial}
                          className="text-sm font-normal text-muted"
                        />
                      ) : null}
                      {w.isCurrent ? (
                        <Badge tone="accent">This week</Badge>
                      ) : null}
                      {w.isOverdue && completed < total ? (
                        <Badge tone="accent">Results overdue</Badge>
                      ) : null}
                      {w.wrapHref ? (
                        <Link
                          href={w.wrapHref}
                          prefetch={false}
                          className={textLink("text-xs font-normal")}
                        >
                          Week {w.week} wrap <LinkArrow />
                        </Link>
                      ) : null}
                    </span>
                    {headingOnly ? null : sharedTs != null && w.matches[0].whenFull ? (
                      <LocalTime
                        ts={sharedTs}
                        variant="full"
                        initial={w.matches[0].whenFull}
                        className="block text-sm font-normal text-muted"
                      />
                    ) : (!filterTeam || (collapsed && completed === total)) && w.nightTs != null && w.nightInitial ? (
                      <LocalTime
                        ts={w.nightTs}
                        variant="date"
                        initial={w.nightInitial}
                        className="block text-sm font-normal text-muted"
                      />
                    ) : null}
                    <span className="sr-only">
                      {total
                        ? `${completed} of ${total} series complete`
                        : "No fixture · bye week"}
                    </span>
                  </span>
                  <span className="shrink-0 text-right text-xs font-normal text-muted">
                    {/* A filtered bye week has nothing to count: "0 of 0"
                        only buried the one word that matters. */}
                    {total ? (
                      <span
                        className={cn(
                          "block font-mono text-sm tabular-nums",
                          completed === total ? "text-success" : "text-fg",
                        )}
                      >
                        {completed}
                        <span className="text-muted"> of {total}</span>
                      </span>
                    ) : null}
                    {/* "Final" is the grand final's word alone — a round
                        header reading "Grand final · 0 / 1 FINAL" said it twice
                        and meant two different things. */}
                    <span className={headingOnly ? "sr-only" : "mt-0.5 block text-xs uppercase tracking-wider"}>
                      {total ? "Played" : "Bye"}
                    </span>
                  </span>
                </h3>
                {headingOnly ? null : collapsed ? (
                  // A closed week still says who won: one line per series,
                  // each opening its match. Expanding shows the full cards.
                  w.matches.length > 0 || byeRow ? (
                    <div className="border-t border-line-soft">
                      {w.matches.length > 0 ? (
                        <ul
                          aria-label={`${w.label ?? `Week ${w.week}`} results`}
                          // Lines go two and three across with the week's
                          // width, like its cards: six one-line results in
                          // a 1,200px column were mostly empty row.
                          className={cn(
                            "grid grid-cols-1 gap-px bg-line-soft",
                            w.matches.length > 1 && "@2xl:grid-cols-2",
                            threeAcross(w.matches.length) && "@5xl:grid-cols-3",
                          )}
                        >
                          {w.matches.map((m) => (
                            <li key={m.id} className="flex min-w-0 flex-wrap items-center bg-surface">
                              <ResultLine
                                match={m}
                                hideScore={sitewide || (hidden && !!m.liveStream)}
                                mine={isViewerSeries(m, viewerTeamId)}
                                teamSelected={!!filterTeam}
                                showWhen={sharedTs == null}
                              />
                              {m.liveStream && <WatchCastLink match={m} />}
                              {showsCastPlan(m, period === "cast") && <CastPlanLink match={m} compact />}
                            </li>
                          ))}
                          <GridFillers count={w.matches.length} as="li" />
                        </ul>
                      ) : null}
                      {byeRow}
                    </div>
                  ) : null
                ) : (
                  <div className="border-t border-line-soft">
                    <div
                      className={cn(
                        "grid grid-cols-1 gap-px bg-line-soft",
                        w.matches.length > 1 && "@2xl:grid-cols-2",
                        threeAcross(w.matches.length) && "@5xl:grid-cols-3",
                      )}
                    >
                      {w.matches.map((m) => (
                        <MatchRow
                          key={m.id}
                          hideScore={sitewide || (hidden && !!m.liveStream)}
                          match={m}
                          mine={isViewerSeries(m, viewerTeamId)}
                          showWhen={sharedTs == null}
                          asking={period === "cast"}
                        />
                      ))}
                      <GridFillers count={w.matches.length} />
                    </div>
                    {byeRow}
                    {needStreams > 0 ? (
                      <div className="flex flex-wrap items-center justify-between gap-x-4 border-t border-line-soft px-4 py-1 text-xs text-muted sm:px-5">
                        <span>
                          {needStreams} {needStreams === 1 ? "match needs" : "matches need"} a streamer
                        </span>
                        <button
                          type="button"
                          disabled={!interactive}
                          onClick={() => setPeriod("cast")}
                          className={textLink("min-h-11 font-semibold")}
                        >
                          Ask or volunteer <LinkArrow />
                        </button>
                      </div>
                    ) : null}
                  </div>
                )}
              </div>
            </Fragment>
          );
        })}
      </div>
    </div>
  );
}

/** Three across once wide enough, except four, which fill two rows of two. */
const threeAcross = (count: number) => count > 2 && count !== 4;

/**
 * Surface-coloured blanks for a week's last, part-filled row of cards. The
 * grid draws its hairlines as the gap colour between cards (gap-px over
 * bg-line-soft), so an empty cell showed as a grey block beside an odd
 * card. Two across from @2xl, three from @5xl, as in the grid above.
 */
function GridFillers({
  count,
  as: Tag = "div",
}: {
  count: number;
  as?: "div" | "li";
}) {
  const two = count > 1 ? count % 2 : 0;
  const three = threeAcross(count) ? (3 - (count % 3)) % 3 : 0;
  return Array.from({ length: Math.max(two, three) }, (_, i) => (
    <Tag
      key={i}
      aria-hidden
      className={cn(
        "hidden bg-surface",
        i < two && "@2xl:block",
        i < three ? "@5xl:block" : "@5xl:hidden",
      )}
    />
  ));
}

/** URL flag that keeps the regular-season fold open across a match visit. */
const FOLD_PARAM = "results";

/**
 * Finished history during the playoffs (the regular season, a settled
 * tiebreaker): one section that starts closed, so the bracket and the
 * standings stay within reach instead of sitting either side of every
 * finished result. It opens by itself when the URL shows the reader was
 * already inside it (a team picked or a week opened, for the regular season;
 * a return from one of its matches) or points straight at it, as the home
 * page's "Full schedule" links do.
 */
export function ScheduleFold({
  id,
  title,
  description,
  rememberParam = FOLD_PARAM,
  openOnFilter = true,
  children,
}: {
  id: string;
  title: string;
  description?: string;
  /** URL flag that keeps this fold open across a match visit. */
  rememberParam?: string;
  /** Also open when a team filter or opened week is in the URL. */
  openOnFilter?: boolean;
  children: ReactNode;
}) {
  const params = useSearchParams();
  const [initiallyOpen] = useState(
    () =>
      (openOnFilter && (params.has("team") || params.has("weeks") || params.has("week"))) ||
      params.get(rememberParam) === "open",
  );
  const fold = useRef<HTMLDetailsElement>(null);
  // The id names this section ("#fixtures", "#tiebreakers"), so arriving at
  // it (or jumping to it later) opens it. Read after mount: the server never
  // sees the hash.
  useEffect(() => {
    const openIfTargeted = () => {
      if (window.location.hash === `#${id}` && fold.current)
        fold.current.open = true;
    };
    openIfTargeted();
    window.addEventListener("hashchange", openIfTargeted);
    return () => window.removeEventListener("hashchange", openIfTargeted);
  }, [id]);
  return (
    <details
      ref={fold}
      id={id}
      open={initiallyOpen}
      onToggle={(event) => {
        const url = new URL(window.location.href);
        if (event.currentTarget.open)
          url.searchParams.set(rememberParam, "open");
        else url.searchParams.delete(rememberParam);
        window.history.replaceState(
          null,
          "",
          url.pathname + url.search + url.hash,
        );
      }}
      className="group scroll-mt-24 rounded-xl border border-line bg-surface/40 open:bg-surface/60"
    >
      <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 rounded-xl px-4 py-3 transition-colors hover:bg-surface-2/50 focus-visible:outline-2 focus-visible:outline-accent [&::-webkit-details-marker]:hidden">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold leading-snug">{title}</h2>
          {description ? (
            <p className="mt-0.5 text-xs text-muted">{description}</p>
          ) : null}
        </div>
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          className="h-5 w-5 shrink-0 text-muted transition-transform group-open:rotate-180"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </summary>
      <div className="border-t border-line-soft p-3 sm:p-4">{children}</div>
    </details>
  );
}

function WeekProgress({
  completed,
  total,
  current,
}: {
  completed: number;
  total: number;
  current: boolean;
}) {
  const circumference = 2 * Math.PI * 16;
  const ratio = total > 0 ? Math.min(1, completed / total) : 0;
  return (
    <span
      className="relative flex size-8 shrink-0 items-center justify-center sm:size-11"
      aria-hidden
    >
      <svg
        viewBox="0 0 40 40"
        className={cn(
          "absolute inset-0 h-full w-full -rotate-90",
          ratio === 1 ? "text-success" : current ? "text-accent" : "text-info",
        )}
      >
        <circle
          cx="20"
          cy="20"
          r="16"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          className="text-line"
        />
        <circle
          cx="20"
          cy="20"
          r="16"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - ratio)}
        />
      </svg>
      {ratio === 1 ? (
        <svg viewBox="0 0 16 16" fill="none" className="h-4 w-4 text-success">
          <path
            d="m3.5 8 3 3 6-6"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      ) : (
        <span
          className={cn(
            "h-1.5 w-1.5 rounded-full",
            current ? "bg-accent" : "bg-line",
          )}
        />
      )}
    </span>
  );
}

function isViewerSeries(m: MatchView, viewerTeamId: string | undefined) {
  return (
    !!viewerTeamId &&
    (m.homeTeamId === viewerTeamId || m.awayTeamId === viewerTeamId)
  );
}

/**
 * One series on one line: a closed week at a glance. A finished week shows
 * who won; a week still to come shows who plays whom (and a kickoff of its
 * own, when the week's header can't state one for everybody).
 */
function ResultLine({
  match: m,
  hideScore,
  mine,
  teamSelected,
  showWhen,
}: {
  match: MatchView;
  hideScore: boolean;
  mine: boolean;
  teamSelected: boolean;
  showWhen: boolean;
}) {
  const scored = !hideScore && (m.done || m.live || m.unfinished);
  const outcome = !hideScore && teamSelected && m.done ? (m.homeWin ? "Win" : m.awayWin ? "Loss" : "Draw") : null;
  const name = (winner: boolean) =>
    !hideScore && m.done ? (winner ? "font-semibold text-fg" : "text-muted") : "text-fg";
  return (
    <Link
      href={`/matches/${m.id}`}
      prefetch={false}
      className={cn(
        "grid min-h-11 min-w-0 flex-1 basis-56 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-x-3 px-4 py-2 text-sm transition-colors hover:bg-surface-2/60 sm:px-5",
        mine && "bg-accent/[0.05] shadow-[inset_2px_0_0_var(--color-accent)]",
      )}
    >
      <span
        className={cn("text-right [overflow-wrap:anywhere]", name(m.homeWin))}
      >
        {m.playoffLabel ? <span className="block text-xs font-normal text-muted">{m.playoffLabel}</span> : null}
        {mine ? <span className="sr-only">Your match: </span> : null}
        {m.homeName}
      </span>{" "}
      <span
        className={cn(
          "whitespace-nowrap text-center font-mono tabular-nums",
          scored && "min-w-11 rounded-md bg-surface-2 px-1.5 py-1 font-semibold",
          m.live ? "text-danger-soft" : m.done ? "text-fg" : "text-muted",
        )}
      >
        {outcome && (
          <span className={cn("block font-sans text-xs", m.homeWin ? "text-success" : m.awayWin ? "text-danger-soft" : "text-accent")}>
            {outcome}
          </span>
        )}
        {m.live ? <span className="block font-sans text-xs">Live</span> : null}
        {m.unfinished ? <span className="block font-sans text-xs">Unfinished</span> : null}
        {scored ? `${m.homeScore}–${m.awayScore}` : "vs"}
        {!hideScore && m.done && m.forfeit ? (
          <span
            aria-hidden
            title="Forfeit: this score was ruled, not played"
            className="ml-1 font-sans text-xs font-semibold text-muted"
          >
            F
          </span>
        ) : null}
        {!scored && showWhen && m.whenTs != null && m.whenFull ? (
          <LocalTime
            ts={m.whenTs}
            variant="short"
            initial={m.whenShort ?? m.whenFull}
            className="block font-sans text-[11px] text-muted"
          />
        ) : null}
      </span>{" "}
      <span className={cn("[overflow-wrap:anywhere]", name(m.awayWin))}>
        {m.awayName}
        {!hideScore && m.done && m.forfeit ? (
          <span className="sr-only"> (forfeit)</span>
        ) : null}
      </span>
    </Link>
  );
}

function RsvpBadge({ side }: { side: RsvpSide }) {
  const waiting = Math.max(0, side.expected - side.confirmed - side.out);
  const spoken = `${side.confirmed} of ${side.expected} confirmed${side.out > 0 ? `, ${side.out} unavailable` : ""}${waiting > 0 ? `, ${waiting} waiting` : ""}`;
  return (
    <span
      role="img"
      aria-label={spoken}
      title={spoken}
      // Hidden on phones — the row needs the width for team names; the
      // same RSVP detail lives one tap away on the match page.
      className={cn(
        "hidden whitespace-nowrap font-mono text-[11px] tabular-nums sm:inline",
        side.confirmed >= side.expected && side.out === 0
          ? "text-success"
          : side.out > 0
            ? "text-danger"
            : "text-accent",
      )}
    >
      <span aria-hidden>
        {side.confirmed}/{side.expected} in
      </span>
      {side.out > 0 ? (
        <span aria-hidden className="text-danger">
          {" "}
          ✗{side.out}
        </span>
      ) : null}
    </span>
  );
}

/** Keep the cast action separate from the whole-card link and from any
 * verified stream. Upcoming weeks still offer it when collapsed. */
const needsStreamer = (m: MatchView) => !m.liveStream && m.castPlan?.count === 0;

/** A fixture shows its plan. One with no plan leaves the asking to the
 * week's own line, unless the page is filtered to exactly those. */
const showsCastPlan = (m: MatchView, asking: boolean) =>
  !!m.castPlan && (asking || !needsStreamer(m) || !!m.castPlan.backup);

function CastPlanLink({ match: m, compact = false }: { match: MatchView; compact?: boolean }) {
  const plan = m.castPlan;
  const [open, setOpen] = useState(false);
  if (!plan) return null;
  const label = (
    <>
      {plan.count ? (
        <span className="inline-flex min-w-0 max-w-full items-center gap-1">
          <span className="shrink-0">Planned cast · </span>
          <span className={cn("truncate", compact ? "max-w-20" : "max-w-32")}>{plan.caster}</span>
          {plan.count > 1 && <span className="shrink-0">+{plan.count - 1}</span>}
        </span>
      ) : <span>{m.liveStream ? "Broadcast plans" : "Ask for a stream"}</span>}
      {plan.backup && (
        <span className="inline-flex min-w-0 max-w-full items-center gap-1">
          <span className="shrink-0">{plan.count ? "Backup" : "Backup only"} · </span>
          <span className={cn("truncate", compact ? "max-w-20" : "max-w-32")}>{plan.backup}</span>
          {plan.backupCount && plan.backupCount > 1 && <span className="shrink-0">+{plan.backupCount - 1}</span>}
        </span>
      )}
      {plan.interested > 0 && <span className="font-normal text-muted"> {plan.interested} interested</span>}
      <span className="sr-only"> ({m.homeName} vs {m.awayName})</span>
    </>
  );
  const style = textLink(cn(
    "relative z-10 my-0 inline-flex min-h-11 min-w-0 max-w-full items-center gap-x-1.5 text-xs font-semibold",
    compact ? "ml-auto flex-col justify-center px-3" : "flex-wrap px-1",
  ));
  if (!plan.controls) return (
    <Link href={`/matches/${encodeURIComponent(m.id)}#cast-plans`} className={style}>
      {label}
    </Link>
  );
  return (
    <>
      <button type="button" data-broadcast-toggle={m.id} className={style} aria-expanded={open} onClick={() => setOpen(!open)}>
        {label}
        <span aria-hidden className="text-muted">{open ? "−" : "+"}</span>
      </button>
      {open && (
        <div data-schedule-broadcast={m.id} className={cn(
          "relative z-10 min-w-0 basis-full border-t border-line-soft py-2 text-fg",
          compact && "px-3",
        )}>
          <ViewerActions {...plan.controls} live={!!m.liveStream} expanded />
        </div>
      )}
    </>
  );
}

function WatchCastLink({ match: m }: { match: MatchView }) {
  if (!m.liveStream) return null;
  return (
    <WatchLink href={m.liveStream.href}
      className={textLink("relative z-10 my-0 inline-flex min-h-11 max-w-full items-center px-2 text-xs font-semibold text-danger-soft [overflow-wrap:anywhere]")}>
      Watch live · {m.liveStream.name}{m.liveStream.more ? ` +${m.liveStream.more}` : ""}
      <span className="sr-only"> ({m.homeName} vs {m.awayName})</span>
    </WatchLink>
  );
}

function MatchRow({
  match: m,
  hideScore,
  mine,
  showWhen,
  asking,
}: {
  match: MatchView;
  hideScore: boolean;
  /** The reader's own series: marked, and listed first by the caller. */
  mine: boolean;
  /** False when the week's header already states this kickoff. */
  showWhen: boolean;
  /** The page is filtered to matches without a streamer. */
  asking: boolean;
}) {
  const fullTime = useLocalTimeText(m.whenTs ?? 0, "full", m.whenFull ?? "");
  const status = m.done
    ? hideScore ? "Final" : m.forfeit
      ? "Forfeit"
      : "Final score"
    : m.live
      ? "Live"
      : m.unfinished
        ? "Unfinished"
        : m.reportResult
          ? "Result needed"
          : m.awaitingResult
            ? "Awaiting result"
            : m.whenTs != null
              ? "Upcoming"
              : "Time TBD";
  // Live is danger-soft, the token for danger TEXT on a danger tint
  // (globals.css): plain danger at this 12px size sits at the AA line on
  // the live card's tint and under it once the card is hovered.
  const statusColor = m.live
    ? "text-danger-soft"
    : m.done
      ? "text-success"
      : m.awaitingResult || m.unfinished || m.whenTs == null
        ? "text-accent"
        : "text-info";
  const sides = [
    {
      id: m.homeTeamId,
      name: m.homeName,
      logoUrl: m.homeLogoUrl,
      rank: m.homeRank,
      score: m.homeScore,
      winner: m.homeWin,
      rsvp: m.rsvp?.home,
      paths: m.playoffPaths?.home,
      settled: m.playoffSettled?.home,
    },
    {
      id: m.awayTeamId,
      name: m.awayName,
      logoUrl: m.awayLogoUrl,
      rank: m.awayRank,
      score: m.awayScore,
      winner: m.awayWin,
      rsvp: m.rsvp?.away,
      paths: m.playoffPaths?.away,
      settled: m.playoffSettled?.away,
    },
  ];
  // An ordinary upcoming fixture needs no status line: "UPCOMING" on every
  // card of every week was the list's default state said thirty times. The
  // label shows for anything a reader should notice (live, final, awaited,
  // no time yet) and always stays in the card's accessible name.
  const showStatus = status !== "Upcoming";
  const showTop =
    showStatus || mine || m.isFinalPhase || !!m.playoffLabel || !!m.groupLabel || m.forfeit;
  // The kickoff is the card's own only when the week's header can't state
  // one for everybody (a moved series, a single filtered fixture).
  const ownWhen = showWhen && m.whenFull != null && m.whenTs != null;
  const kickoffUnset = !m.done && m.whenTs == null;
  const showFoot =
    ownWhen ||
    kickoffUnset ||
    !!m.reschedulePending ||
    !!m.reportResult ||
    showsCastPlan(m, asking) ||
    !!m.liveStream;
  // The whole card opens the match page: its one link stretches an overlay
  // (::after) across the card, so every tap on the card lands there, and
  // screen readers hear one short, match-specific link per card instead of
  // two team links and an anonymous "details" (team pages stay a tap away
  // from the standings and the match page). The link shows as an arrow
  // beside the teams; "Match page" is its spoken name. A control with its
  // own label, like the reschedule chip, sits above the overlay (relative
  // z-10).
  return (
    <article
      aria-label={`${m.homeName} vs ${m.awayName} · ${status}`}
      className={cn(
        "relative flex min-w-0 flex-col bg-surface transition-colors hover:bg-surface-2/60",
        // The live tint is a background IMAGE over bg-surface. As a second
        // background colour, cn (tailwind-merge) dropped bg-surface and the
        // card showed the grid's gap colour through the translucent tint.
        m.live && "bg-linear-to-b from-danger/[0.04] to-danger/[0.04]",
        mine && !m.live && "bg-linear-to-b from-accent/[0.05] to-accent/[0.05]",
        mine && "shadow-[inset_2px_0_0_var(--color-accent)]",
      )}
    >
      {showTop ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 pt-2.5 sm:px-5">
          {mine ? (
            <span className="text-xs font-semibold uppercase tracking-[0.12em] text-accent">
              Your match
            </span>
          ) : null}
          {showStatus ? (
            <span
              role={m.live ? "img" : undefined}
              aria-label={
                m.live
                  ? hideScore ? "Live" : `Live — series at ${m.homeScore}–${m.awayScore}`
                  : undefined
              }
              title={
                !hideScore && m.forfeit
                  ? "Forfeit — this score was ruled, not played"
                  : undefined
              }
              className={cn(
                "inline-flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.12em]",
                statusColor,
              )}
            >
              <span
                aria-hidden
                className={cn(
                  "h-1.5 w-1.5 rounded-full bg-current",
                  m.live && "animate-pulse motion-reduce:animate-none",
                )}
              />
              {status}
            </span>
          ) : null}
          {m.isFinalPhase ? (
            <Badge tone="accent" className="ml-auto">
              {m.playoffLabel ?? "Grand final"}
            </Badge>
          ) : m.playoffLabel ? (
            <span className="ml-auto text-xs font-medium text-muted">{m.playoffLabel}</span>
          ) : null}
          {m.groupLabel ? (
            <span className="ml-auto rounded-md bg-surface-2 px-2 py-0.5 text-xs font-medium text-muted">{m.groupLabel}</span>
          ) : null}
          {!hideScore && m.forfeit ? (
            <span
              className={cn("text-xs text-muted", !m.groupLabel && "ml-auto")}
            >
              Ruled result
            </span>
          ) : null}
        </div>
      ) : null}
      <div className="flex min-w-0 flex-1 items-center">
        <div className="min-w-0 flex-1 space-y-1 py-2 pl-2 sm:pl-4">
          {sides.map((side) => (
            <div
              key={side.id}
              className={cn(
                "flex min-w-0 items-start gap-2.5 rounded-lg border border-transparent px-1.5 py-1",
                !hideScore && m.done && side.winner && "border-success/10 bg-success/[0.05]",
              )}
            >
              {!m.done && side.rank != null ? (
                <span
                  className="min-w-5 shrink-0 pt-1.5 text-center text-xs font-semibold tabular-nums text-muted"
                  title={`Current ${m.groupLabel ?? "league"} rank`}
                >
                  <span className="sr-only">Current rank </span>#{side.rank}
                </span>
              ) : null}
              <TeamCrest
                name={side.name}
                seed={side.id}
                logoUrl={side.logoUrl}
                size={32}
                className="rounded-lg"
              />
              <div className="min-w-0 flex-1">
                <span
                  className={cn(
                    "flex min-h-7 min-w-0 items-center py-0.5 text-[15px] leading-tight [overflow-wrap:anywhere]",
                    !hideScore && m.done
                      ? side.winner
                        ? "font-semibold text-fg"
                        : "text-muted"
                      : "font-semibold text-fg",
                  )}
                >
                  {side.name}
                </span>
                {!hideScore && side.settled ? (
                  <p
                    className={cn(
                      "pb-0.5 text-xs font-medium leading-snug",
                      side.settled.tone === "success"
                        ? "text-success"
                        : side.settled.tone === "accent"
                          ? "text-accent"
                          : "text-muted",
                    )}
                  >
                    {side.settled.text}
                  </p>
                ) : !hideScore && side.paths && side.paths.length > 0 ? (
                  // The outcomes flow as one wrapping line of pairs instead
                  // of a row each: three rows per side made a two-team card
                  // about 350px tall on a phone.
                  <dl className="flex flex-wrap gap-x-3 gap-y-0.5 pb-0.5 text-xs leading-snug">
                    {side.paths.map((path) => (
                      <div key={path.key} className="flex min-w-0 gap-1">
                        <dt className="shrink-0 font-medium text-accent">
                          {path.label}
                        </dt>
                        <dd className="min-w-0 text-muted [overflow-wrap:anywhere]">
                          {path.description}
                        </dd>
                      </div>
                    ))}
                  </dl>
                ) : null}
              </div>
              {side.rsvp ? <RsvpBadge side={side.rsvp} /> : null}
              {!hideScore && (m.done || m.live || m.unfinished) ? (
                <span
                  className={cn(
                    "ml-1 w-7 shrink-0 text-center font-display text-2xl tabular-nums",
                    m.live
                      ? "text-danger"
                      : m.done && side.winner
                        ? "text-fg"
                        : "text-muted",
                  )}
                >
                  {side.score}
                </span>
              ) : null}
            </div>
          ))}
        </div>
        <Link
          href={`/matches/${m.id}`}
          prefetch={false}
          className="flex w-10 shrink-0 items-center justify-center self-stretch text-sm text-muted focus-visible:outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-info/60"
        >
          <span className="sr-only">
            Match page: {m.homeName} vs {m.awayName}
          </span>
          <span aria-hidden>→</span>
        </Link>
      </div>
      {showFoot ? (
        <div className="flex flex-wrap items-center gap-x-2 border-t border-line-soft px-4 sm:px-5">
          <span
            className="mr-auto flex min-h-9 items-center text-[11px] text-muted"
            title={m.whenTs != null ? fullTime : undefined}
          >
            {ownWhen ? (
              <LocalTime
                ts={m.whenTs!}
                variant="short"
                initial={m.whenShort ?? m.whenFull!}
              />
            ) : kickoffUnset ? (
              <span className="text-accent">Kickoff not set</span>
            ) : null}
          </span>
          {m.reschedulePending ? (
            <RescheduleChip matchId={m.id} pending={m.reschedulePending} />
          ) : null}
          {m.reportResult ? (
            <Link
              href={matchAnchorPath(m.id, MATCH_ANCHOR.report)}
              className="relative z-10 inline-flex min-h-11 shrink-0 items-center rounded px-1 text-xs font-semibold text-accent hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/60"
            >
              Report result
              <span className="sr-only">
                : {m.homeName} vs {m.awayName}
              </span>
              <span aria-hidden>&nbsp;→</span>
            </Link>
          ) : null}
          {showsCastPlan(m, asking) && <CastPlanLink match={m} />}
          {m.liveStream && <WatchCastLink match={m} />}
        </div>
      ) : null}
      {m.standins.length > 0 ? (
        <div className="space-y-1 border-t border-line-soft px-4 py-2 sm:px-5">
          {m.standins.map((line) => (
            <div
              key={line}
              className="text-xs text-muted [overflow-wrap:anywhere]"
            >
              <span className="mr-1.5 text-info" aria-hidden>
                ↔
              </span>
              {line}
            </div>
          ))}
        </div>
      ) : null}
    </article>
  );
}

/**
 * The ⏳ pending-reschedule chip. Its tooltip carries the proposed time, which
 * must read in the viewer's timezone — the hook reformats the epoch client-side
 * (attributes can't hold a <LocalTime> element).
 */
function RescheduleChip({
  matchId,
  pending,
}: {
  matchId: string;
  pending: NonNullable<MatchView["reschedulePending"]>;
}) {
  const when = useLocalTimeText(
    pending.ts ?? 0,
    "full",
    pending.initial ?? "?",
  );
  const label =
    (pending.optionCount ?? 1) > 1
      ? `${pending.by} offered ${pending.optionCount} new times, the earliest ${pending.ts ? when : "soon"}`
      : `${pending.by} proposes ${pending.ts ? when : "a new time"}`;
  return (
    <Link
      href={`/matches/${matchId}`}
      prefetch={false}
      aria-label={`Time change proposed — ${label}. Open the match page to answer the ready check.`}
      title={`Time change proposed: ${label}`}
      className="relative z-10 inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center rounded text-xs text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/60"
    >
      <span aria-hidden>⏳</span>
    </Link>
  );
}
