"use client";

import { useSearchParams } from "next/navigation";
import type { ReactNode } from "react";
import Link from "@/components/app-link";
import { Countdown } from "@/components/countdown";
import { LocalTime } from "@/components/local-time";
import { SiteResult } from "@/components/tv-spoilers";
import { Card, CardBody, CardHeader, LinkArrow, textLink } from "@/components/ui";
import type { WeekSeriesState } from "@/lib/home-slate";
import type { SeriesUpset } from "@/lib/upsets";
import { weekWrapPath } from "@/lib/week-wrap";
import { cn } from "@/lib/utils";
import { LiveChip } from "./live-chip";
import { Matchup, SeriesScore } from "@/components/matchup";
import { UpsetChip, recentResultSpoken } from "./week-highlights";

type Kickoff = { ts: number; text: string };

/** One series as the browser needs it: ids and scores, names looked up. */
type WeekSeries = {
  id: string;
  homeId: string;
  awayId: string;
  homeScore: number;
  awayScore: number;
  winnerId: string | null;
  state: WeekSeriesState;
  forfeit: boolean;
  kickoff: Kickoff | null;
  upset?: SeriesUpset;
};

type WeekData = {
  week: number;
  total: number;
  completed: number;
  tiebreaker: boolean;
  /** One kickoff the whole week shares, printed once in the header. */
  kickoff: Kickoff | null;
  series: WeekSeries[];
};

type Teams = Record<string, { name: string; logoUrl: string | null }>;

/**
 * Home's one card for the season's weeks. It opens on the week being played,
 * with its check-ins and picks (`children`); the numbered buttons show any
 * other week's results or fixtures in place. It replaced four lists of the
 * same matches: This week, Recent results, Coming up and the hero's week
 * strip. The open week stays mounted, so a half-made pick survives a look at
 * last week, and `?week=` keeps the choice on the way back from a match.
 */
export function WeekCard({
  weeks,
  focus,
  focusTitle,
  teams,
  seasonId,
  streamLink,
  night,
  children,
}: {
  weeks: WeekData[];
  focus: number;
  focusTitle: string;
  teams: Teams;
  seasonId: string;
  /** The studio link for someone who streams. */
  streamLink?: ReactNode;
  /**
   * Set while tonight's board is the focus week's panel: how its series stand
   * ("2 live · 3 to come"). The board leads, edge to edge, and the week
   * buttons go under it.
   */
  night?: string;
  /** The focus week's open series. Its own rows in `weeks` leave them out. */
  children: ReactNode;
}) {
  const asked = Number(useSearchParams().get("week"));
  const shown = weeks.find((w) => w.week === asked) ?? weeks.find((w) => w.week === focus);
  if (!shown) return null;
  const current = shown.week === focus;
  function pick(week: number) {
    const url = new URL(window.location.href);
    if (week === focus) url.searchParams.delete("week");
    else url.searchParams.set("week", String(week));
    window.history.replaceState(null, "", url);
  }
  const played = shown.completed === shown.total;
  const onNight = current && !!night;
  const weekButtons = weeks.length > 1 ? (
    <div role="group" aria-label="Choose a week"
      className={cn("grid gap-1.5 border-line-soft px-3 pb-3 pt-3 [grid-template-columns:repeat(auto-fit,minmax(2.75rem,1fr))] sm:px-4", night ? "border-t" : "border-b")}>
      {weeks.map(({ week, total, completed }) => {
        const active = week === shown.week;
        return (
          <button
            key={week}
            type="button"
            aria-pressed={active}
            aria-label={`Week ${week}: ${completed} of ${total} series final${week === focus ? ", current week" : ""}`}
            onClick={() => pick(week)}
            className={cn(
              "flex min-h-11 min-w-0 flex-col items-center justify-center gap-1.5 rounded-md border px-1.5 transition-colors hover:border-accent/80 hover:text-accent",
              active ? "border-accent/55 bg-accent/15 text-accent" : "border-line bg-surface text-fg",
            )}
          >
            <span aria-hidden className="text-xs font-semibold tabular-nums">
              {weeks.length <= 4 ? "Week " : "W"}{week}
            </span>
            <span aria-hidden className="h-1 w-full overflow-hidden rounded-full bg-line">
              <span className={cn("block h-full rounded-full", active ? "bg-accent" : "bg-teal-300")}
                style={{ width: `${(100 * completed) / total}%` }} />
            </span>
          </button>
        );
      })}
    </div>
  ) : null;
  return (
    <Card id="this-week" className={cn("min-w-0 scroll-mt-20 overflow-hidden", onNight && "border-accent/50")}>
      <CardHeader
        headingLevel={2}
        focusableHeading
        prominent
        title={current ? focusTitle : `${shown.tiebreaker ? "Tiebreaker week · " : ""}Week ${shown.week}`}
        subtitle={
          onNight ? night : played ? "All results in" : shown.kickoff ? (
            <>
              <LocalTime ts={shown.kickoff.ts} variant="full" initial={shown.kickoff.text} />
              <Countdown targetMs={shown.kickoff.ts} />
            </>
          ) : `${shown.completed} of ${shown.total} series final`
        }
        action={
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            {streamLink}
            {/* The schedule opens on the week being read here. */}
            <Link href={current ? "/schedule#fixtures" : `/schedule?week=${shown.week}&team=all#fixtures`} className={textLink("text-sm")}>
              Full schedule <LinkArrow />
            </Link>
          </div>
        }
      />
      {night ? null : weekButtons}
      <CardBody className={cn("@container", onNight ? "p-0" : "space-y-3 p-3 sm:p-4")}>
        <div hidden={!current} className="empty:hidden">{children}</div>
        {shown.series.length > 0 ? (
          <ul aria-label={`Week ${shown.week} series`} className={cn("grid gap-3", onNight && "border-t border-line-soft p-3 sm:p-4", shown.series.length > 1 && "@2xl:grid-cols-2")}>
            {shown.series.map((series) => (
              <li key={series.id} className="min-w-0 @2xl:last:odd:col-span-2">
                <SeriesRow series={series} teams={teams} ownTime={!shown.kickoff} />
              </li>
            ))}
          </ul>
        ) : null}
        {played && !shown.tiebreaker ? (
          <Link href={weekWrapPath(seasonId, shown.week)} className={textLink("inline-flex min-h-11 items-center text-sm")}>
            Week {shown.week} wrap <LinkArrow />
          </Link>
        ) : null}
      </CardBody>
      {night ? weekButtons : null}
    </Card>
  );
}

const STATE_LABEL = { final: null, unfinished: "Unfinished", late: "Awaiting result", open: null, live: null } as const;

/** One series as a tile: the two sides either side of the score. */
function SeriesRow({ series: m, teams, ownTime }: { series: WeekSeries; teams: Teams; ownTime: boolean }) {
  const name = (id: string) => teams[id]?.name ?? "?";
  const side = (id: string) => ({ id, name: name(id), logoUrl: teams[id]?.logoUrl });
  const result = m.state !== "final" ? null
    : m.winnerId === m.homeId ? "home" as const : m.winnerId === m.awayId ? "away" as const : "draw" as const;
  const vs = <span className="font-display text-lg text-muted">vs</span>;
  const scored = m.state === "final" || m.state === "live" || m.state === "unfinished";
  const label = m.state === "final" && m.forfeit ? "Forfeit" : STATE_LABEL[m.state];
  const top = label || m.state === "live" || (ownTime && m.state === "open") || m.upset;
  return (
    <Link
      href={`/matches/${m.id}`}
      className={cn(
        "flex h-full min-w-0 flex-col justify-center rounded-xl border bg-surface-2/40 px-3 py-3 text-sm transition-colors hover:border-info/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60",
        m.state === "live" ? "border-danger/45" : "border-line",
      )}
    >
      {top ? (
        <span className="mb-2 flex min-h-5 flex-wrap items-center justify-center gap-x-2 gap-y-0.5 text-xs text-muted">
          {m.state === "live" ? <LiveChip home={m.homeScore} away={m.awayScore} /> : null}
          {m.state === "final" ? <SiteResult>{label}</SiteResult> : label}
          {ownTime && m.state === "open" ? (
            m.kickoff ? <LocalTime ts={m.kickoff.ts} variant="full" initial={m.kickoff.text} /> : "Kickoff time not set"
          ) : null}
          {m.upset ? <SiteResult><UpsetChip upset={m.upset} /></SiteResult> : null}
        </span>
      ) : null}
      {scored ? (
        <SiteResult fallback={<Matchup layout="compact" home={side(m.homeId)} away={side(m.awayId)}>{vs}</Matchup>}>
          <Matchup layout="compact" home={side(m.homeId)} away={side(m.awayId)} result={result}>
            <SeriesScore home={m.homeScore} away={m.awayScore} result={result} live={m.state === "live"} className="text-2xl" />
          </Matchup>
        </SiteResult>
      ) : (
        <Matchup layout="compact" home={side(m.homeId)} away={side(m.awayId)}>{vs}</Matchup>
      )}
      <span className="sr-only">
        {m.state === "final" ? (
          <SiteResult fallback="Match details">
            {recentResultSpoken(m.winnerId ? name(m.winnerId) : null, !!m.upset)}
          </SiteResult>
        ) : "Match details"}
      </span>
    </Link>
  );
}
