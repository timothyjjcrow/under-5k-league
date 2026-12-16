import { prisma } from "@/lib/prisma";
import { sharedTimes } from "@/lib/play-time-service";
import { timeProblem, coverClashes } from "@/components/reschedule/calendar";
import { getWebhookUrl } from "@/lib/discord";
import { discordMutationsAllowed } from "@/lib/discord-mutation-policy";
import { getSetting } from "@/lib/settings";
import { formatLeagueMatchTime, leagueMatchTimeParts } from "@/lib/match-time";
import { matchLogisticsOpen } from "@/lib/league-lifecycle";
import { loadRescheduleDeadline } from "@/lib/reschedule-service";
import {
  loadReadyCheckView,
  loadRecentLock,
} from "@/lib/reschedule-ready-check-service";
import {
  kickoffOffsetLabel,
  READY_CHECK_ROSTER_PING_SECONDS,
  readyCheckRosterPingKey,
  suggestRescheduleTimes,
} from "@/lib/reschedule-ready-check";
import { FIXTURE_CONFLICT_WINDOW_MS } from "@/lib/fixture-conflict";
import { RESCHEDULE_MAX_AHEAD_MS } from "@/lib/schedule";
import { SCRIM_COLLISION_WINDOW_MS } from "@/lib/scrim-schedule-conflict";
import { LEAGUE_CONFIG } from "@/lib/league-config";
import { MATCH_STATUS, SCRIM_STATUS } from "@/lib/constants";
import { MATCH_ANCHOR } from "@/lib/match-anchors";
import { cancelReschedule, respondReschedule } from "@/app/actions/reschedule";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { AutoOpenDetails } from "@/components/auto-open-details";
import { LocalTime } from "@/components/local-time";
import {
  ProposeTimes,
  type ProposeTimesProps,
} from "@/components/reschedule/propose-times";
import { LockedInCard } from "@/components/reschedule/locked-in-card";
import { ReadyCheckCard } from "@/components/reschedule/ready-check-card";
import { Card, CardBody, CardHeader } from "@/components/ui";
import { loadDraftStatus, type MatchPageMatch, type MatchViewer } from "./load";

/** How far ahead the quick picks look. */
const SUGGESTION_DAYS = 10;
/** The folded picker inside the Reschedule card. */
const PICKER_ID = `${MATCH_ANCHOR.reschedule}-picker`;

/**
 * Captain-to-captain rescheduling, run as a ready check. A captain offers up
 * to three times; everyone playing the match answers each one on the
 * ReadyCheckCard, which fills in live; the match moves when an option has
 * both captains and a full lineup each side, or when a captain locks in a
 * time the other captain said yes to. With nothing open, captains get the
 * picker, and for a day after a ready check moves the match everyone gets a
 * "moved by ready check" card. Spectators see a read-only strip while one is
 * open, so a moved match doesn't blindside them; a proposal stranded by a
 * phase change gets a card that closes it.
 */
export async function RescheduleSection({
  match,
  viewer,
  part = "all",
}: {
  match: MatchPageMatch;
  viewer: MatchViewer;
  /**
   * A captain's page splits the section in two. "moved" is the slot under
   * the scoreboard: only the "moved by ready check" card, where the players
   * see it too. "tools" is Captain tools: everything else, and it carries
   * the anchor. Everyone else gets "all" under the scoreboard.
   */
  part?: "all" | "moved" | "tools";
}) {
  // Async server component: request time, once, for the picker's earliest
  // allowed time and the deadline read (not client render state).
  // eslint-disable-next-line react-hooks/purity
  const nowMs = Date.now();
  if (part === "moved") {
    const lock =
      match.status === MATCH_STATUS.SCHEDULED
        ? await loadRecentLock(match, nowMs)
        : null;
    // No anchor (the card in Captain tools carries it) and no burst: the
    // captain who just locked it is looking at Captain tools, where the
    // celebration plays in place.
    return lock ? (
      <LockedInCard lock={{ ...lock, burst: false }} id={null} />
    ) : null;
  }
  const [draftStatus, view] = await Promise.all([
    loadDraftStatus(match),
    loadReadyCheckView(match, viewer, nowMs),
  ]);
  const season = match.season;
  const isCaptain =
    !!viewer &&
    (match.homeTeam.captainId === viewer.id ||
      match.awayTeam.captainId === viewer.id);
  const canRetime =
    season.isActive &&
    matchLogisticsOpen(season.status, draftStatus, match.status);

  if (!view) {
    // A ready check that just moved the match says so for a day (and
    // celebrates when it's seconds old: the re-render after the last answer).
    const [lock, composer] = await Promise.all([
      match.status === MATCH_STATUS.SCHEDULED
        ? loadRecentLock(match, nowMs)
        : Promise.resolve(null),
      isCaptain && canRetime && match.status !== MATCH_STATUS.COMPLETED
        ? composerProps(match, nowMs, viewer.id)
        : Promise.resolve(null),
    ]);
    if (part === "all") return lock ? <LockedInCard lock={lock} /> : null;
    // Captain tools: the lasting "moved" card is under the scoreboard, so
    // here it shows only for the seconds it celebrates, in the place of the
    // ready check the captain just locked.
    return (
      <div className="min-w-0 space-y-4 empty:hidden">
        {lock?.burst ? <LockedInCard lock={lock} id={null} /> : null}
        {composer ? <ProposeCard composer={composer} /> : null}
      </div>
    );
  }

  if (!view.open) {
    if (!isCaptain) return null;
    const mine = view.viewer.isProposer;
    return (
      <Card id={MATCH_ANCHOR.reschedule} className="scroll-mt-24">
        <CardHeader
          title="Reschedule locked"
          subtitle="This match can no longer be moved. You can close the stranded proposal so it does not look actionable."
        />
        <CardBody className="flex flex-wrap items-center gap-3 text-sm">
          <span className="min-w-[14rem] flex-1 text-muted">
            {mine ? "You" : <strong>{view.proposer.name}</strong>} proposed{" "}
            {view.options.length === 1 ? "moving it" : `${view.options.length} new times`}.
          </span>
          <ActionForm
            action={mine ? cancelReschedule : respondReschedule}
            hidden={
              mine
                ? { requestId: view.requestId }
                : { requestId: view.requestId, response: "decline" }
            }
          >
            <SubmitButton variant="secondary" size="sm">
              {mine ? "Withdraw proposal" : "Decline proposal"}
            </SubmitButton>
          </ActionForm>
        </CardBody>
      </Card>
    );
  }

  if (view.viewer.kind === "spectator") {
    // Everyone else gets a read-only heads-up that a time change is pending,
    // so spectators/scouts aren't blindsided by a moved match.
    return (
      <div
        id={MATCH_ANCHOR.reschedule}
        className="flex scroll-mt-24 flex-wrap items-center gap-2 rounded-[var(--radius)] border border-accent/30 bg-accent/5 px-4 py-2.5 text-sm text-muted"
      >
        <span aria-hidden>⏳</span>
        <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
          The captains are agreeing a new time —{" "}
          {view.options.map((option, i) => (
            <span key={option.timeMs}>
              {i > 0 ? (i === view.options.length - 1 ? " or " : ", ") : null}
              <strong className="text-fg">
                <LocalTime
                  ts={option.timeMs}
                  variant="full"
                  initial={formatLeagueMatchTime(new Date(option.timeMs), "full")}
                />
              </strong>
            </span>
          ))}
          . The schedule stays as shown until a new time locks in.
        </span>
      </div>
    );
  }

  return (
    <ReadyCheckCard
      initialView={view}
      timeParts={Object.fromEntries(
        view.options.map((o) => [
          String(o.timeMs),
          leagueMatchTimeParts(new Date(o.timeMs)),
        ]),
      )}
      kickoffLabel={
        match.scheduledAt ? formatLeagueMatchTime(match.scheduledAt, "full") : null
      }
      composer={isCaptain ? await composerProps(match, nowMs, viewer.id) : null}
    />
  );
}

/**
 * A captain's picker when nothing is open: folded shut until wanted, and
 * opened by a jump to the card (the scoreboard's "Change the time").
 */
function ProposeCard({ composer }: { composer: ProposeTimesProps }) {
  return (
    <Card id={MATCH_ANCHOR.reschedule} className="scroll-mt-24">
      <CardHeader
        title="Reschedule"
        subtitle={
          composer.kickoffMs != null
            ? <>
                Current kickoff ·{" "}
                <strong className="text-fg">
                  <LocalTime
                    ts={composer.kickoffMs}
                    variant="full"
                    initial={formatLeagueMatchTime(new Date(composer.kickoffMs), "full")}
                  />
                </strong>
                <br />This time stands until a new one locks in.
              </>
            : "No time set yet. Offer up to three times for both teams to check."
        }
      />
      <CardBody>
        <AutoOpenDetails
          id={PICKER_ID}
          openFor={MATCH_ANCHOR.reschedule}
          className="group"
        >
          <summary className="inline-flex h-10 cursor-pointer list-none items-center gap-2 rounded-lg border border-accent/50 bg-accent/10 px-4 text-sm font-medium text-fg transition-colors hover:bg-accent/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent sm:h-9 [&::-webkit-details-marker]:hidden">
            <span aria-hidden>🗓️</span> Propose new times
            <span
              aria-hidden
              className="text-muted transition-transform group-open:rotate-180"
            >
              ▾
            </span>
          </summary>
          <div className="mt-4">
            <ProposeTimes key={`${composer.matchId}-${composer.scheduleRevision}`} {...composer} />
          </div>
        </AutoOpenDetails>
      </CardBody>
    </Card>
  );
}

/**
 * The picker's settings: quick picks that fit the calendar (other fixtures
 * and booked scrims of both teams, the playoff deadline), the custom range
 * and the rule line. The service re-checks every time it is sent.
 */
async function composerProps(
  match: MatchPageMatch,
  nowMs: number,
  viewerId: string,
): Promise<ProposeTimesProps> {
  const teamIds = [match.homeTeamId, match.awayTeamId];
  // The same lightweight reads back the custom picker beyond the quick picks.
  const margin = Math.max(FIXTURE_CONFLICT_WINDOW_MS, SCRIM_COLLISION_WINDOW_MS);
  const window = {
    gte: new Date(nowMs - margin),
    lte: new Date(nowMs + RESCHEDULE_MAX_AHEAD_MS + margin),
  };
  const [deadline, fixtures, scrims, cover, discord] = await Promise.all([
    loadRescheduleDeadline(prisma, match, match.season, nowMs),
    prisma.match.findMany({
      where: {
        seasonId: match.seasonId,
        id: { not: match.id },
        status: { in: [MATCH_STATUS.SCHEDULED, MATCH_STATUS.LIVE] },
        scheduledAt: window,
        OR: [
          { homeTeamId: { in: teamIds } },
          { awayTeamId: { in: teamIds } },
        ],
      },
      select: { scheduledAt: true },
    }),
    prisma.scrim.findMany({
      where: {
        seasonId: match.seasonId,
        status: { in: [SCRIM_STATUS.SCHEDULED, SCRIM_STATUS.LIVE] },
        scheduledAt: window,
        OR: [
          { hostTeamId: { in: teamIds } },
          { opponentTeamId: { in: teamIds } },
        ],
      },
      select: { scheduledAt: true },
    }),
    match.standins.length
      ? prisma.standinAssignment.findMany({
          where: {
            standinUserId: { in: match.standins.map((s) => s.standinUserId) },
            matchId: { not: match.id },
            match: { seasonId: match.seasonId, status: { not: MATCH_STATUS.COMPLETED } },
          },
          select: {
            standin: { select: { name: true } },
            match: { select: { scheduledAt: true, week: true } },
          },
        })
      : [],
    announcementPreview(match, nowMs),
  ]);
  const fixturesMs = fixtures.flatMap((f) => f.scheduledAt ? [f.scheduledAt.getTime()] : []);
  const scrimsMs = scrims.map((s) => s.scheduledAt.getTime());
  const suggestions = suggestRescheduleTimes({
    kickoffMs: match.scheduledAt?.getTime() ?? null,
    fallbackAnchorMs: match.season.firstMatchNight?.getTime() ?? null,
    nowMs,
    deadlineMs: deadline?.getTime() ?? null,
    busyMs: [...fixturesMs, ...scrimsMs],
    windowMs: FIXTURE_CONFLICT_WINDOW_MS,
    timeZone: LEAGUE_CONFIG.timeZone,
    count: 6,
    horizonDays: SUGGESTION_DAYS,
  });
  const calendar = {
    week: match.week, fixturesMs, scrimsMs,
    cover: cover.map(c => ({
      name: c.standin.name, week: c.match.week, kickoffMs: c.match.scheduledAt?.getTime() ?? null,
    })),
  };
  const limits = {
    calendar, minTs: nowMs, maxTs: deadline ? deadline.getTime() - 60_000 : null,
    kickoffMs: match.scheduledAt?.getTime() ?? null,
  };
  // Overlap is an optional hint. A busy availability read must not take the
  // ordinary calendar or rescheduling controls away from the captain.
  const overlap = await sharedTimes(match, viewerId, nowMs, ts =>
    !timeProblem(ts, limits) && !coverClashes(ts, calendar).length,
  ).catch(() => null);
  return {
    matchId: match.id,
    scheduleRevision: match.scheduleRevision,
    discord,
    calendar,
    ...(overlap && { overlaps: {
      minutes: overlap.minutes,
      options: overlap.options.map(o => ({ ...o, parts: leagueMatchTimeParts(new Date(o.ts)) })),
    } }),
    standins: match.standins.map((s) => s.standin.name),
    suggestions: suggestions.map((ts) => ({
      ts,
      parts: leagueMatchTimeParts(new Date(ts)),
      // "1 hr later", "2 days earlier": how the pick sits against the kickoff.
      offset: kickoffOffsetLabel(
        ts,
        match.scheduledAt?.getTime() ?? null,
        LEAGUE_CONFIG.timeZone,
      ),
    })),
    minTs: nowMs,
    // The browser keeps the custom time a minute inside the deadline.
    maxTs: deadline ? deadline.getTime() - 60_000 : null,
    deadline: deadline
      ? { ts: deadline.getTime(), label: formatLeagueMatchTime(deadline, "full") }
      : null,
    kickoffMs: match.scheduledAt?.getTime() ?? null,
  };
}

/** Read-only hint. No webhook address crosses the client boundary and only
 * the action can claim a mention window. Keep scheduling usable on failure. */
async function announcementPreview(
  match: Pick<MatchPageMatch, "id" | "scheduleRevision">,
  nowMs: number,
): Promise<ProposeTimesProps["discord"]> {
  if (!discordMutationsAllowed()) return "off";
  try {
    const [webhook, last] = await Promise.all([
      getWebhookUrl(),
      getSetting(readyCheckRosterPingKey(match.id, match.scheduleRevision)),
    ]);
    if (!webhook) return "off";
    const until = last && Date.parse(last) + READY_CHECK_ROSTER_PING_SECONDS * 1000;
    return until && until >= nowMs ? { mutedUntil: until } : { mutedUntil: null };
  } catch {
    return "unknown";
  }
}
