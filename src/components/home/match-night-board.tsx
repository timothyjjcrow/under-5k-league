import type { Match } from "@prisma/client";
import type { ReactNode } from "react";
import Link from "@/components/app-link";
import { LocalTime } from "@/components/local-time";
import { PickemDeadlineRefresh } from "@/components/pickem-deadline-refresh";
import { SiteResult } from "@/components/tv-spoilers";
import { LinkArrow, TeamCrest, textLink } from "@/components/ui";
import { WatchLink } from "@/components/watch-link";
import {
  boardShown,
  boardState,
  currentGame,
  orderBoard,
  type BoardState,
} from "@/lib/match-night-board";
import type { MatchStream } from "@/lib/match-stream";
import { formatLeagueMatchTime } from "@/lib/match-time";
import { standinHubPath, standinOfferPath } from "@/lib/standin-offer";
import type { StandinBoardSummaryNeed } from "@/lib/standin-offer-service";
import { tvPath } from "@/lib/tv-discovery";
import { MAX_SCREENS, multiviewPath, screenId } from "@/lib/tv-selection";
import type { SeriesUpset } from "@/lib/upsets";
import { cn } from "@/lib/utils";
import { LiveChip } from "./live-chip";
import { UpsetChip, recentResultSpoken } from "./week-highlights";

type Side = { id: string; name: string; logoUrl: string | null };
type Row = {
  match: Match;
  state: BoardState;
  mine: boolean;
  home: Side;
  away: Side;
  streams: MatchStream[];
  needs: StandinBoardSummaryNeed[];
};

/**
 * Tonight's series in one list, at the top of the Week card from an hour
 * before the first kickoff until the last result (`matchNight`): each with
 * its score, its stream, who hosts and whether it still needs a standin.
 *
 * Nothing here polls. The site's one heartbeat (`ResultSyncPing`, every 30
 * seconds on a match night) re-renders the page when a result or a stream
 * changes, so scores move by themselves. A kickoff changes nothing it can
 * see, so the next one re-renders the page on a timer.
 */
export function MatchNightBoard({
  matches,
  nowMs,
  roundOf,
  side,
  viewerTeamId,
  streams,
  needs,
  checkin,
  stake,
  pick,
  upsets,
}: {
  matches: Match[];
  nowMs: number;
  /** The row's own round, when the night's series don't share the title's. */
  roundOf: (match: Match) => string | null;
  side: (teamId: string) => Side;
  viewerTeamId?: string;
  streams: readonly MatchStream[];
  needs: readonly StandinBoardSummaryNeed[];
  checkin: (matchId: string, teamId: string) => ReactNode;
  stake: (matchId: string, teamId: string) => ReactNode;
  /** The viewer's pick: buttons until kickoff, then what they picked. */
  pick: (match: Match) => ReactNode;
  upsets: ReadonlyMap<string, SeriesUpset>;
}) {
  const rows = orderBoard(
    matches.map((match): Row => {
      const live = streams.filter((s) => s.match.id === match.id);
      return {
        match,
        state: boardState(match, live.length > 0, nowMs),
        mine: !!viewerTeamId &&
          (match.homeTeamId === viewerTeamId || match.awayTeamId === viewerTeamId),
        home: side(match.homeTeamId),
        away: side(match.awayTeamId),
        streams: live,
        needs: needs.filter((n) => n.matchId === match.id),
      };
    }),
  );
  const shown = boardShown(rows);
  const nextKickoff = matches
    .map((m) => m.scheduledAt!.getTime())
    .find((at) => at > nowMs);
  // Two columns on a wide card, except finals: one line each, full width.
  const list = (part: Row[]) =>
    part
      .reduce<Row[][]>((runs, row) => {
        const run = runs.at(-1);
        if (run && (run[0].state === "final") === (row.state === "final")) run.push(row);
        else runs.push([row]);
        return runs;
      }, [])
      .map((run) => (
        <ul
          key={run[0].match.id}
          className={cn(
            "grid gap-px border-t border-line-soft bg-line-soft first-of-type:border-t-0",
            run[0].state !== "final" &&
              "@2xl:grid-cols-2 @2xl:[&>li:last-child:nth-child(odd)]:col-span-2",
          )}
        >
          {run.map((row) => (
            <BoardRow
              key={row.match.id}
              row={row}
              round={roundOf(row.match)}
              upset={upsets.get(row.match.id)}
              viewerTeamId={viewerTeamId}
              checkin={checkin}
              stake={stake}
              pick={pick}
            />
          ))}
        </ul>
      ));
  return (
    <div data-match-night>
      {nextKickoff ? <NightRefresh atMs={nextKickoff} nowMs={nowMs} /> : null}
      {list(rows.slice(0, shown))}
      {rows.length > shown ? (
        <details className="group/more border-t border-line-soft">
          <summary className="flex min-h-11 cursor-pointer list-none items-center px-4 text-sm font-medium text-info hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60 [&::-webkit-details-marker]:hidden">
            <span className="group-open/more:hidden">Show {rows.length - shown} more</span>
            <span className="hidden group-open/more:inline">Show fewer</span>
          </summary>
          {list(rows.slice(shown))}
        </details>
      ) : null}
    </div>
  );
}

/**
 * Re-render an open page at a moment nothing else would tell it about.
 * Spread over 20 seconds by when each page was rendered: every open copy of
 * Home asks at once otherwise, on the box's one CPU.
 */
export function NightRefresh({ atMs, nowMs }: { atMs: number; nowMs: number }) {
  return <PickemDeadlineRefresh targetMs={atMs + (nowMs % 20_000)} />;
}

function BoardRow({
  row,
  round,
  upset,
  viewerTeamId,
  checkin,
  stake,
  pick,
}: {
  row: Row;
  round: string | null;
  upset?: SeriesUpset;
  viewerTeamId?: string;
  checkin: (matchId: string, teamId: string) => ReactNode;
  stake: (matchId: string, teamId: string) => ReactNode;
  pick: (match: Match) => ReactNode;
}) {
  const { match: m, state, mine, home, away, streams } = row;
  const kickoff = m.scheduledAt!;
  const time = (
    <LocalTime ts={kickoff.getTime()} variant="time" initial={formatLeagueMatchTime(kickoff, "time")} />
  );
  const yours = mine ? <span className="font-semibold text-accent">Your match</span> : null;
  if (state === "final") {
    const winner = [home, away].find((side) => side.id === m.winnerTeamId)?.name ?? null;
    const name = (side: Side) => (
      <span className={cn("[overflow-wrap:anywhere]", m.winnerTeamId === side.id && "font-semibold")}>{side.name}</span>
    );
    return (
      <li className="flex min-w-0 flex-wrap items-center gap-x-3 bg-surface px-4 py-2 text-sm" data-board-state={state}>
        <span className="flex shrink-0 flex-wrap gap-x-2 text-xs text-muted">
          <span>{m.forfeit ? <SiteResult fallback="Final">Forfeit</SiteResult> : "Final"}</span>
          {yours}
          {round}
          {upset ? <SiteResult><UpsetChip upset={upset} /></SiteResult> : null}
        </span>
        <span className="order-last min-w-0 basis-full pb-1 @md:order-none @md:flex-1 @md:basis-0 @md:pb-0">
          {name(home)}{" "}
          <SiteResult fallback={<span className="text-muted">vs</span>}>
            <span className="whitespace-nowrap font-display text-base tabular-nums text-accent">
              {m.homeScore} – {m.awayScore}
            </span>
          </SiteResult>{" "}
          {name(away)}
        </span>
        <Link href={`/matches/${m.id}`} className={textLink("ml-auto text-sm")}>
          {m.forfeit ? "Match page" : "Box score"}
          <span className="sr-only"> for {home.name} vs {away.name}</span> <LinkArrow />
        </Link>
        <SiteResult>
          <span className="sr-only">{recentResultSpoken(winner, !!upset)}</span>
        </SiteResult>
      </li>
    );
  }
  // Booking closes once a game is in, and so does the ask.
  const needs = state === "live" ? [] : row.needs;
  const seats = needs.reduce((sum, need) => sum + need.seats, 0);
  const ours = needs.find((need) => need.teamId === viewerTeamId);
  const game = currentGame(m, state);
  const picking = pick(m);
  return (
    <li
      data-board-state={state}
      className={cn("flex min-w-0 flex-col px-4 py-3 text-sm", mine ? "bg-surface-2" : "bg-surface")}
    >
      <div className="flex min-h-6 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
        {state === "live" ? <LiveChip home={m.homeScore} away={m.awayScore} /> : null}
        {state === "started" ? <span>Kicked off {time}</span> : null}
        {state === "soon" ? <span className="text-fg">{time}</span> : null}
        {yours}
        {round ? <span>{round}</span> : null}
        {seats > 0 ? (
          <span className="font-medium text-accent">
            Needs {seats} standin{seats === 1 ? "" : "s"}
          </span>
        ) : null}
        <span className="ml-auto flex flex-wrap gap-x-4">
          {seats > 0 && (ours || !viewerTeamId) ? (
            <Link
              href={ours ? standinHubPath(m.id) : standinOfferPath(m.id, needs[0].teamId)}
              className={textLink("text-sm")}
            >
              {ours ? "Find a standin" : "I can play"}
              <span className="sr-only"> for {ours?.teamName ?? needs[0].teamName}</span> <LinkArrow />
            </Link>
          ) : null}
          <BoardWatchLink streams={streams} />
        </span>
      </div>
      <Link
        href={`/matches/${m.id}`}
        className="-mx-2 block rounded-lg px-2 py-1 hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60"
      >
        {[{ side: home, score: m.homeScore }, { side: away, score: m.awayScore }].map(({ side, score }) => (
          <span key={side.id} className="flex min-w-0 items-center gap-3 py-1">
            <TeamCrest name={side.name} seed={side.id} logoUrl={side.logoUrl} size={28} className="shrink-0 rounded-md" />
            <span className="min-w-0 flex-1">
              <span className="block text-base font-medium leading-snug [overflow-wrap:anywhere]">{side.name}</span>
              {stake(m.id, side.id)}
            </span>
            {state === "live" ? (
              <SiteResult>
                <span aria-hidden className="w-7 shrink-0 text-center font-display text-2xl leading-7 tabular-nums">
                  {score}
                </span>
              </SiteResult>
            ) : state === "soon" ? (
              checkin(m.id, side.id)
            ) : null}
          </span>
        ))}
        <span className="sr-only">Match details and check-in</span>
      </Link>
      <p className="mt-0.5 text-xs text-muted [overflow-wrap:anywhere]">
        {game ? <SiteResult>Game {game} · </SiteResult> : null}
        {home.name} hosts · backup {away.name}
      </p>
      {picking ? <div className="mt-auto pt-2">{picking}</div> : null}
    </li>
  );
}

/** Verified broadcasts only: one opens on it, several open side by side. */
function BoardWatchLink({ streams }: { streams: MatchStream[] }) {
  if (!streams.length) return null;
  const { match, login } = streams[0];
  const several = streams.length > 1;
  return (
    <WatchLink
      href={several
        ? multiviewPath(streams.slice(0, MAX_SCREENS).map((s) => ({ id: screenId(s) })))
        : tvPath(match.id, login)}
      className={textLink("text-sm font-semibold")}
    >
      {several ? `Watch ${streams.length} streams` : "Watch"}
      <span className="sr-only"> of {match.home} vs {match.away}</span> <LinkArrow />
    </WatchLink>
  );
}
