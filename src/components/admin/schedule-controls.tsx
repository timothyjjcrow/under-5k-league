import type { ReactNode } from "react";
import Link from "@/components/app-link";
import { prisma } from "@/lib/prisma";
import { parseRescheduleOptions } from "@/lib/reschedule-ready-check";
import { MATCH_PHASE, MATCH_STATUS, SEASON_STATUS } from "@/lib/constants";
import { NIGHT_TOOLS_ID } from "@/lib/admin-fixture-review";
import { MoveMatchNight } from "@/components/admin/move-match-night";
import { cancelReschedule } from "@/app/actions/reschedule";
import { formatLeagueMatchTime } from "@/lib/match-time";
import { formatLeagueTime } from "@/lib/zoned-time";
import { LocalTime } from "@/components/local-time";
import { SeasonFormatBuilder } from "@/components/admin/season-format-builder";
import { SeasonFormatControls } from "@/components/admin/season-format-controls";
import { parseBreakDates } from "@/lib/season-breaks";
import { bracketShapeProblem, projectPlayoffField } from "@/lib/playoff-field";
import { parseFormatConfig, rosterAverageMmr } from "@/lib/season-format";
import { formatToken } from "@/lib/season-builder";
import { groupConversionPlans } from "@/lib/group-conversion";
import { GroupConversion } from "@/components/admin/group-conversion";
import { regularScheduleRevision } from "@/lib/schedule-revision";
import {
  matchCorrectionContext,
  matchResultsOpen,
  postAuctionWorkOpen,
} from "@/lib/league-lifecycle";
import {
  nextRegularKickoff,
  regularResultsDue,
  regularSeasonStatus,
  pendingResultsMessage,
} from "@/lib/schedule-status";
import {
  MatchResultRow,
  MatchRowsHelp,
  resultsLockNote,
} from "@/components/admin-match-tools";
import { adminMatchRowId, matchAnchorPath, MATCH_ANCHOR } from "@/lib/match-anchors";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { Badge, Card, CardBody, CardHeader, textLink } from "@/components/ui";
import type { AdminData, Season } from "@/components/admin/season-admin-data";
import { seasonFormatEditState } from "@/components/admin/season-admin-rules";
import { SeasonBreaks } from "@/components/admin/season-breaks-section";

export function ScheduleControls({
  season,
  data,
  nowMs,
}: {
  season: Season;
  data: AdminData;
  nowMs: number;
}) {
  const status = regularSeasonStatus(data.matches);
  // Only fixtures past kickoff (or live) are missing a result.
  const resultsDue = regularResultsDue(data.matches, nowMs);
  const due = regularSeasonStatus(resultsDue);
  const nextKickoff = nextRegularKickoff(data.matches, nowMs);
  const regularMatches = data.matches.filter((m) => m.phase === "REGULAR");
  const regularCount = regularMatches.length;
  const regularResultsOpen = matchResultsOpen(
    season.status,
    MATCH_PHASE.REGULAR,
  );
  const tiebreakerMatches = data.matches.filter(
    (m) => m.phase === "TIEBREAKER",
  );
  const playoffField = projectPlayoffField(data.teams, data.matches, season);
  const reviewField = playoffField.eligibleTeamIds.length < 2 ||
    !!bracketShapeProblem(playoffField) || parseFormatConfig(season.formatConfig).kind === "UNREADABLE";
  // The fixtures these forms show: a rebuild refuses if another admin's
  // generate or rebuild replaced them since (regularScheduleRevision).
  const scheduleRevision = regularScheduleRevision(regularMatches.map((match) => match.id));
  const collateral = data.collateral;
  // What a regenerate destroys, for every confirm that rebuilds fixtures.
  const regenerateConsequences = [
    ...(collateral.rsvps ? [`${collateral.rsvps} player check-in(s) are cleared.`] : []),
    ...(collateral.picks ? [`${collateral.picks} pick'em pick(s) are deleted.`] : []),
    ...(collateral.covers
      ? [
          `${collateral.covers} standin booking(s) are cancelled — captains will have to arrange that cover again.`,
        ]
      : []),
    ...(collateral.requests
      ? [
          `${collateral.requests} waiting standin request(s) are cancelled — captains will have to ask again.`,
        ]
      : []),
    ...(collateral.proposals
      ? [`${collateral.proposals} open reschedule proposal(s) are cancelled.`]
      : []),
  ];
  const lastRegularWeek = regularMatches.reduce(
    (max, match) => Math.max(max, match.week),
    0,
  );
  const draftStatus = data.draft?.status ?? null;
  const scheduleEditingOpen = postAuctionWorkOpen(season.status, draftStatus);
  const scheduleEditingLockedReason = scheduleEditingOpen
    ? null
    : season.status === SEASON_STATUS.COMPLETE
      ? "The completed season is read-only. Use the postseason or phase recovery controls before changing fixtures."
      : season.status === SEASON_STATUS.SIGNUPS
        ? "Fixtures open after captain setup and the auction are complete."
        : season.status === SEASON_STATUS.DRAFT
          ? "Finish the auction before generating or moving fixtures."
          : "Fixture editing is locked in the current league phase.";
  const resultsLanded =
    status.completed > 0 ||
    data.matches.some((match) => match.games.length > 0);
  const withdrawnTeams = data.teams.filter((team) => team.withdrawn);
  const scheduleGenerationLockedReason =
    scheduleEditingLockedReason ??
    (resultsLanded
      ? "A regular-season result or imported game already exists. Edit matches individually."
      : withdrawnTeams.length > 0
        ? `${withdrawnTeams.map((team) => team.name).join(", ")} ${withdrawnTeams.length === 1 ? "is" : "are"} withdrawn. Reinstate ${withdrawnTeams.length === 1 ? "that team" : "those teams"} before generating or replacing the round robin.`
        : data.teams.length < 2
          ? "At least two drafted teams are required before a schedule can be generated."
          : null);
  // The same predicate saveSeasonFormat runs in its transaction.
  const formatState = seasonFormatEditState(season, data);
  // The tools that reshape the schedule: the season builder (Generate or
  // Regenerate while no result exists), its groups, and the breaks.
  const tools = (
    <>
        {season.status === SEASON_STATUS.REGULAR_SEASON &&
          regularCount === data.matches.length && regularCount > 0 && (
          <GroupOptions season={season} data={data} nowMs={nowMs} resultsLanded={resultsLanded} />
        )}
        {formatState.mode !== "LOCKED" ? (
          <div className="mb-3">
            <SeasonFormatBuilder
              // Not keyed: a save or rebuild resets the picks inside the
              // card, which keeps a typed First match night.
              placement="schedule"
              season={{
                id: season.id,
                name: season.name,
                formatConfig: season.formatConfig,
                updatedAt: season.updatedAt.toISOString(),
              }}
              teamGroupKeys={data.teams.map((team) => team.groupKey)}
              mode={formatState.mode}
              countFinal={formatState.countFinal}
              regularCount={regularCount}
              scheduleRevision={scheduleRevision}
              generateLockedReason={scheduleGenerationLockedReason}
              firstMatchNightTs={season.firstMatchNight?.getTime() ?? null}
              breakDates={parseBreakDates(season.breakDates)}
              nowMs={nowMs}
              regenerateConsequences={regenerateConsequences}
            />
          </div>
        ) : null}
        <SeasonFormatControls
          season={season}
          teams={data.teams}
          firstMatchNight={season.firstMatchNight}
          lastRegularWeek={lastRegularWeek}
          lastTiebreakerWeek={Math.max(0, ...data.matches.filter(m => m.phase === MATCH_PHASE.TIEBREAKER).map(m => m.week))}
          scheduleRevision={scheduleRevision}
          regenerateOpen={!scheduleGenerationLockedReason && regularCount > 0}
          regenerateConsequences={regenerateConsequences}
        />
        <div className="mt-3">
          <SeasonBreaks season={season} data={data} nowMs={nowMs} />
        </div>
    </>
  );
  const openWeeks = data.matches.filter(m => m.status === MATCH_STATUS.SCHEDULED);
  const names = new Map(data.teams.map(team => [team.id, team.name]));
  const moveNight = scheduleEditingOpen && openWeeks.length > 0 ? (
    <MoveMatchNight
      seasonId={season.id}
      matches={openWeeks.map(m => ({
        id: m.id,
        week: m.week,
        scheduledAt: m.scheduledAt,
        scheduleRevision: m.scheduleRevision,
        name: `${names.get(m.homeTeamId) ?? "?"} vs ${names.get(m.awayTeamId) ?? "?"}`,
        checkins: m.availability.length,
        covers: m.standins.length,
        proposals: m.reschedules.filter(request => request.status === "PENDING").length,
      }))}
    />
  ) : null;
  const firstOpenWeek = status.weeks.find(w => w.pending > 0)?.week;
  return (
    <Card>
      <CardHeader
        headingLevel={2}
        title="Schedule & results"
        subtitle={
          regularCount === 0
            ? "Choose the season's layout and generate the schedule."
            : "Enter results by week. Open Schedule tools to move kickoffs, add breaks or edit the format."
        }
        action={
          // The lock reason sits where the control would be, not in a banner
          // over the card: once any result exists it is true all season.
          // Until then the season builder below holds Generate.
          formatState.mode === "LOCKED" ? (
            <p className="max-w-sm text-xs text-muted">
              {regularCount > 0 ? "Regenerate schedule" : "Generate schedule"}{" "}
              is unavailable:{" "}
              {scheduleGenerationLockedReason ?? formatState.lockReason}
            </p>
          ) : null
        }
      />
      <CardBody>
        {/* Before the round robin exists, building it is the job: the
            builder leads. After, results do, and the tools that reshape the
            schedule fold under the weeks. */}
        {regularCount === 0 ? tools : null}
        {data.matches.length === 0 ? (
          <p className="mt-3 text-sm text-muted">
            No fixtures have been generated for this season.
          </p>
        ) : (
          <div className="mt-3 space-y-2">
            {status.total > 0 ? (
              <div
                className={`rounded-lg border px-3 py-2 text-sm ${
                  due.pending > 0
                    ? "border-accent/40 bg-accent/10"
                    : status.pending > 0
                      ? "border-line bg-surface-2/30"
                      : "border-success/40 bg-success/10 text-success"
                }`}
              >
                {/* `status` counts REGULAR matches only, so once the last one
                    is in this line was true forever — it kept telling the admin
                    to "start the playoffs" all through the postseason and next
                    to a crowned champion, pointing at a button that by then says
                    RESET and deletes the whole bracket. Branch on the phase. */}
                {/* Only fixtures past kickoff are missing a result; on day
                    one every fixture is still to play, and "15 matches still
                    need results, enter them" asked for scores nobody had. */}
                {due.pending > 0
                  ? `⏳ ${pendingResultsMessage(due)} Enter them to keep standings & seeding correct.`
                  : status.pending > 0
                    ? `${status.pending} regular-season fixture${status.pending === 1 ? "" : "s"} still to play${
                        nextKickoff
                          ? `. Week ${nextKickoff.week} kicks off ${formatLeagueTime(nextKickoff.at)}`
                          : ""
                      }. Results are due from kickoff.`
                    : season.status === SEASON_STATUS.PLAYOFFS
                      ? `✓ All ${status.total} regular-season results in — the bracket is running. Enter playoff scores in the Playoffs card.`
                      : season.status === SEASON_STATUS.COMPLETE
                        ? `✓ Season complete — all ${status.total} regular-season results recorded.`
                        : reviewField
                          ? `All ${status.total} results in. Review the playoff field before seeding.`
                        : !playoffField.tiebreakers.resolved || playoffField.seedingDeadHeatTeamIds.length > 0 ||
                            playoffField.tiebreakers.error
                          ? `All ${status.total} regular-season results in. Resolve remaining ties before starting playoffs.`
                          : `✓ All ${status.total} results in — ready to start the playoffs.`}
                {regularResultsOpen && resultsDue.length > 0 ? (
                  <a href={`#${adminMatchRowId(resultsDue[0].id)}`} className={textLink("my-0 flex min-h-11 items-center font-medium underline underline-offset-2")}>
                    Go to first outstanding result ↓
                  </a>
                ) : null}
                {status.allComplete && season.status === SEASON_STATUS.REGULAR_SEASON ? (
                  <a href="#adm-playoffs" className={textLink("flex min-h-11 items-center font-medium")}>
                    {playoffField.tiebreakers.resolved ? "Review playoff seeds" : "Check tiebreaker setup"} ↓
                  </a>
                ) : null}
              </div>
            ) : null}
            <MatchRowsHelp
              id="adm-import-help-regular"
              seasonStatus={season.status}
              draftStatus={draftStatus}
              canImport={
                regularResultsOpen &&
                tiebreakerMatches.length === 0 &&
                status.pending > 0
              }
              hasScheduled={regularMatches.some(
                (m) => m.status === MATCH_STATUS.SCHEDULED,
              )}
              notes={[
                regularCount > 0
                  ? resultsLockNote(season.status, MATCH_PHASE.REGULAR)
                  : null,
                regularResultsOpen && tiebreakerMatches.length > 0
                  ? "Tiebreaker games depend on the regular-season results. Use Reset tiebreaker week in the Playoffs card before correcting one."
                  : null,
              ]}
            />
            <PendingReschedules seasonId={season.id} teams={data.teams} />
            {/* Regular season, grouped by week — completed weeks collapse so
                the enter-scores workflow starts at the week that needs it.
                One ruled box: a bordered box per week spent a gap on each. */}
            {status.weeks.length > 0 ? (
            <div className="divide-y divide-line rounded-lg border border-line">
            {status.weeks.map((w) => {
              const weekMatches = data.matches.filter(
                (m) => m.phase === "REGULAR" && m.week === w.week,
              );
              return (
                <details
                  key={`w${w.week}`}
                  open={w.week === firstOpenWeek || w.week === nextKickoff?.week || due.weeks.some(pending => pending.week === w.week)}
                >
                  <summary className="min-h-11 cursor-pointer px-3 py-3 text-sm font-medium hover:bg-surface-2">
                    Week {w.week}
                    <span className="ml-2 text-xs font-normal text-muted">
                      {w.completed}/{w.total} entered
                      {due.weeks.some((pending) => pending.week === w.week) ? (
                        <span className="ml-2 font-medium text-accent">Result due</span>
                      ) : null}
                    </span>
                    {w.pending === 0 ? (
                      <Badge tone="success" className="ml-2">
                        done
                      </Badge>
                    ) : null}
                  </summary>
                  <div className="space-y-2 px-3 pb-3">
                    {weekMatches.map((m) => (
                      <UpcomingFold key={m.id} m={m} names={names} nowMs={nowMs}>
                      <MatchResultRow
                        key={m.id}
                        id={adminMatchRowId(m.id)}
                        m={m}
                        teams={data.teams}
                        expectedActiveSeasonId={season.id}
                        seasonStatus={season.status}
                        leagueId={season.dotaLeagueId}
                        nowMs={nowMs}
                        draftStatus={data.draft?.status ?? null}
                        championTeamId={season.championTeamId}
                        {...matchCorrectionContext(m, data.matches)}
                        laterRoundNote="none"
                        importHelpId="adm-import-help-regular"
                        label={
                          <Link
                            href={`/matches/${m.id}`}
                            className={textLink("w-14 shrink-0 text-xs")}
                          >
                            Wk {m.week}
                          </Link>
                        }
                      />
                      </UpcomingFold>
                    ))}
                  </div>
                </details>
              );
            })}
            </div>
            ) : null}
          </div>
        )}
        {regularCount > 0 || moveNight ? (
          <details className="group mt-3 rounded-lg border border-line px-3 py-1 text-sm">
            <summary className="flex min-h-11 cursor-pointer list-none flex-wrap items-center gap-x-2 font-medium [&::-webkit-details-marker]:hidden">
              Schedule tools
              <span className="text-xs font-normal text-muted">
                {regularCount > 0
                  ? "move a match night, breaks, the season format and groups"
                  : "move a match night"}
              </span>
              <span
                aria-hidden
                className="ml-auto text-muted transition-transform group-open:rotate-180"
              >
                ▾
              </span>
            </summary>
            <div id={NIGHT_TOOLS_ID} className="scroll-mt-40 space-y-3 pb-3 lg:scroll-mt-56">
              {moveNight}
              {regularCount > 0 ? tools : null}
            </div>
          </details>
        ) : null}
      </CardBody>
    </Card>
  );
}

/**
 * A fixture still ahead is one line, "Home vs Away · kickoff", with its
 * controls (an early ruling, cover, the kickoff) behind it. From kickoff, or
 * with no time set, the row stays open: it may need something. The row keeps
 * its own id inside, so every link to it (revealSection) opens the fold.
 */
function UpcomingFold({ m, names, nowMs, children }: {
  m: AdminData["matches"][number];
  names: Map<string, string>;
  nowMs: number;
  children: ReactNode;
}) {
  const upcoming =
    m.status === MATCH_STATUS.SCHEDULED && m.scheduledAt && m.scheduledAt.getTime() > nowMs
      ? m.scheduledAt
      : null;
  // One element whatever the state: a row that swapped wrappers as its result
  // saved would remount its form, and the form's toast with it.
  return (
    <details
      open={!upcoming}
      data-upcoming-match={upcoming ? m.id : undefined}
      className={upcoming ? "group/row rounded-lg border border-line" : undefined}
    >
      <summary hidden={!upcoming} className={upcoming ? "flex min-h-11 cursor-pointer list-none flex-wrap items-center gap-x-2 px-3 py-2 text-sm hover:bg-surface-2 [&::-webkit-details-marker]:hidden" : undefined}>
        <span className="min-w-0 font-medium [overflow-wrap:anywhere]">
          {`${names.get(m.homeTeamId) ?? "?"} vs ${names.get(m.awayTeamId) ?? "?"}`}
        </span>
        {upcoming ? (
          <span className="text-xs text-muted">
            <LocalTime ts={upcoming.getTime()} variant="full" initial={formatLeagueMatchTime(upcoming, "full")} />
          </span>
        ) : null}
        <span aria-hidden className="ml-auto text-muted transition-transform group-open/row:rotate-180">▾</span>
      </summary>
      <div className={upcoming ? "px-2 pb-2" : undefined}>{children}</div>
    </details>
  );
}

// Only load full dependency counts when an eight-team table can be converted.
// A generated season uses the main builder until results lock its format.
async function GroupOptions({ season, data, nowMs, resultsLanded }: {
  season: Season;
  data: AdminData;
  nowMs: number;
  resultsLanded: boolean;
}) {
  const stored = parseFormatConfig(season.formatConfig);
  const props = {
    id: season.id, name: season.name, firstNight: season.firstMatchNight,
    expectedFormat: formatToken(season.formatConfig), updatedAt: season.updatedAt.toISOString(),
  };
  if (stored.kind === "CUSTOM" && stored.knobs.doubleElimination && resultsLanded) {
    return <GroupConversion key={props.updatedAt} season={props} initial={stored.knobs.doubleElimination} />;
  }
  if (resultsLanded || data.teams.length !== 8 || data.matches.length !== 28 || data.teams.some(t => t.groupKey || t.withdrawn)) return null;
  const matches = await prisma.match.findMany({ where: { seasonId: season.id }, include: { _count: true } });
  const plans = groupConversionPlans(season, data.teams, matches, nowMs);
  if (!plans.length) return null;
  const mmr = new Map(data.players.map(p => [p.userId, p.mmr]));
  const names = new Map(data.teams.map(t => [t.id, t.name]));
  const averages = new Map(data.teams.map(t => [t.id,
    rosterAverageMmr(t.members.map(member => mmr.get(member.userId) ?? 0)),
  ]));
  const average = (ids: string[]) => ids.every(id => averages.get(id) != null)
    ? rosterAverageMmr(ids.map(id => averages.get(id)!)) : null;
  const describe = (ids: string[]) =>
    `${names.get(ids[0])} vs ${names.get(ids[1])} · ${names.get(ids[2])} vs ${names.get(ids[3])}`;
  const draws = plans.map(({ groupA, groupB, blocked, claim, moves, picks, checkins }) => {
    const averageA = average(groupA);
    const averageB = average(groupB);
    return {
      claim, picks, checkins, a: describe(groupA), b: describe(groupB), blocked, moves, averageA, averageB,
      gap: averageA != null && averageB != null ? Math.abs(averageA - averageB) : 0,
    };
  }).sort((x, y) => x.blocked.length - y.blocked.length || x.checkins - y.checkins || x.picks - y.picks || x.gap - y.gap ||
      (y.averageA ?? 0) - (x.averageA ?? 0));
  return <GroupConversion key={props.updatedAt} season={props} draws={draws} />;
}

// Open captain reschedule proposals — admins see the whole queue and can
// clear a stuck one (cancelReschedule allows admins as well as proposers).
async function PendingReschedules({
  seasonId,
  teams,
}: {
  seasonId: string;
  teams: { id: string; name: string }[];
}) {
  const pending = await prisma.rescheduleRequest.findMany({
    where: { match: { seasonId }, status: "PENDING" },
    include: {
      proposedBy: { select: { name: true } },
      match: true,
    },
    orderBy: { createdAt: "asc" },
  });
  if (pending.length === 0) return null;
  const name = (id: string) => teams.find((t) => t.id === id)?.name ?? "?";
  return (
    <div className="space-y-1.5 rounded-lg border border-accent/40 bg-accent/10 p-3 text-xs">
      <div className="font-medium">
        ⏳ {pending.length} reschedule proposal
        {pending.length === 1 ? "" : "s"} awaiting a captain
      </div>
      {pending.map((r) => (
        <div key={r.id} className="flex flex-wrap items-center gap-2">
          <span className="min-w-0 flex-1">
            <Link href={matchAnchorPath(r.matchId, MATCH_ANCHOR.reschedule)} className={textLink("inline-block py-2 [overflow-wrap:anywhere]")}>
              Wk {r.match.week} · {name(r.match.homeTeamId)} vs {name(r.match.awayTeamId)}
            </Link>{" "}·{" "}
            <strong>{r.proposedBy.name}</strong> proposes{" "}
            {parseRescheduleOptions(r.options, r.proposedTime).map((ts, i, all) => (
              <span key={ts}>
                {i > 0 ? (i === all.length - 1 ? " or " : ", ") : null}
                <LocalTime
                  ts={ts}
                  variant="full"
                  initial={formatLeagueMatchTime(new Date(ts), "full")}
                />
              </span>
            ))}
          </span>
          <ActionForm action={cancelReschedule} hidden={{ requestId: r.id }}>
            <SubmitButton
              variant="secondary"
              confirm={`Clear the proposed times for ${name(r.match.homeTeamId)} vs ${name(r.match.awayTeamId)}? The existing kickoff stays in place and no Discord post goes out.`}
            >
              Clear
            </SubmitButton>
          </ActionForm>
        </div>
      ))}
    </div>
  );
}
