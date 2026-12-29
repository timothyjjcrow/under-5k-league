import type { Match } from "@prisma/client";
import Link from "@/components/app-link";
import { CaptainTools } from "@/app/matches/[id]/captain-tools";
import { LiveSeriesCheckin } from "@/app/matches/[id]/live-series-checkin";
import {
  loadDraftStatus,
  loadMatch,
  parseMatchGames,
} from "@/app/matches/[id]/load";
import { RescheduleSection } from "@/app/matches/[id]/reschedule";
import { CheckinBanner } from "@/components/checkin-banner";
import { CheckinNudgeControl } from "@/components/checkin-nudge-control";
import { LocalTime } from "@/components/local-time";
import {
  Badge,
  Card,
  CardBody,
  LinkArrow,
  TeamCrest,
  buttonClasses,
  textLink,
} from "@/components/ui";
import type { SessionUser } from "@/lib/auth";
import { CAPTAINS_ANCHOR, captainsHref } from "@/lib/captains";
import { captainTodoCountLine } from "@/lib/captain-todos";
import { loadCaptainNudge } from "@/lib/captains-service";
import { loadCheckinSide } from "@/lib/checkin-side-service";
import { checkinCountsText, type CheckinSideCounts } from "@/lib/checkin-side";
import { MATCH_STATUS } from "@/lib/constants";
import { matchCheckinOpen, matchResultsOpen } from "@/lib/league-lifecycle";
import {
  captainCardHref,
  captainCardsOpen,
  captainJumps,
} from "@/lib/match-captain-jumps";
import { formatLeagueMatchTime } from "@/lib/match-time";
import { prisma } from "@/lib/prisma";
import type { SeasonSnapshot } from "@/lib/queries";
import { matchRoundLabel, seriesStalled } from "@/lib/schedule";
import { cn } from "@/lib/utils";
import { FixtureSwitcher } from "./fixture-switcher";

function Readiness({ counts }: { counts: CheckinSideCounts }) {
  const slots = [
    ...Array<string>(counts.in).fill("bg-success"),
    ...Array<string>(counts.noReply).fill("bg-muted/50"),
    ...Array<string>(counts.out).fill("bg-danger"),
    ...Array<string>(counts.openSeats).fill("border border-dashed border-accent"),
  ];
  return (
    <a
      href="#captain-check-in"
      className="flex min-h-11 w-full flex-col gap-1.5 rounded-lg border border-line bg-surface/75 px-3 py-2 text-xs hover:border-info/60 hover:no-underline sm:w-auto sm:min-w-52"
    >
      <span className="flex items-center justify-between gap-2 font-semibold text-info">
        Team check-ins <span className="text-sm tabular-nums text-fg">{counts.in}/{counts.of} <span aria-hidden>↓</span></span>
      </span>
      <span aria-hidden className="flex gap-1">
        {slots.map((color, i) => <span key={i} className={cn("h-1.5 flex-1 rounded-sm", color)} />)}
      </span>
      <span className="tabular-nums text-fg">{checkinCountsText(counts)}</span>
    </a>
  );
}

/**
 * One of the team's open fixtures with every control a captain has for it,
 * the same cards the match page draws (so the same rules and the same server
 * checks): their own check-in, the side's check-ins and the Remind button,
 * then Captain tools (the ready check to move the match, standins, lobby
 * setup and reporting). A row of tiles picks the fixture (`?match=`), each
 * with its kickoff and how many things there wait on the captain, so the
 * whole run of open matches reads at a glance.
 */
export async function MatchDesk({
  fixtures,
  selectedId,
  teamId,
  teams,
  rounds,
  viewer,
  nowMs,
  todoCounts,
  scrimId,
  nudgedMatchId,
}: {
  /** `openFixtures`, never empty. */
  fixtures: Match[];
  selectedId: string;
  teamId: string;
  teams: SeasonSnapshot["teams"];
  /** playoffTotalRounds over the season's matches. */
  rounds: number;
  viewer: SessionUser;
  nowMs: number;
  /** How many "Needs you" lines each open match has (`loadCaptainTodoRows`). */
  todoCounts: ReadonlyMap<string, number>;
  /** The scrim open further down (`?scrim=`), kept in the tiles' links. */
  scrimId: string | null;
  /** The match whose Remind control "Needs you" already draws, if any. */
  nudgedMatchId: string | null;
}) {
  const nameOf = (id: string) => teams.find((t) => t.id === id)?.name ?? "TBD";
  const opponentOf = (m: Match) =>
    m.homeTeamId === teamId ? m.awayTeamId : m.homeTeamId;
  const match = await loadMatch(selectedId);
  if (!match) return null;
  const draftStatus = await loadDraftStatus(match);
  // Mirrors the match preview: an RSVP is about one published, upcoming
  // match night; a live series has its own readiness banner.
  const checkinOpen =
    match.status !== MATCH_STATUS.LIVE &&
    match.season.isActive &&
    matchCheckinOpen(
      match.season.status,
      draftStatus,
      match.status,
      match.scheduledAt,
      nowMs,
    );
  const [side, myRsvp, nudge] = await Promise.all([
    // Null when the captain isn't on the side's match-night roster (a
    // standin covers them): their side's answers are then on the Matchup card.
    checkinOpen
      ? loadCheckinSide({ matchId: match.id, viewer, names: true })
      : Promise.resolve(null),
    prisma.matchAvailability.findUnique({
      where: { matchId_userId: { matchId: match.id, userId: viewer.id } },
      select: { status: true, scheduleRevision: true },
    }),
    loadCaptainNudge({
      match,
      teamId,
      viewerId: viewer.id,
      // One Remind control per match on this page.
      checkinOpen: checkinOpen && match.id !== nudgedMatchId,
      nowMs,
    }),
  ]);
  const games = parseMatchGames(match);
  const opponentId = opponentOf(match);
  const opponent = teams.find((t) => t.id === opponentId);
  const roundLabel = matchRoundLabel(match, rounds, { bestOf: true });
  const live = match.status === MATCH_STATUS.LIVE;
  // The match page's own shortcuts (`captainJumps`), each shown only while
  // its card would take the action: book a standin, move the match, set the
  // lobby up and report. The cards are further down this page, and a captain
  // shouldn't have to scroll to learn they are here.
  const jumps = captainJumps({
    resultsOpen: matchResultsOpen(match.season.status, match.phase),
    seriesStarted: live || games.length > 0,
    kickoffMs: match.scheduledAt?.getTime() ?? null,
    nowMs,
    ...captainCardsOpen(match, draftStatus),
  });

  return (
    <section
      id="matches"
      aria-labelledby="matches-title"
      className="scroll-mt-24 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="matches-title" className="font-display text-2xl font-semibold">
          Your matches
        </h2>
        <Link href={`/teams/${teamId}#team-roster`} className={textLink("text-sm")}>
          Team roster <LinkArrow />
        </Link>
      </div>
      <FixtureSwitcher
        title="Switch match"
        fixtures={fixtures}
        selectedId={match.id}
        rounds={rounds}
        nowMs={nowMs}
        opponent={(m) => nameOf(opponentOf(m))}
        href={(m) => captainsHref({ match: m.id, scrim: scrimId }, CAPTAINS_ANCHOR.matches)}
        status={(m) => {
          const waiting = todoCounts.get(m.id) ?? 0;
          return waiting ? captainTodoCountLine(waiting) : null;
        }}
      />

      <Card className="overflow-hidden">
        <CardBody className="flex flex-wrap items-center gap-3 bg-linear-to-r from-info/10 to-transparent sm:gap-5">
          <div className="flex min-w-0 flex-1 basis-64 items-center gap-3">
            {opponent ? (
              <TeamCrest
                name={opponent.name}
                seed={opponent.id}
                logoUrl={opponent.logoUrl}
                size={50}
              />
            ) : null}
            <div className="min-w-0 flex-1 basis-48">
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-semibold uppercase tracking-wider text-muted">
                {roundLabel}
                {seriesStalled(match, nowMs) ? (
                  <Badge tone="accent">Unfinished</Badge>
                ) : live ? (
                  <Badge tone="danger">Live</Badge>
                ) : null}
              </p>
              <p className="py-0.5 text-lg font-semibold [overflow-wrap:anywhere]">
                vs{" "}
                <Link href={`/teams/${opponentId}`} className={textLink()}>
                  {opponent?.name ?? "TBD"}
                </Link>
              </p>
              <p className="text-sm text-muted">
                {match.scheduledAt ? (
                  <LocalTime
                    ts={match.scheduledAt.getTime()}
                    variant="full"
                    initial={formatLeagueMatchTime(match.scheduledAt, "full")}
                  />
                ) : (
                  "Kickoff not set yet: offer times in the ready check below"
                )}
              </p>
            </div>
          </div>
          {side ? <Readiness counts={side.counts} /> : null}
          <Link
            href={`/matches/${match.id}`}
            className={textLink("inline-flex min-h-10 items-center gap-1 text-sm")}
          >
            Match page <LinkArrow />
          </Link>
        </CardBody>
        <nav
          aria-label="Captain shortcuts"
          className="grid grid-cols-2 gap-2 border-t border-line-soft px-3 py-3 max-sm:[&>a:first-of-type:nth-last-of-type(odd)]:col-span-full max-sm:[&>a]:min-h-11 max-sm:[&>a]:gap-1 max-sm:[&>a]:px-1 max-sm:[&>a]:text-center max-sm:[&>a]:text-xs sm:flex sm:flex-wrap sm:items-center sm:px-4"
        >
          <span className="col-span-full mr-1 text-xs font-semibold uppercase tracking-wider text-muted">
            Quick actions
          </span>
          {side ? (
            <a href="#captain-check-in" className={buttonClasses("secondary", "sm")}>
              Check in <span aria-hidden>↓</span>
            </a>
          ) : null}
          {jumps.map((jump) => {
            const href = captainCardHref(match.id, jump.anchor, true);
            return href.startsWith("#") ? (
              <a
                key={jump.anchor}
                href={href}
                className={buttonClasses(jump.variant, "sm")}
              >
                {jump.label} <span aria-hidden>↓</span>
              </a>
            ) : (
              // Standins: every standin control is on the Standins page.
              <Link
                key={jump.anchor}
                href={href}
                className={buttonClasses(jump.variant, "sm")}
              >
                {jump.label} <LinkArrow />
              </Link>
            );
          })}
        </nav>
      </Card>

      {/* The captain's own answer, with the side's names behind the count
          (the banner draws them for a captain). */}
      {side ? (
        <div id="captain-check-in" className="scroll-mt-24">
          <CheckinBanner
            matchId={match.id}
            scheduleRevision={match.scheduleRevision}
            heading="Your check-in"
            when={
              match.scheduledAt
                ? formatLeagueMatchTime(match.scheduledAt, "full")
                : undefined
            }
            whenTs={match.scheduledAt?.getTime()}
            myRsvp={
              myRsvp && myRsvp.scheduleRevision === match.scheduleRevision
                ? myRsvp.status
                : null
            }
            viewerIsCaptain
            side={side}
          />
        </div>
      ) : null}
      {nudge ? (
        <div className="rounded-[var(--radius)] border border-line bg-surface px-4 pb-3">
          <CheckinNudgeControl matchId={match.id} nudge={nudge} />
        </div>
      ) : null}
      {live ? <LiveSeriesCheckin match={match} viewer={viewer} /> : null}
      <RescheduleSection match={match} viewer={viewer} part="moved" />
      <CaptainTools
        match={match}
        viewer={viewer}
        renderedAt={nowMs}
      />
    </section>
  );
}
