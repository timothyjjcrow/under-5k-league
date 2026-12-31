import { eliminatedTeamIds } from "@/lib/standin-elimination";
import type { Match } from "@prisma/client";
import type { ReactNode } from "react";
import Link from "@/components/app-link";
import { SpoilerGuard } from "@/components/tv-spoilers";
import { LiveWatchLink } from "@/components/live-watch-link";
import { ByeWeekNote } from "@/components/bye-week-note";
import { CheckinAnswers, CheckinBanner } from "@/components/checkin-banner";
import { Countdown } from "@/components/countdown";
import { DiscordTag } from "@/components/discord-tag";
import { Card, LinkArrow, TeamCrest, buttonClasses } from "@/components/ui";
import { myTeamOpen } from "@/lib/captains";
import {
  checkinCountsText,
  standinSeatText,
  type CheckinSideView,
} from "@/lib/checkin-side";
import { loadCheckinSide } from "@/lib/checkin-side-service";
import { MATCH_ANCHOR, matchAnchorPath } from "@/lib/match-anchors";
import { myMatchPanel, type PanelIdle } from "@/lib/my-match-panel";
import { prisma } from "@/lib/prisma";
import { readyCheckLive } from "@/lib/reschedule-ready-check";
import { standinHomeLine, type StandinOfferedGame } from "@/lib/standin-offer";
import { loadStandinBoardSummary } from "@/lib/standin-offer-service";
import { loadReadyCheckView } from "@/lib/reschedule-ready-check-service";
import type { SeasonSnapshot } from "@/lib/queries";
import {
  matchRoundLabel,
  playoffTotalRounds,
  teamByeWeek,
} from "@/lib/schedule";
import type { VisibilityViewer } from "@/lib/visibility";
import { LocalTime } from "@/components/local-time";
import { SCRIM_STATUS } from "@/lib/constants";
import { formatLeagueMatchTime } from "@/lib/match-time";
import { cn } from "@/lib/utils";
import { checkinWaiting } from "@/lib/waiting-list";
import { loadWaitingRows } from "@/lib/waiting-list-service";
import { YourTeamLine, captainContact } from "./hero-controls";
import { WaitingCard, WaitingCheckin } from "./waiting-card";
import { fmtWhen } from "./when";

/** Home shows the team's booked scrim from this long before its start… */
const SCRIM_TODAY_AHEAD_MS = 12 * 60 * 60 * 1000;
/** …until this long after it (a live series stays while it's in the window). */
const SCRIM_TODAY_BEHIND_MS = 4 * 60 * 60 * 1000;

// The signed-in league member's panel in the hero mid-season: what waits on
// them (WaitingCard, with the check-in answered in it), then their next
// unplayed match, and otherwise what is actually true for them.
export async function MyNextMatch({
  snapshot,
  viewer,
  viewerHasActiveRegistration,
  matches,
  championTeamId,
  standin,
}: {
  snapshot: SeasonSnapshot;
  viewer: NonNullable<VisibilityViewer>;
  viewerHasActiveRegistration: boolean;
  /** The season's matches, as Home already read them. */
  matches: Match[];
  /** The confirmed champion (`resolveChampionPresentation`), if any. */
  championTeamId: string | null;
  /** The viewer has an ACTIVE standin registration. */
  standin: boolean;
}) {
  const { season, teams } = snapshot;
  const { id: seasonId, status: seasonStatus, teamSize } = season;
  const userId = viewer.id;
  const teamById = new Map(teams.map((t) => [t.id, t]));
  const rosterTeams = teams.filter((t) =>
    t.members.some((m) => m.userId === userId),
  );
  // Assigned standins are participants too: without their bookings they'd
  // get no check-in prompt anywhere but the match page itself. The covered
  // player's bookings say when someone else has their seat.
  const bookings = await prisma.standinAssignment.findMany({
    where: {
      match: { seasonId },
      OR: [{ standinUserId: userId }, { replacingUserId: userId }],
    },
    select: {
      matchId: true,
      teamId: true,
      standinUserId: true,
      replacingUserId: true,
      standin: { select: { name: true } },
    },
  });
  // Async server component: Date.now is request-time state, not render replay.
  // eslint-disable-next-line react-hooks/purity
  const nowMs = Date.now();
  const { next, live, covered, idle, due, teamId } = myMatchPanel({
    userId,
    seasonStatus,
    rosterTeamIds: rosterTeams.map((t) => t.id),
    withdrawnTeamIds: new Set(
      rosterTeams.filter((t) => t.withdrawn).map((t) => t.id),
    ),
    standin,
    championTeamId,
    matches,
    bookings,
    nowMs,
  });
  const playoffRounds = playoffTotalRounds(matches);
  const teamNameOf = (id: string) => teamById.get(id)?.name ?? "?";
  // The viewer's team's booked scrim, from SCRIM_TODAY_AHEAD_MS before it
  // starts until SCRIM_TODAY_BEHIND_MS after (or while it's live): one line
  // to its lobby setup, so a player knows where to be. Rostered players
  // only, one indexed read ([seasonId, status, scheduledAt]).
  const scrimTeam = rosterTeams.find((t) => !t.withdrawn) ?? null;
  const scrimToday = scrimTeam
    ? await prisma.scrim.findFirst({
        where: {
          seasonId,
          status: { in: [SCRIM_STATUS.SCHEDULED, SCRIM_STATUS.LIVE] },
          scheduledAt: {
            gte: new Date(nowMs - SCRIM_TODAY_BEHIND_MS),
            lte: new Date(nowMs + SCRIM_TODAY_AHEAD_MS),
          },
          OR: [{ hostTeamId: scrimTeam.id }, { opponentTeamId: scrimTeam.id }],
        },
        orderBy: [{ scheduledAt: "asc" }, { id: "asc" }],
        select: {
          id: true,
          status: true,
          scheduledAt: true,
          hostTeamId: true,
          hostTeam: { select: { name: true } },
          opponentTeam: { select: { name: true } },
        },
      })
    : null;
  // A team resting this week is told so before the match after it, instead
  // of the panel jumping silently to a fixture a week away.
  const byeWeek =
    teamId && seasonStatus === "REGULAR_SEASON"
      ? teamByeWeek(matches, teamId, nowMs)
      : null;
  // Shown in every branch below: a scrim day isn't only a match week's.
  const scrimNote =
    scrimToday && scrimTeam ? (
      <Link
        href={`/scrims/${scrimToday.id}#lobby`}
        data-testid="home-scrim-today"
        className="group flex items-start gap-3 rounded-[var(--radius)] border border-line bg-surface-2/40 px-4 py-3 text-sm"
      >
        <span className="shrink-0 rounded bg-accent/15 px-2 py-0.5 text-xs font-semibold text-accent">
          {scrimToday.status === SCRIM_STATUS.LIVE ? "Scrim live" : "Scrim"}
        </span>
        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
          <span className="font-medium">
            vs{" "}
            {scrimToday.hostTeamId === scrimTeam.id
              ? (scrimToday.opponentTeam?.name ?? "?")
              : scrimToday.hostTeam.name}
          </span>{" "}
          <span className="text-muted">
            ·{" "}
            <LocalTime
              ts={scrimToday.scheduledAt.getTime()}
              variant="short"
              initial={formatLeagueMatchTime(scrimToday.scheduledAt, "short")}
            />{" "}
            ·{" "}
            {scrimToday.hostTeamId === scrimTeam.id
              ? "your team hosts"
              : `${scrimToday.hostTeam.name} hosts`}
          </span>
        </span>
        <span className="shrink-0 text-info group-hover:underline">
          Lobby <LinkArrow />
        </span>
      </Link>
    ) : null;
  const notes = (
    <>
      {byeWeek != null ? <ByeWeekNote week={byeWeek} who="Your team" /> : null}
      {live ? (
        // A series being played is not the check-in (the match page has its
        // own "ready for the next game"), so it is a link, above the prompt.
        // One stopped partway days ago says so, without the live styling.
        <Link
          href={`/matches/${live.match.id}`}
          className={cn(
            "group flex items-center gap-3 rounded-[var(--radius)] border px-4 py-3 text-sm",
            live.unfinished
              ? "border-accent/40 bg-accent/10"
              : "border-danger/40 bg-danger/10",
          )}
        >
          {live.unfinished ? null : (
            <span
              aria-hidden
              className="animate-live-pulse inline-block h-1.5 w-1.5 shrink-0 rounded-full bg-danger"
            />
          )}
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
            <span className="font-medium">
              {live.unfinished
                ? `Your ${matchRoundLabel(live.match, playoffRounds)} series isn't finished`
                : "Your series is live"}
            </span>{" "}
            <span className="text-muted">
              ·{" "}
              <SpoilerGuard>
                {live.teamId === live.match.homeTeamId
                  ? `${live.match.homeScore}–${live.match.awayScore}`
                  : `${live.match.awayScore}–${live.match.homeScore}`}{" "}
              </SpoilerGuard>
              vs{" "}
              {teamNameOf(
                live.teamId === live.match.homeTeamId
                  ? live.match.awayTeamId
                  : live.match.homeTeamId,
              )}
            </span>
          </span>
          <span className="shrink-0 text-info group-hover:underline">
            Match page <LinkArrow />
          </span>
        </Link>
      ) : null}
      {live && !live.unfinished && <LiveWatchLink matchIds={[live.match.id]} />}
      {covered ? (
        <Link
          href={`/matches/${covered.match.id}`}
          className="group flex items-start gap-3 rounded-[var(--radius)] border border-line bg-surface-2/40 px-4 py-3 text-sm"
        >
          <span className="shrink-0 rounded bg-surface-2 px-2 py-0.5 text-xs font-semibold text-muted">
            Covered
          </span>
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
            <span className="font-medium">
              {matchRoundLabel(covered.match, playoffRounds)}:
            </span>{" "}
            <span className="text-muted">
              {covered.booking.standin.name} is standing in for you.
            </span>
          </span>
          <span className="shrink-0 text-info group-hover:underline">
            <LinkArrow />
          </span>
        </Link>
      ) : null}
      {scrimNote}
    </>
  );

  const homeTeam = next ? teamById.get(next.homeTeamId) : undefined;
  const awayTeam = next ? teamById.get(next.awayTeamId) : undefined;
  // Team.captainId is the authority, never a roster row's isCaptain.
  const captained = teams.find((t) => t.captainId === userId) ?? null;
  const [myRsvp, readyCheck, side, waiting] = await Promise.all([
    next
      ? prisma.matchAvailability.findUnique({
          where: { matchId_userId: { matchId: next.id, userId }, scheduleRevision: next.scheduleRevision },
          select: { status: true },
        })
      : null,
    next && homeTeam && awayTeam
      ? loadReadyCheckView(
          {
            ...next,
            homeTeam: { name: homeTeam.name, captainId: homeTeam.captainId },
            awayTeam: { name: awayTeam.name, captainId: awayTeam.captainId },
            season: { isActive: true, status: seasonStatus, teamSize },
          },
          viewer,
          nowMs,
        )
      : null,
    // Who the viewer is in this match and how their side stands. A captain
    // gets the names behind the count right under the buttons, so chasing
    // the no-replies starts here rather than on the match page.
    next ? loadCheckinSide({ matchId: next.id, viewer }) : null,
    loadWaitingRows({
      snapshot,
      viewerId: userId,
      teamId: teamId ?? captained?.id ?? null,
      captain: myTeamOpen(season, captained),
      matches,
      nextMatchId: next?.id ?? null,
      nowMs,
    }),
  ]);
  // Inside the last day an unanswered check-in is the card's first row, and
  // the panel under it steps aside until it is answered.
  const checkinDue =
    !!next &&
    checkinWaiting({
      kickoffMs: next.scheduledAt?.getTime(),
      answered: !!myRsvp,
      nowMs,
    });
  // The side they play for: the one that booked them, else their own team.
  const playingFor = next
    ? (bookings.find((b) => b.matchId === next.id && b.standinUserId === userId)
        ?.teamId ??
      rosterTeams.find((t) => t.id === next.homeTeamId || t.id === next.awayTeamId)
        ?.id)
    : undefined;
  const waitingCard =
    checkinDue || waiting.length > 0 ? (
      <WaitingCard
        rows={waiting}
        checkin={
          checkinDue && next?.scheduledAt ? (
            <NextCheckin
              match={next}
              kickoff={next.scheduledAt}
              title={`Check in for ${matchRoundLabel(next, playoffRounds)}`}
              opponentName={
                (playingFor === next.awayTeamId ? homeTeam : awayTeam)?.name ?? "?"
              }
              side={side}
            />
          ) : null
        }
      />
    ) : null;
  /** A branch's own panel, under what waits on the viewer. */
  const underCard = (panel: ReactNode) =>
    waitingCard ? (
      <div className="space-y-2">
        {waitingCard}
        {panel}
      </div>
    ) : (
      panel
    );

  // The hero's control slot must never be an empty 23rem column, so every
  // branch below renders something.
  if (!next && (live || covered)) {
    return underCard(<div className="space-y-2">{notes}</div>);
  }
  if (!next && byeWeek != null) {
    return underCard(
      <div className="space-y-2">
        {notes}
        <Link
          href="/schedule#fixtures"
          className={buttonClasses("secondary", "sm")}
        >
          See this week&apos;s schedule <LinkArrow />
        </Link>
      </div>,
    );
  }
  const myTeam = teamId ? teamById.get(teamId) : undefined;
  if (!next && idle === "no-fixtures" && myTeam) {
    // Rostered, schedule not out yet: who they play for is the useful part.
    const line = (
      <YourTeamLine
        team={myTeam}
        viewerId={userId}
        teamSize={teamSize}
        captainContact={await captainContact(
          viewer,
          myTeam.captainId,
          viewerHasActiveRegistration,
        )}
        fixturesSoon
      />
    );
    return underCard(
      scrimNote ? (
        <div className="space-y-2">
          {scrimNote}
          {line}
        </div>
      ) : (
        line
      ),
    );
  }
  if (!next) {
    const onlyFinalLeft =
      matches.some((m) => m.phase === "FINAL" && m.status !== "COMPLETED") &&
      !matches.some((m) => m.phase === "PLAYOFF" && m.status !== "COMPLETED");
    const offerCover = idle === "season-over" && viewerHasActiveRegistration &&
      myTeam && eliminatedTeamIds(
        { isActive: true, status: seasonStatus }, [myTeam], matches,
      ).has(myTeam.id);
    const volunteered = offerCover && myTeam.members.find((m) => m.userId === userId)?.playoffStandin;
    const canCover =
      volunteered ||
      idle === "standin-list" ||
      (idle === "no-team" && viewerHasActiveRegistration);
    const [board, myOffers] = canCover
      ? await Promise.all([
          loadStandinBoardSummary(
            { id: seasonId, status: seasonStatus, teamSize },
            nowMs,
          ),
          // Read fresh, never from the board's cache: the line must change
          // the moment they say they can play.
          prisma.standinOffer.findMany({
            where: {
              userId,
              match: { seasonId, status: { not: "COMPLETED" } },
            },
            select: { matchId: true, teamId: true, scheduleRevision: true, match: { select: { scheduleRevision: true } } },
          }),
        ])
      : [null, []];
    const offeredKeys = new Set(
      myOffers.filter((o) => o.scheduleRevision === o.match.scheduleRevision)
        .map((o) => `${o.matchId}:${o.teamId}:${o.scheduleRevision}`),
    );
    // The games they're on the list for that still need someone.
    const offeredByMatch = new Map(
      (board?.needs ?? []).filter((n) => offeredKeys.has(`${n.matchId}:${n.teamId}:${n.scheduleRevision}`))
        .map((n) => [n.matchId, n]),
    );
    const offered = [...offeredByMatch.values()];
    const standinGames = board ? board.count : null;
    const copy = idleCopy(volunteered ? "standin-list" : idle, onlyFinalLeft, standinGames, offered, due?.id);
    const idleCard = (
      <Card className="flex flex-wrap items-center gap-x-6 gap-y-3 px-4 py-3 text-sm">
        <div className="min-w-0 flex-[1_1_16rem]">
          <div className="font-medium">{copy.title}</div>
          <p className="mt-0.5 text-muted">
            {offerCover && !volunteered
              ? "You can still play as a standin for a team in the playoffs."
              : copy.text}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {offerCover ? (
            <Link
              href="/me#playoff-standins"
              className={buttonClasses(volunteered ? "secondary" : "primary", "sm")}
            >
              {volunteered ? "Standin availability" : "Join the standin pool"}
            </Link>
          ) : null}
          <Link href={copy.href} className={buttonClasses("secondary", "sm")}>
            {copy.cta} <LinkArrow />
          </Link>
        </div>
      </Card>
    );
    // The card's own row says it, with the way to report it.
    if (idle === "result-due" && waiting.some((row) => row.kind === "result")) {
      return underCard(scrimNote);
    }
    return underCard(
      scrimNote ? (
        <div className="space-y-2">
          {scrimNote}
          {idleCard}
        </div>
      ) : (
        idleCard
      ),
    );
  }

  // A ready check the viewer answers gets a strip right on the dashboard —
  // proposals used to rot on the match page unseen.
  const check =
    readyCheck && readyCheckLive(readyCheck) && readyCheck.viewer.canAnswer
      ? readyCheck
      : null;
  const unanswered = check
    ? check.options.filter((o) => !o.passed && o.myAnswer === null).length
    : 0;
  // A passed time can't be played, so it is never the "best so far".
  const best = check
    ? check.options
        .filter((o) => !o.passed)
        .reduce<(typeof check.options)[number] | null>(
          (top, o) => (!top || o.readyTotal > top.readyTotal ? o : top),
          null,
        )
    : null;

  // A proposal still waiting on the viewer is a row of the card.
  const checkRow = waiting.some(
    (row) =>
      row.matchId === next.id && (row.kind === "new-time" || row.kind === "lock-in"),
  );

  return underCard(
    <div className="space-y-2">
      {notes}
      {checkinDue ? null : (
        <CheckinBanner
          variant="panel"
          eyebrow={`Your next match · ${matchRoundLabel(next, playoffRounds, { bestOf: true })}`}
          matchId={next.id}
          scheduleRevision={next.scheduleRevision}
          heading={
            <Link href={`/matches/${next.id}`} className="flex items-center gap-2.5 rounded-md hover:text-info">
              <span aria-hidden className="flex shrink-0 -space-x-1.5">
                {[homeTeam, awayTeam].map(team => team && (
                  <TeamCrest key={team.id} seed={team.id} name={team.name}
                    logoUrl={team.logoUrl} size={36} className="ring-2 ring-surface" />
                ))}
              </span>
              <span className="min-w-0 text-[0.9375rem]">
                {teamNameOf(next.homeTeamId)} <span className="font-normal text-muted">vs</span> {teamNameOf(next.awayTeamId)}
              </span>
            </Link>
          }
          when={fmtWhen(next.scheduledAt)}
          whenTs={next.scheduledAt?.getTime()}
          myRsvp={myRsvp?.status ?? null}
          viewerIsCaptain={
            homeTeam?.captainId === userId || awayTeam?.captainId === userId
          }
          side={side}
          detailsHref={`/matches/${next.id}`}
        />
      )}
      {check && !checkRow ? (
        <Link
          href={matchAnchorPath(next.id, MATCH_ANCHOR.reschedule)}
          aria-labelledby="ready-check-action"
          aria-describedby="ready-check-summary"
          className="group flex flex-wrap items-center gap-2 rounded-[var(--radius)] border border-accent/40 bg-accent/10 px-4 py-2.5 text-sm transition-colors hover:border-accent"
        >
          <span aria-hidden>⏳</span>
          <span id="ready-check-summary" className="min-w-0 flex-1 [overflow-wrap:anywhere]">
            <span className="font-semibold">Ready check:</span>{" "}
            {check.viewer.isProposer ? (
              "your new times are out"
            ) : (
              <>
                <strong>{check.proposer.name}</strong> wants to move this match
              </>
            )}
            {unanswered > 0 ? (
              <span className="text-muted">
                {" "}
                · {unanswered === 1 ? "1 time" : `${unanswered} times`} to
                answer
              </span>
            ) : best ? (
              <span className="text-muted">
                {" "}
                · best so far {best.readyTotal}/{best.seatTotal} ready
              </span>
            ) : null}
          </span>
          <span id="ready-check-action" className="shrink-0 font-medium text-info group-hover:underline">
            {unanswered > 0 ? "Answer" : "See it"} <LinkArrow />
          </span>
        </Link>
      ) : null}
    </div>,
  );
}

/** The next match's check-in as the first row of "Waiting on you". */
function NextCheckin({
  match,
  kickoff,
  title,
  opponentName,
  side,
}: {
  match: Pick<Match, "id" | "scheduleRevision">;
  kickoff: Date;
  title: string;
  opponentName: string;
  side: CheckinSideView | null;
}) {
  const standin = side?.role === "standin" ? side : null;
  return (
    <WaitingCheckin
      title={title}
      href={`/matches/${match.id}`}
      detail={
        <>
          <span className="w-full">
            <span className="text-fg">vs {opponentName}</span> ·{" "}
            <LocalTime
              ts={kickoff.getTime()}
              variant="full"
              initial={fmtWhen(kickoff) ?? ""}
            />
          </span>
          {side ? <span>{checkinCountsText(side.counts)}</span> : null}
          {/* Mounts late: its own space, so nothing under it moves. */}
          <span className="inline-flex min-h-6 items-center [&>span]:ml-0">
            <Countdown targetMs={kickoff.getTime()} />
          </span>
        </>
      }
      note={
        standin ? (
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs [overflow-wrap:anywhere]">
            <span>
              {standinSeatText(standin.teamName, standin.standinFor ?? null)}
              {standin.captainName ? ` Captain: ${standin.captainName}` : null}
            </span>
            {standin.captainContact ? (
              <DiscordTag
                name={standin.captainContact.discordName}
                verified={!!standin.captainContact.discordId}
              />
            ) : null}
          </div>
        ) : null
      }
    >
      <CheckinAnswers
        matchId={match.id}
        scheduleRevision={match.scheduleRevision}
        myRsvp={null}
        standinTeamName={standin?.teamName}
        inVariant="primary"
      />
    </WaitingCheckin>
  );
}

/** What the hero's panel says when there is nothing to check in for. */
function idleCopy(
  idle: PanelIdle,
  onlyFinalLeft: boolean,
  /** Games that need a standin now; null when the viewer couldn't cover. */
  standinGames: number | null,
  /** Of those, the ones the viewer said they can play. */
  offered: readonly StandinOfferedGame[] = [],
  /** The match `result-due` is about. */
  dueMatchId?: string,
): { title: string; text: string; href: string; cta: string } {
  const schedule = { href: "/schedule#fixtures", cta: "See the schedule" };
  const bracket = { href: "/schedule#playoff-bracket", cta: "See the bracket" };
  switch (idle) {
    case "no-fixtures":
      return {
        title: "Fixtures are coming soon",
        text: "Your team's schedule hasn't been published yet.",
        ...schedule,
      };
    case "games-played":
      return {
        title: "Your regular season is done",
        text: "Your team has played every regular-season fixture.",
        href: "/schedule#standings",
        cta: "See the standings",
      };
    case "no-upcoming":
      return {
        title: "Nothing to check in for yet",
        text: "Your team's next match has no kickoff time yet.",
        ...schedule,
      };
    case "result-due":
      return {
        title: "A match is missing its result",
        text: "Either captain can report it from the match page.",
        ...(dueMatchId ? { href: `/matches/${dueMatchId}`, cta: "Open the match" } : schedule),
      };
    case "bracket-pending":
      return {
        title: "The playoff bracket is on its way",
        text: "Playoff fixtures show here once the bracket is drawn.",
        href: "/schedule#playoff-bracket",
        cta: "See the playoff schedule",
      };
    case "through":
      return {
        title: "You're through",
        text: "Your next round is drawn once the other series finish.",
        ...bracket,
      };
    case "champion":
      return {
        title: "Champions",
        text: "Your team won the final.",
        ...bracket,
      };
    case "final-review":
      return {
        title: "The final is under review",
        text: "Your team played the final. The champion is named once the league confirms the result.",
        ...bracket,
      };
    case "season-over":
      return {
        title: "Your team is out of the playoffs",
        text: "Thanks for playing this season.",
        href: "/schedule#playoff-bracket",
        cta: onlyFinalLeft ? "Follow the final" : "Follow the playoffs",
      };
    case "withdrawn":
      return {
        title: "Your team has withdrawn",
        text: "Its remaining fixtures were forfeited. The rest of the league is still worth watching.",
        ...schedule,
      };
    case "standin-list": {
      const line = standinHomeLine(standinGames ?? 0, offered);
      return {
        title: line.title ?? "You're on the standin list",
        href: "/standins",
        text: line.text,
        cta: line.cta,
      };
    }
    default:
      // A free agent can stand in too: say so when a game needs someone.
      if (standinGames) {
        const line = standinHomeLine(standinGames, offered);
        return {
          title: line.title ?? "No match of your own coming up",
          href: "/standins",
          text: line.text,
          cta: line.cta,
        };
      }
      return {
        title: "No match of your own coming up",
        text: "You're not on a team this season. The week's games are still worth watching.",
        href: "/schedule#fixtures",
        cta: "See this week's schedule",
      };
  }
}
