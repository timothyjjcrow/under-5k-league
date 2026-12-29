import type { Match } from "@prisma/client";
import type { ReactNode } from "react";
import Link from "@/components/app-link";
import { OpponentLine } from "@/app/matches/[id]/captain-tools";
import { LiveSeriesCheckin } from "@/app/matches/[id]/live-series-checkin";
import { PlayerLobbyPanel } from "@/app/matches/[id]/lobby-panel";
import { loadDraftStatus, loadMatch } from "@/app/matches/[id]/load";
import { ReportResultSection } from "@/app/matches/[id]/report-result";
import { RescheduleSection } from "@/app/matches/[id]/reschedule";
import { StandinSection } from "@/app/matches/[id]/standins";
import { CheckinBanner } from "@/components/checkin-banner";
import { CheckinNudgeControl } from "@/components/checkin-nudge-control";
import { LocalTime } from "@/components/local-time";
import {
  Badge,
  Card,
  CardBody,
  FoldChevron,
  LinkArrow,
  TeamCrest,
  textLink,
} from "@/components/ui";
import type { SessionUser } from "@/lib/auth";
import { CAPTAINS_ANCHOR, captainsHref } from "@/lib/captains";
import { captainTodoCountLine, CAPTAIN_TODO_CARD } from "@/lib/captain-todos";
import { loadCaptainNudge, type CaptainTodoRow } from "@/lib/captains-service";
import { loadCheckinSide } from "@/lib/checkin-side-service";
import { MATCH_STATUS } from "@/lib/constants";
import { matchCheckinOpen, matchResultsOpen } from "@/lib/league-lifecycle";
import { MATCH_ANCHOR } from "@/lib/match-anchors";
import { captainCardsOpen } from "@/lib/match-captain-jumps";
import { matchLobbyHosts } from "@/lib/match-hosting";
import { formatLeagueMatchTime } from "@/lib/match-time";
import { teamMatchSteps, type TeamStepKey, type TeamStepState } from "@/lib/my-team-steps";
import { prisma } from "@/lib/prisma";
import type { SeasonSnapshot } from "@/lib/queries";
import { readyCheckLive } from "@/lib/reschedule-ready-check";
import { loadReadyCheckView } from "@/lib/reschedule-ready-check-service";
import { matchRoundLabel, seriesStalled } from "@/lib/schedule";
import { roomPath } from "@/lib/team-room";
import { loadTeamWeek } from "@/lib/team-week-service";
import { cn } from "@/lib/utils";
import { FixtureSwitcher } from "./fixture-switcher";

/**
 * One of the team's open matches as four steps in the order a week runs:
 * check in, the lineup, the time, then the lobby and result. The step that
 * waits on the viewer is open and the rest fold to one line each
 * (`teamMatchSteps`). Every control is the match page's own card, so the same
 * rules and the same server checks apply; a player gets the players' version
 * of each. A row of tiles picks another match (`?match=`).
 */
export async function MatchDesk({
  fixtures,
  selectedId,
  team,
  teams,
  rounds,
  viewer,
  nowMs,
  todos,
  todoCounts,
  scrimId,
}: {
  /** `openFixtures`, never empty. */
  fixtures: Match[];
  selectedId: string;
  team: { id: string; name: string; captainId: string };
  teams: SeasonSnapshot["teams"];
  /** playoffTotalRounds over the season's matches. */
  rounds: number;
  viewer: SessionUser;
  nowMs: number;
  /** The captain's to-dos over every open match; empty for a player. */
  todos: readonly CaptainTodoRow[];
  /** How many things wait on the viewer in each match. */
  todoCounts: ReadonlyMap<string, number>;
  /** The scrim open on the Scrims tab (`?scrim=`), kept in the tiles' links. */
  scrimId: string | null;
}) {
  const captain = team.captainId === viewer.id;
  const nameOf = (id: string) => teams.find((t) => t.id === id)?.name ?? "TBD";
  const opponentOf = (m: Match) =>
    m.homeTeamId === team.id ? m.awayTeamId : m.homeTeamId;
  const match = await loadMatch(selectedId);
  if (!match) return null;
  const draftStatus = await loadDraftStatus(match);
  const live = match.status === MATCH_STATUS.LIVE;
  // Mirrors the match preview: an RSVP is about one published, upcoming
  // match night; a live series has its own readiness banner.
  const checkinOpen =
    !live &&
    match.season.isActive &&
    matchCheckinOpen(
      match.season.status,
      draftStatus,
      match.status,
      match.scheduledAt,
      nowMs,
    );
  const cards = captainCardsOpen(match, draftStatus);
  const opponentId = opponentOf(match);
  const opponent = teams.find((t) => t.id === opponentId);
  const [side, myRsvp, nudge, readyCheck, week] = await Promise.all([
    // Null when a standin covers the viewer: nothing to answer.
    checkinOpen
      ? loadCheckinSide({ matchId: match.id, viewer, names: true })
      : Promise.resolve(null),
    prisma.matchAvailability.findUnique({
      where: { matchId_userId: { matchId: match.id, userId: viewer.id } },
      select: { status: true, scheduleRevision: true },
    }),
    captain
      ? loadCaptainNudge({
          match,
          teamId: team.id,
          viewerId: viewer.id,
          checkinOpen,
          nowMs,
        })
      : Promise.resolve(null),
    loadReadyCheckView(match, viewer, nowMs),
    captain
      ? Promise.resolve(null)
      : loadTeamWeek({
          match,
          teamId: team.id,
          otherTeamName: opponent?.name ?? "the other team",
          viewer,
          ...cards,
          nowMs,
        }),
  ]);
  const answer =
    myRsvp?.scheduleRevision === match.scheduleRevision ? myRsvp.status : null;
  const mine = todos.filter((row) => row.matchId === match.id);
  const pending = readyCheck && readyCheckLive(readyCheck) ? readyCheck : null;
  const lineupWaiting = mine.filter((row) => CAPTAIN_TODO_CARD[row.todo.kind] === "standins").length;
  const timeWaiting = captain
    ? mine.some((row) => CAPTAIN_TODO_CARD[row.todo.kind] === "reschedule")
    : !!pending?.viewer.canAnswer && pending.options.some((o) => !o.passed && !o.myAnswer);
  const stalled = seriesStalled(match, nowMs);
  const { open, state } = teamMatchSteps({
    checkin: side ? { answered: answer !== null, missing: side.counts.noReply } : null,
    lineupWaiting,
    time: cards.rescheduleOpen ? { waiting: timeWaiting, pending: !!pending } : null,
    lobbyOpen: matchResultsOpen(match.season.status, match.phase),
    live: live && !stalled,
    kickoffMs: match.scheduledAt?.getTime() ?? null,
    nowMs,
    captain,
  });
  const { host } = matchLobbyHosts(match, viewer.id);
  const kickoff = match.scheduledAt ? (
    <LocalTime
      ts={match.scheduledAt.getTime()}
      variant="full"
      initial={formatLeagueMatchTime(match.scheduledAt, "full")}
    />
  ) : null;
  const covers = match.standins.filter((s) => s.teamId === team.id);
  const step = (key: TeamStepKey) => ({ state: state[key], open: open === key });

  return (
    <section
      id={CAPTAINS_ANCHOR.matches}
      aria-labelledby="matches-title"
      className="scroll-mt-32 space-y-3"
    >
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
        <CardBody className="flex flex-wrap items-center gap-x-5 gap-y-2 bg-linear-to-r from-info/10 to-transparent">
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
                {matchRoundLabel(match, rounds, { bestOf: true })}
                {stalled ? (
                  <Badge tone="accent">Unfinished</Badge>
                ) : live ? (
                  <Badge tone="danger">Live</Badge>
                ) : null}
              </p>
              <h2 id="matches-title" className="py-0.5 text-lg font-semibold [overflow-wrap:anywhere]">
                vs{" "}
                <Link href={`/teams/${opponentId}`} className={textLink()}>
                  {opponent?.name ?? "TBD"}
                </Link>
              </h2>
              <p className="text-sm text-muted">{kickoff ?? "Kickoff not set yet"}</p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-x-4">
            <Link
              href={`/matches/${match.id}`}
              className={textLink("inline-flex min-h-11 items-center gap-1 text-sm")}
            >
              Match page <LinkArrow />
            </Link>
            <Link
              href={roomPath(team.id, `match-${match.id}`)}
              className={textLink("inline-flex min-h-11 items-center gap-1 text-sm")}
            >
              Prep for this match <LinkArrow />
            </Link>
          </div>
        </CardBody>
      </Card>
      {captain ? <OpponentLine match={match} viewer={viewer} renderedAt={nowMs} /> : null}

      {/* The seconds after a ready check moves the match, for both sides. */}
      {captain ? <RescheduleSection match={match} viewer={viewer} part="moved" /> : null}

      <ol id={MATCH_ANCHOR.tools} aria-label="This match, step by step" className="scroll-mt-32 space-y-2">
        <Step
          id="captain-check-in"
          number={1}
          title={live ? "Ready for the next game" : "Check in"}
          {...step("checkin")}
          line={
            side
              ? answer
                ? `${answer === "IN" ? "You're in" : "You can't make it"} · ${side.counts.in} of ${side.counts.of} in`
                : "You haven't answered yet"
              : live
                ? "Say when you can start the next one"
                : checkinOpen
                  ? "A standin is playing for you"
                  : match.scheduledAt
                    ? "Closed, kickoff has passed"
                    : "Opens once the match has a kickoff"
          }
        >
          {side ? (
            // The captain gets the names behind the count in the banner.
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
              myRsvp={answer}
              viewerIsCaptain={captain}
              side={side}
            />
          ) : null}
          {nudge ? (
            <div className="rounded-[var(--radius)] border border-line bg-surface px-4 pb-3">
              <CheckinNudgeControl matchId={match.id} nudge={nudge} />
            </div>
          ) : null}
          {live ? <LiveSeriesCheckin match={match} viewer={viewer} /> : null}
        </Step>

        <Step
          id="step-lineup"
          number={2}
          title="Lineup"
          {...step("lineup")}
          line={
            lineupWaiting
              ? "Needs you"
              : covers.length
                ? covers.map((s) => s.replaced ? `${s.standin.name} for ${s.replaced.name}` : s.standin.name).join(", ")
                : "No standins needed"
          }
        >
          {captain ? (
            <StandinSection match={match} viewer={viewer} />
          ) : (
            <>
              {week?.notes.length ? (
                <ul className="space-y-1 text-sm">
                  {week.notes.map((note) => <li key={note.key} className="[overflow-wrap:anywhere]">{note.text}</li>)}
                </ul>
              ) : (
                <p className="text-sm text-muted">Your own five are playing. Your captain books a standin if someone drops out.</p>
              )}
              <Link href={`/teams/${team.id}#team-roster`} className={textLink("inline-flex min-h-11 items-center text-sm")}>
                Team roster <LinkArrow />
              </Link>
            </>
          )}
        </Step>

        <Step
          id="step-time"
          number={3}
          title="Kickoff"
          {...step("time")}
          line={timeWaiting ? "A new time needs your answer" : pending ? "A new time is being agreed" : (kickoff ?? "Not set yet")}
        >
          {captain ? (
            <RescheduleSection match={match} viewer={viewer} part="tools" />
          ) : (
            <RescheduleSection match={match} viewer={viewer} part="all" />
          )}
          {!pending && !captain ? (
            <p className="text-sm text-muted">The two captains agree a new time, and everyone playing gets to answer it.</p>
          ) : null}
        </Step>

        <Step
          id={MATCH_ANCHOR.report}
          number={4}
          title="Lobby and result"
          {...step("lobby")}
          line={host.isViewer ? "You host the lobby" : `${host.name} (${host.teamName}) hosts`}
        >
          {captain ? (
            <ReportResultSection match={match} viewer={viewer} renderedAt={nowMs} />
          ) : (
            <>
              <PlayerLobbyPanel match={match} viewer={viewer} />
              <p className="text-sm text-muted">
                The lobby name and password show here once the lobby is up. Results record by themselves after each game.{" "}
                <Link href="/rules#hosting" className={textLink()}>Hosting rules</Link>
              </p>
            </>
          )}
        </Step>
      </ol>
    </section>
  );
}

const MARK: Record<TeamStepState, { text: (n: number) => string; label: string; className: string }> = {
  waiting: { text: () => "!", label: "Needs you: ", className: "border-accent bg-accent/15 text-accent" },
  done: { text: () => "✓", label: "Done: ", className: "border-success/50 bg-success/10 text-success" },
  later: { text: String, label: "", className: "border-line text-muted" },
};

/** One step: a line that says where it stands, over the cards that do it. */
function Step({
  id, number, title, line, state, open, children,
}: {
  id: string;
  number: number;
  title: string;
  line: ReactNode;
  state: TeamStepState;
  open: boolean;
  children: ReactNode;
}) {
  const mark = MARK[state];
  return (
    <li>
      <details
        // The browser opens it itself for a link to something inside it, before
        // React has read the page.
        suppressHydrationWarning
        id={id}
        open={open}
        className={cn(
          "group/step scroll-mt-32 rounded-[var(--radius)] border bg-surface/50",
          state === "waiting" ? "border-accent/50" : "border-line",
        )}
      >
        <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 rounded-[var(--radius)] px-3 py-2 hover:bg-surface-2/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60 sm:px-4 [&::-webkit-details-marker]:hidden">
          <span aria-hidden className={cn("grid size-8 shrink-0 place-items-center rounded-full border text-sm font-semibold", mark.className)}>
            {mark.text(number)}
          </span>
          <div className="min-w-0 flex-1 sm:flex sm:flex-wrap sm:items-baseline sm:gap-x-3">
            <h3 className="font-semibold leading-snug">
              <span className="sr-only">{mark.label}</span>
              {title}
            </h3>
            <p className={cn("text-sm [overflow-wrap:anywhere]", state === "waiting" ? "text-accent" : "text-muted")}>{line}</p>
          </div>
          <FoldChevron className="shrink-0 text-muted group-open/step:rotate-180" />
        </summary>
        <div className="space-y-3 border-t border-line-soft p-3 sm:p-4">{children}</div>
      </details>
    </li>
  );
}
