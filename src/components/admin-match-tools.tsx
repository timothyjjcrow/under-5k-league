import { loadMatchStandinPool } from "@/lib/standin-pool";
import { adminHref } from "@/lib/admin-tabs";
import type { Prisma } from "@prisma/client";
import Link from "@/components/app-link";
import { prisma } from "@/lib/prisma";
import {
  MATCH_PHASE,
  MATCH_STATUS,
  REGISTRATION_STATUS,
  REGISTRATION_TYPE,
  SEASON_STATUS,
} from "@/lib/constants";
import { MATCH_FINDER_ID, partialSeries, scoreRevision } from "@/lib/admin-fixture-review";
import {
  adminMayAgreeToRequest,
  matchCoverIssues,
  uncoveredByRequest,
} from "@/lib/admin-sections";
import {
  matchCorrectionContext,
  matchLogisticsOpen,
  matchResultsOpen,
  postAuctionWorkOpen,
  standinAssignmentOpen,
} from "@/lib/league-lifecycle";
import { MATCH_ANCHOR, adminMatchRowId } from "@/lib/match-anchors";
import { formatLeagueMatchTime } from "@/lib/match-time";
import { getSeasonDraftStatus } from "@/lib/queries";
import { type AutoCheck, autoCheckCopy, autoCheckStatus } from "@/lib/result-sync";
import {
  type StandinBooking,
  coverChoices,
  coverBaselineMmr,
  namedCoverBaseline,
  seatValue,
  standinApprovalReason,
  standinMmrLabel,
  standinPickerBlock,
} from "@/lib/standin";
import {
  parseSingleTiebreakerSlot,
  parseTiebreakerStage,
} from "@/lib/tiebreaker-format";
import { cn } from "@/lib/utils";
import {
  approveStandinRequestAsAdmin,
  assignStandin,
  declineStandinRequestAsAdmin,
  removeStandin,
  withdrawStandinRequestAsAdmin,
} from "@/app/actions/admin-roster";
import type { StandinRequestView } from "@/lib/standin-service";
import type { DotaAccountIdentity } from "@/lib/dota-account";
import {
  lockedStandinBookings,
  standinLockLabel,
  type StandinBookingLock,
} from "@/lib/standin-series";
import {
  autoDetectAction,
  importGameAction,
  recordResult,
  removeGame,
  reopenMatch,
  setMatchTime,
} from "@/app/actions/admin-schedule-results";
import { cancelReschedule } from "@/app/actions/reschedule";
import { parseRescheduleOptions } from "@/lib/reschedule-ready-check";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { AutoOpenDetails } from "@/components/auto-open-details";
import { ScoreEditor, KickoffEditor } from "@/components/admin/fixture-editor";
import { LocalTime } from "@/components/local-time";
import { MatchImportControls } from "@/components/match-import-controls";
import { CoverPicker, type CoverTarget } from "@/components/admin/cover-picker";
import { Badge, Card, LinkArrow, textLink } from "@/components/ui";

/**
 * One match's admin controls, shared by /admin and the match page.
 *
 * /admin's Needs attention list used to link each item to the public match
 * page, which had no admin controls, so fixing "result overdue" or "no kickoff
 * set" meant going back to /admin and hunting for the same fixture in a very
 * long page. The row and the standin block below are the SAME components on
 * both pages: same server actions, same confirms, same capability gates. Only
 * where they render differs.
 */

/** The fields a result row reads from a fixture. */
export type AdminResultRowMatch = {
  id: string;
  scheduleRevision: number;
  homeTeamId: string;
  awayTeamId: string;
  phase: string;
  status: string;
  bestOf: number;
  bracketSlot: string | null;
  forfeit: boolean;
  winnerTeamId: string | null;
  homeScore: number;
  awayScore: number;
  scheduledAt: Date | null;
  /** The automatic result check's clock (autoCheckStatus). */
  autoSyncedAt: Date | null;
  autoSyncAttempts: number;
  games: {
    id: string;
    dotaMatchId: string;
    winnerTeamId: string | null;
    durationSecs: number;
  }[];
};

type StandinBlockTeam = {
  id: string;
  name: string;
  /** Who captains it: an admin captaining the asking team gets no "agree"
   *  (adminMayAgreeToRequest). Both callers load it. */
  captainId?: string;
  members: { userId: string; user: { name: string } }[];
};

type StandinBlockAssignment = {
  id: string;
  matchId: string;
  teamId: string;
  standinUserId: string;
  replacingUserId: string | null;
  /** The Dota account too: lockedStandinBookings reads the box scores for it. */
  standin: { name: string } & DotaAccountIdentity;
  replaced: { name: string } | null;
};

/** Unrostered players and standin signups on the admin overview.
 * The fixture picker adds eligible playoff volunteers from the roster. */
export function adminStandinPoolWhere(
  seasonId: string,
): Prisma.RegistrationWhereInput {
  return {
    seasonId,
    status: REGISTRATION_STATUS.ACTIVE,
    OR: [
      { type: REGISTRATION_TYPE.STANDIN },
      {
        type: REGISTRATION_TYPE.PLAYER,
        user: { teamMemberships: { none: { seasonId } } },
      },
    ],
  };
}

/**
 * When the scheduled worker next looks for this match's games, or why it
 * won't, so an admin can tell "it's coming in 3 minutes" from "it will never
 * run" before pressing Auto-fetch games.
 */
export function AutoCheckLine({
  check,
  className = "",
}: {
  check: AutoCheck;
  className?: string;
}) {
  const copy = autoCheckCopy(check);
  return (
    <p
      data-testid="auto-check"
      className={`text-xs ${copy.problem ? "text-danger" : "text-muted"} ${className}`}
    >
      {copy.lead}
      {copy.at != null ? (
        <LocalTime
          ts={copy.at}
          variant="short"
          initial={formatLeagueMatchTime(new Date(copy.at), "short")}
        />
      ) : null}
      {copy.tail}
    </p>
  );
}

/** Why a decided playoff series is read-only, said once where a card lists
 *  several (the rows then print the short form). */
export const LATER_ROUND_NOTE =
  "A series that already advanced a later playoff round is read-only, because changing its winner would strand the teams downstream. Use Reset playoffs under “Fix the bracket” to reseed the full bracket before correcting one.";

/** Why a phase's results can't be corrected right now, or null if they can. */
export function resultsLockNote(seasonStatus: string, phase: string): string | null {
  if (matchResultsOpen(seasonStatus, phase)) return null;
  if (phase === MATCH_PHASE.REGULAR)
    return "Regular-season results are read-only outside the Regular season phase. Move the phase back and reseed before correcting one.";
  if (phase === MATCH_PHASE.TIEBREAKER)
    return "Tiebreaker results are read-only once playoffs begin. Return to Regular season before correcting one.";
  return "Playoff results are read-only unless the season is in Playoffs.";
}

/**
 * The help every result row used to repeat, printed ONCE above a card's
 * match rows. Each row's match-id field points aria-describedby at `id`, so
 * a screen reader still hears the import hint on every field.
 */
export function MatchRowsHelp({
  id,
  seasonStatus,
  draftStatus,
  canImport,
  hasScheduled,
  notes = [],
}: {
  id: string;
  seasonStatus: string;
  draftStatus: string | null;
  /** Some row below shows the Auto-fetch / Add game controls. */
  canImport: boolean;
  /** Some row below is still SCHEDULED, so its kickoff matters. */
  hasScheduled: boolean;
  /** Card-wide reasons rows are read-only, said once instead of per row. */
  notes?: (string | null)[];
}) {
  const kickoffOpen = postAuctionWorkOpen(seasonStatus, draftStatus);
  const kickoffNote = !hasScheduled
    ? null
    : kickoffOpen
      ? "Changing a kickoff clears check-ins and pending time proposals. Discord can notify the captains and booked standins."
      : seasonStatus === SEASON_STATUS.COMPLETE
        ? "Kickoff times are locked because the completed season is read-only."
        : seasonStatus === SEASON_STATUS.SIGNUPS ||
            seasonStatus === SEASON_STATUS.DRAFT
          ? "Kickoff times can be edited once the auction is complete."
          : "Kickoff times are locked in the current league phase.";
  const lines = [...new Set(notes.filter((n): n is string => !!n))];
  return (
    <div className="space-y-1 text-xs text-muted">
      {canImport ? (
        <details>
          <summary className="min-h-11 cursor-pointer py-3 font-medium text-fg">
            How scores, imports and Discord updates work
          </summary>
          <p id={id}>
            Select a score to fill both boxes, then confirm the final result. Saving a final stops imports for that series and can announce the result on Discord.
            Auto-fetch games needs players to expose public match data. Add game accepts a Dota match ID or an OpenDota or Dotabuff match URL.
          </p>
          {kickoffNote ? <p className="mt-1">{kickoffNote}</p> : null}
        </details>
      ) : kickoffNote ? <p>{kickoffNote}</p> : null}
      {lines.map((line) => (
        <p key={line}>{line}</p>
      ))}
    </div>
  );
}

// One match's result + scheduling + imported-games controls. /admin renders
// one per fixture (Schedule & results, Tiebreakers); the match page renders
// the same row inside its Admin tools card.
export function MatchResultRow({
  m,
  teams,
  label,
  expectedActiveSeasonId,
  seasonStatus,
  leagueId,
  nowMs,
  draftStatus,
  championTeamId,
  correctionBlockedByLaterRound,
  isSoleLatestPlayoffSeries,
  laterRoundNote = "full",
  importHelpId,
  id,
  idPrefix = "",
  captainImportOnPage = false,
}: {
  m: AdminResultRowMatch;
  teams: { id: string; name: string }[];
  label: React.ReactNode;
  expectedActiveSeasonId: string;
  seasonStatus: string;
  /** The season's Valve league id: its feed runs before player-account scans. */
  leagueId: string | null;
  nowMs: number;
  draftStatus: string | null;
  championTeamId: string | null;
  correctionBlockedByLaterRound: boolean;
  isSoleLatestPlayoffSeries: boolean;
  /**
   * How much of the "a later round depends on this" explanation the ROW
   * prints: "full" when it is the only place it appears, "short" when the
   * card has printed the full version once above, "none" when every row in
   * the card shares it (the card's note says it for all of them).
   */
  laterRoundNote?: "full" | "short" | "none";
  /** The card's <MatchRowsHelp> id, which the match-id field points at. */
  importHelpId?: string;
  /** The row's anchor on /admin (adminMatchRowId), so a link can land on it. */
  id?: string;
  /** Prefixes the row's input ids where another copy of a control may share
   *  the page (the match page's captain card for an admin who captains). */
  idPrefix?: string;
  /** The viewer captains this match and the page already shows their own
   *  Auto-fetch games / Add game in Captain tools: point there instead of a
   *  second, identically named form (one control, one name). */
  captainImportOnPage?: boolean;
}) {
  const home = teams.find((t) => t.id === m.homeTeamId);
  const away = teams.find((t) => t.id === m.awayTeamId);
  const resultOpen = matchResultsOpen(seasonStatus, m.phase);
  const resultCorrectionOpen = resultOpen && !correctionBlockedByLaterRound;
  const importedFinal =
    m.games.length > 0 && m.status === MATCH_STATUS.COMPLETED && !m.forfeit;
  const { playedHome, playedAway, canFinishWithoutStats, partialFinal } = partialSeries(m);
  const championIsFinalParticipant =
    seasonStatus === SEASON_STATUS.COMPLETE &&
    m.phase === MATCH_PHASE.FINAL &&
    m.status === MATCH_STATUS.COMPLETED &&
    championTeamId != null &&
    (championTeamId === m.homeTeamId || championTeamId === m.awayTeamId);
  const championshipFinalCorrection =
    championIsFinalParticipant && isSoleLatestPlayoffSeries;
  const crownedGrandFinal =
    championshipFinalCorrection && m.winnerTeamId === championTeamId;
  const conflictingChampionFinal =
    championshipFinalCorrection && m.winnerTeamId !== championTeamId;
  const unresolvedCompletedFinal =
    seasonStatus === SEASON_STATUS.COMPLETE &&
    m.phase === MATCH_PHASE.FINAL &&
    m.status === MATCH_STATUS.COMPLETED &&
    !championshipFinalCorrection;
  const canReopenManual =
    (m.games.length === 0 || partialFinal) &&
    (resultCorrectionOpen || championshipFinalCorrection);
  const canCorrectImported =
    resultCorrectionOpen || championshipFinalCorrection;
  const logisticsOpen = matchLogisticsOpen(seasonStatus, draftStatus, m.status);
  const kickoffPassed = !!m.scheduledAt && m.scheduledAt.getTime() <= nowMs;
  // Phase-wide reasons ("until the Regular season starts") would repeat on
  // every row of a freshly generated schedule; only per-match ones show here.
  const autoCheck = autoCheckStatus(
    m,
    { status: seasonStatus, dotaLeagueId: leagueId },
    nowMs,
  );
  const rowAutoCheck =
    autoCheck &&
    !(autoCheck.kind === "none" && autoCheck.reason !== "no-kickoff")
      ? autoCheck
      : null;
  // Only what is true of THIS row. The phase-wide "results are read-only"
  // reasons are printed once by the card (<MatchRowsHelp>): on a finished
  // season every regular row used to repeat the same paragraph.
  const resultKey = scoreRevision(m);
  const rowNote = correctionBlockedByLaterRound
    ? laterRoundNote === "none"
      ? null
      : laterRoundNote === "short"
        ? "Read-only: a later round depends on this result."
        : m.phase === MATCH_PHASE.REGULAR ||
            m.phase === MATCH_PHASE.TIEBREAKER
          ? "Tiebreaker fixtures depend on this result. Use Reset tiebreaker week in the Playoffs controls before correcting it."
          : LATER_ROUND_NOTE
    : !resultOpen
      ? m.phase !== MATCH_PHASE.FINAL
        ? null
        : crownedGrandFinal
          ? "This result crowned the champion. Use the grand-final correction below to retract the title and reopen only this series."
          : conflictingChampionFinal
            ? "The stored champion conflicts with this completed final. Use the correction below to retract the inconsistent title and reconcile only this series."
            : unresolvedCompletedFinal
              ? championTeamId == null
                ? "This completed grand final has no authoritative champion. Move the season back to Playoffs with the phase control, then reconcile this result; title-retraction controls stay hidden because no title exists."
                : !championIsFinalParticipant
                  ? "The recorded champion is not a participant in this completed grand final. Use the dedicated playoff recovery controls to restore a consistent bracket and title; targeted title-retraction controls stay hidden because this final cannot safely retract that team."
                  : "The bracket does not have one sole authoritative latest final. Use the dedicated playoff recovery controls to restore a single consistent final before targeted title correction is available."
              : null
      : partialFinal
        ? "An admin entered the final score. All imported stats are intact."
        : `Score derived from ${m.games.length} imported game${m.games.length === 1 ? "" : "s"}. Remove the incorrect game below; the series recomputes automatically.`;
  return (
    <div
      id={id}
      className={cn(
        "space-y-2 rounded-lg border border-line px-3 py-2.5",
        // /admin's wrapped sticky jump bar is taller at lg (see AdminJump).
        id && "scroll-mt-40 target:border-accent lg:scroll-mt-56",
      )}
    >
      {id ? (
        <div className="flex items-center justify-between gap-2 text-xs text-muted">
          <span className={m.status === MATCH_STATUS.LIVE ? "font-semibold text-accent" : ""}>
            {m.status === MATCH_STATUS.COMPLETED ? `Bo${m.bestOf} · Final`
              : m.status === MATCH_STATUS.LIVE ? "Live"
                : !m.scheduledAt ? "No time set"
                  : m.scheduledAt.getTime() <= nowMs ? "Kickoff passed" : "Scheduled"}
          </span>
          <a href={`#${MATCH_FINDER_ID}`} className={textLink("py-2")}>Find match ↑</a>
        </div>
      ) : null}
      {!resultCorrectionOpen || importedFinal ? (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {label}
          <span className="min-w-0 flex-1 text-right [overflow-wrap:anywhere]">{home?.name ?? "?"}</span>
          <strong className="tabular-nums">
            {m.homeScore}–{m.awayScore}
          </strong>
          <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{away?.name ?? "?"}</span>
          {m.status === MATCH_STATUS.COMPLETED ? (
            <Badge tone="success">
              {m.forfeit ? "final · forfeit" : "final"}
            </Badge>
          ) : null}
          {rowNote ? (
            <span className="w-full text-xs text-muted">{rowNote}</span>
          ) : null}
        </div>
      ) : (
        <ActionForm
          key={resultKey}
          action={recordResult}
          className="flex flex-wrap items-center gap-2 text-sm"
          hidden={{ matchId: m.id, expectedActiveSeasonId, expectedScore: resultKey }}
        >
          {label}
          <ScoreEditor
            id={m.id}
            prefix={idPrefix}
            home={home?.name ?? "Home team"}
            away={away?.name ?? "Away team"}
            bestOf={m.bestOf}
            homeScore={m.homeScore}
            awayScore={m.awayScore}
            playedHome={playedHome}
            playedAway={playedAway}
            imported={m.games.length > 0}
            canFinishWithoutStats={canFinishWithoutStats}
            completed={m.status === MATCH_STATUS.COMPLETED}
            forfeit={m.forfeit}
            winnerRequired={m.phase !== MATCH_PHASE.REGULAR}
            consequence={m.phase === MATCH_PHASE.FINAL
              ? "The winner becomes champion."
              : m.phase === MATCH_PHASE.PLAYOFF
                ? "The bracket advances when the round is complete."
                : m.phase === MATCH_PHASE.TIEBREAKER && (parseTiebreakerStage(m.bracketSlot) || parseSingleTiebreakerSlot(m.bracketSlot))
                  ? "A dependent tiebreaker game locks this result once created."
                  : ""}
          />
        </ActionForm>
      )}

      {/* A final score closes imports. Reopen only the manual part, keeping
          any imported game and its box score. */}
      {canReopenManual && m.status === "COMPLETED" ? (
        <ActionForm
          action={reopenMatch}
          className="flex flex-wrap items-center gap-2 text-xs text-muted"
          hidden={{ matchId: m.id, expectedActiveSeasonId, expectedScore: resultKey }}
        >
          <span>
            {championshipFinalCorrection
              ? conflictingChampionFinal
                ? "Recorded by hand — the stored champion conflicts with this winner."
                : "Recorded by hand — this result crowned the champion."
              : partialFinal
                ? "Reopen the series when the missing stats are available."
                : "Recorded by hand — no games imported."}
          </span>
          <SubmitButton
            variant="ghost"
            size="sm"
            confirm={
              championshipFinalCorrection
                ? `${conflictingChampionFinal ? "Retract the inconsistent champion" : "Retract the champion"} and reopen only the grand final? The hand-entered score is cleared. Earlier playoff rounds and imported games stay intact.`
                : partialFinal
                  ? `Reopen this series for import? This restores the imported score of ${playedHome}–${playedAway} and keeps all imported stats.`
                  : "Reopen this match so its real games can be imported? The hand-entered score is cleared."
            }
          >
            {championshipFinalCorrection
              ? conflictingChampionFinal
                ? "Reopen final & retract title"
                : "Reopen grand final"
              : "Reopen for import"}
          </SubmitButton>
        </ActionForm>
      ) : null}

      {logisticsOpen ? (
        <ActionForm
          key={m.scheduleRevision}
          action={setMatchTime}
          className="flex flex-wrap items-center gap-2 text-xs text-muted"
          hidden={{ matchId: m.id, expectedActiveSeasonId, expectedKickoff: String(m.scheduleRevision) }}
        >
          {/* Once the kickoff has passed the row is about its result: the time
              stays readable and its editor folds. */}
          <details open={!kickoffPassed} className="w-full">
            <summary hidden={!kickoffPassed} className="min-h-11 cursor-pointer py-3 text-info">
              Kickoff{" "}
              {m.scheduledAt ? (
                <LocalTime
                  ts={m.scheduledAt.getTime()}
                  variant="full"
                  initial={formatLeagueMatchTime(m.scheduledAt, "full")}
                />
              ) : null}
              {" · change"}
            </summary>
            <div className="flex flex-wrap items-center gap-2">
              <KickoffEditor
                id={`${idPrefix}scheduledAt-${m.id}`}
                name={`${home?.name ?? "Home"} vs ${away?.name ?? "Away"}`}
                original={m.scheduledAt?.getTime() ?? null}
              />
            </div>
          </details>
        </ActionForm>
      ) : (
        <p className="text-xs text-muted">
          Kickoff:{" "}
          {m.scheduledAt ? (
            <LocalTime
              ts={m.scheduledAt.getTime()}
              variant="full"
              initial={formatLeagueMatchTime(m.scheduledAt, "full")}
            />
          ) : (
            "not set"
          )}
          {/* A finished match needs no reason, and the season-wide ones are
              printed once by the card. Only a live series says why here. */}
          {m.status === MATCH_STATUS.LIVE
            ? " · the time is locked while the series is live."
            : null}
        </p>
      )}

      {m.games.length > 0 ? (
        <ul className="space-y-1 border-t border-line/60 pt-2 text-xs">
          {m.games.map((g) => {
            const winner = teams.find((t) => t.id === g.winnerTeamId);
            return (
              <li key={g.id} className="flex items-center justify-between">
                <a
                  href={`https://www.opendota.com/matches/${g.dotaMatchId}`}
                  target="_blank"
                  rel="noreferrer"
                  className={textLink()}
                >
                  Game {g.dotaMatchId} · {winner ? `${winner.name} won` : "tie"}{" "}
                  · {Math.floor(g.durationSecs / 60)}m
                </a>
                {canCorrectImported ? (
                  <ActionForm action={removeGame}>
                    <input type="hidden" name="gameId" value={g.id} />
                    <SubmitButton
                      variant="ghost"
                      size="sm"
                      className="text-danger-soft hover:underline"
                      confirm={
                        championshipFinalCorrection
                          ? `${conflictingChampionFinal ? "Retract the inconsistent champion" : "Retract the champion"}, remove this imported game, and recompute only the grand final? Earlier rounds stay intact.`
                          : "Remove this imported game and recompute the series?"
                      }
                    >
                      remove
                    </SubmitButton>
                  </ActionForm>
                ) : (
                  <span className="text-muted">read-only</span>
                )}
              </li>
            );
          })}
        </ul>
      ) : null}

      {rowAutoCheck ? <AutoCheckLine check={rowAutoCheck} /> : null}

      {resultCorrectionOpen &&
      m.status !== MATCH_STATUS.COMPLETED &&
      captainImportOnPage ? (
        <p className="text-xs text-muted">
          You captain this match, so add its games in{" "}
          <a href={`#${MATCH_ANCHOR.report}`} className={textLink()}>
            Captain tools
          </a>{" "}
          below. The admin import, which skips the captain checks, is in the
          admin panel.
        </p>
      ) : resultCorrectionOpen && m.status !== MATCH_STATUS.COMPLETED ? (
        <MatchImportControls
          matchId={m.id}
          importAction={importGameAction}
          detectAction={autoDetectAction}
          idPrefix={idPrefix}
          describedBy={importHelpId}
        />
      ) : m.status === MATCH_STATUS.COMPLETED &&
        (resultCorrectionOpen || championshipFinalCorrection) ? (
        <p className="text-xs text-muted">
          This series is final. Reopen a hand-entered result or remove an
          incorrect imported game before adding another.
        </p>
      ) : null}
    </div>
  );
}

// One match's any-team standin controls: an OUT-players alert, current
// assignments, captains' requests waiting for the other captain's OK (with
// the admin's Agree and Decline in that captain's place, and Withdraw in the
// asking captain's), and the assign form. /admin's Standin assignments card renders
// one per upcoming fixture; the match page's Admin tools render the same block.
export function StandinMatchBlock({
  m,
  teams,
  pool,
  ratings,
  bookings,
  outRsvps,
  assignments,
  requests,
  teamName,
  label,
  teamSize,
  assignOpen,
  viewerId,
  locks,
}: {
  /** The kickoff and week feed the same-night check (standinPickerBlock). */
  m: {
    id: string;
    homeTeamId: string;
    awayTeamId: string;
    scheduledAt: Date | null;
    week: number;
  };
  /** The bookings removeStandinGuarded refuses (lockedStandinBookings): a
   *  standin who played a recorded game of the series, or might have. Those
   *  rows say so instead of offering "remove"; every other booking keeps it,
   *  mid-series too. */
  locks: ReadonlyMap<string, StandinBookingLock>;
  teams: StandinBlockTeam[];
  /** Who can cover: eligible registrations for this match, MMR first. */
  pool: { userId: string; mmr: number; user: { name: string; discordId: string | null } }[];
  ratings: ReadonlyMap<string, number>;
  /** The season's bookings on unplayed fixtures, this one included — the
   *  same list the captain's picker checks, so both pickers grey out and
   *  explain the standins the server would refuse. */
  bookings: readonly StandinBooking[];
  /** OUT answers for the fixture's current schedule revision. */
  outRsvps: { matchId: string; userId: string; user: { name: string } }[];
  assignments: StandinBlockAssignment[];
  /** This match's PENDING standin requests (the MMR rule). */
  requests: StandinRequestView[];
  teamName: Map<string, string>;
  label: React.ReactNode;
  teamSize: number;
  /** The card-level phase gate — the assign form hides where the service
   *  would refuse; removal stays rendered (cleanup is legal everywhere). */
  assignOpen: boolean;
  /** The admin viewing the block. approveStandinRequest refuses one who
   *  captains the asking team or filed the request, so their "agree" hides
   *  (adminMayAgreeToRequest); decline and withdraw stay. */
  viewerId?: string;
}) {
  const home = teams.find((t) => t.id === m.homeTeamId);
  const away = teams.find((t) => t.id === m.awayTeamId);
  const asg = assignments;
  // A player already covered can't be covered again (the service refuses a
  // second cover for one seat), so don't offer them — the captain-facing card
  // has always filtered these and the admin one didn't.
  const coveredIds = new Set(
    [...asg, ...requests]
      .map((a) => a.replacingUserId)
      .filter(Boolean) as string[],
  );
  // The captain picker's rules, not a second copy of them: a standin already
  // booked in this match or on another fixture that night is listed last,
  // disabled, with the reason (standinPickerBlock), and each Covers group
  // leads with the players who said they can't make it (coverChoices). The
  // server still refuses both at submit.
  const target = { matchId: m.id, scheduledAt: m.scheduledAt, week: m.week };
  // A pending request holds its standin in this match, as the server does.
  const withRequests = [
    ...bookings,
    ...requests.map((r) => ({
      standinUserId: r.standinUserId,
      matchId: m.id,
      replacedName: r.replaced?.name ?? null,
      homeName: home?.name ?? "?",
      awayName: away?.name ?? "?",
      scheduledAt: m.scheduledAt,
      week: m.week,
      pending: true,
    })),
  ];
  const poolChoices = pool.map((s) => ({
    reg: s,
    blocked: standinPickerBlock(s.userId, target, withRequests),
  }));
  const pickerOptions = [
    ...poolChoices.filter((c) => !c.blocked),
    ...poolChoices.filter((c) => c.blocked),
  ];
  const outIds = new Set(
    outRsvps.filter((r) => r.matchId === m.id).map((r) => r.userId),
  );
  const homeCover = coverChoices(home?.members ?? [], outIds, coveredIds);
  const awayCover = coverChoices(away?.members ?? [], outIds, coveredIds);
  // Pre-select only when exactly one uncovered player is out across BOTH
  // sides, so the form never guesses between two.
  const outChoices = [...homeCover.choices, ...awayCover.choices].filter(
    (c) => c.out,
  );
  const preselect = outChoices.length === 1 ? outChoices[0].member.userId : "";
  // One answer for the row's "agree" and the banner that names it: booking
  // must be open, and the service refuses the asking side's own admin.
  const mayAgree = (r: StandinRequestView) =>
    adminMayAgreeToRequest({
      agreeOpen: assignOpen,
      viewerId,
      request: r,
      askingCaptainId: teams.find((t) => t.id === r.teamId)?.captainId,
    });
  // OPEN SEATS. A short roster is filled by a standin who replaces NOBODY, so
  // it needs its own option — this is the case that had no UI at all, which is
  // why a 4-of-5 team simply could not be covered. One entry per still-open
  // seat, already-filled ones subtracted.
  const openSeats = [home, away].flatMap((t) => {
    if (!t) return [];
    const filled = [...asg, ...requests].filter(
      (a) => a.teamId === t.id && a.replacingUserId == null,
    ).length;
    const open = teamSize - t.members.length - filled;
    return open > 0 ? [{ team: t, open }] : [];
  });
  // Only actual bookings remove an absentee from the cover baseline.
  // A pending request can be withdrawn without filling that seat.
  const booked = new Set(asg.flatMap(a => a.replacingUserId ? [a.replacingUserId] : []));
  const targets: CoverTarget[] = openSeats.map(({ team, open }) => ({
    id: seatValue(team.id),
    label: `Open seat (${open} of ${teamSize} unfilled)`,
    team: team.name,
    emptySeat: true,
    baselineMmr: coverBaselineMmr({ rosterMmrs: team.members.map(m => ratings.get(m.userId) ?? 0) }),
  }));
  for (const [team, cover] of [[home, homeCover], [away, awayCover]] as const) {
    if (!team) continue;
    const teammates = team.members.map(m => ({
      userId: m.userId, name: m.user.name, mmr: ratings.get(m.userId) ?? 0,
    }));
    for (const { member, out } of cover.choices) {
      const { baselineMmr, lowerOut } = namedCoverBaseline({
        replaced: { userId: member.userId, mmr: ratings.get(member.userId) ?? null },
        teammates, outUserIds: outIds, coveredUserIds: booked,
      });
      targets.push({
        id: member.userId, team: team.name, emptySeat: false, baselineMmr,
        lowerOutName: lowerOut?.name,
        label: out ? `${member.user.name} (can't make it)` : member.user.name,
      });
    }
  }
  const kickoff = m.scheduledAt ? formatLeagueMatchTime(m.scheduledAt, "full") : `Week ${m.week} · no kickoff set`;
  return (
    <div className="space-y-2 rounded-lg border border-line p-3">
      <div className="text-sm font-medium [overflow-wrap:anywhere]">
        {label} · {home?.name ?? "?"} vs {away?.name ?? "?"}
        <span className="block text-xs font-normal text-muted">{kickoff}</span>
      </div>
      {(() => {
        // Only current roster members can need cover, and the OTHER
        // direction, an assigned STANDIN who has declared OUT, gets distinct
        // copy because the fix differs (remove/replace, not add). The same
        // matchCoverIssues decides which matches open /admin's card at the top.
        const { uncovered, standinsOut: standinOut } = matchCoverIssues(
          m,
          teams,
          asg,
          outRsvps,
        );
        // A seat with a waiting request is still uncovered, but the Covers
        // list below hides it: point at the request row instead.
        const { needCover: needing, waiting } = uncoveredByRequest({
          match: m,
          uncovered,
          requests,
          teamName,
          canAgree: mayAgree,
        });
        return (
          <>
            {needing.length > 0 ? (
              <div className="rounded-md border border-danger/40 bg-danger/10 px-2.5 py-1.5 text-xs">
                ✗ Can&apos;t make it:{" "}
                <b>{needing.map((r) => r.user.name).join(", ")}</b> — assign a
                standin below.
              </div>
            ) : null}
            {waiting.map(({ rsvp, note }) => (
              <div
                key={rsvp.userId}
                className="rounded-md border border-danger/40 bg-danger/10 px-2.5 py-1.5 text-xs [overflow-wrap:anywhere]"
              >
                ✗ Can&apos;t make it: <b>{rsvp.user.name}</b> — {note}.
              </div>
            ))}
            {standinOut.length > 0 ? (
              <div className="rounded-md border border-danger/40 bg-danger/10 px-2.5 py-1.5 text-xs">
                ✗ Assigned standin{" "}
                <b>{standinOut.map((r) => r.user.name).join(", ")}</b> has
                declared OUT —{" "}
                {standinOut.every((r) =>
                  asg.some(
                    (a) => a.standinUserId === r.userId && locks.has(a.id),
                  ),
                )
                  ? "they played (or may have played) in this series, so the booking stays; the remaining games record whoever actually plays."
                  : "remove that assignment and arrange other cover."}
              </div>
            ) : null}
          </>
        );
      })()}
      {asg.length > 0 ? (
        <ul className="space-y-1">
          {asg.map((a) => (
            <li
              key={a.id}
              className="flex flex-wrap items-center justify-between gap-x-2 text-xs text-muted"
            >
              <span>
                {/* A null `replaced` is an EMPTY-SEAT cover, not missing data —
                    it used to render as "in for ?". */}
                {a.replaced
                  ? `${a.standin.name} in for ${a.replaced.name}`
                  : `${a.standin.name} filling an open seat`}{" "}
                · {teamName.get(a.teamId)}
              </span>
              {locks.has(a.id) ? (
                // The same note as the captain's card: the service refuses to
                // remove a standin who played (or may have played) a recorded
                // game, so offer no button that can only fail.
                <span className="ml-auto text-xs text-muted">
                  {standinLockLabel(locks.get(a.id)!)}
                </span>
              ) : (
                <ActionForm action={removeStandin}>
                  <input type="hidden" name="assignmentId" value={a.id} />
                  <SubmitButton
                    variant="ghost"
                    size="sm"
                    className="text-xs text-danger-soft hover:underline"
                    confirm={`Remove ${a.standin.name} from this match? Discord can notify them that they are no longer needed.`}
                  >
                    remove
                  </SubmitButton>
                </ActionForm>
              )}
            </li>
          ))}
        </ul>
      ) : null}
      {requests.length > 0 ? (
        <ul className="space-y-1.5">
          {requests.map((r) => {
            const descId = `admin-standin-request-${r.id}`;
            const otherTeamId =
              r.teamId === m.homeTeamId ? m.awayTeamId : m.homeTeamId;
            return (
              <li
                key={r.id}
                className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border border-accent/40 bg-accent/10 px-2.5 py-1.5 text-xs"
              >
                <span id={descId} className="min-w-0 flex-1 basis-48 [overflow-wrap:anywhere]">
                  ⏳ {r.standin.name} ({standinMmrLabel(r.standinMmr)}){" "}
                  {r.replaced
                    ? r.baselinePlayer
                      ? `in for ${r.replaced.name}`
                      : `in for ${r.replaced.name} (${standinMmrLabel(r.baselineMmr)})`
                    : "for an open seat"}{" "}
                  · {teamName.get(r.teamId)}: {r.requestedBy.name} asked, and the{" "}
                  {teamName.get(otherTeamId)} captain hasn&apos;t answered (
                  {standinApprovalReason({
                    standinMmr: r.standinMmr,
                    baselineMmr: r.baselineMmr,
                    emptySeat: r.replacingUserId === null,
                    lowerOutName: r.baselinePlayer?.name,
                  })}
                  ).
                </span>
                <span className="ml-auto flex min-w-0 flex-wrap gap-1">
                  {mayAgree(r) ? (
                    <ActionForm
                      action={approveStandinRequestAsAdmin}
                      hidden={{ requestId: r.id }}
                    >
                      <SubmitButton
                        variant="ghost"
                        size="sm"
                        className="min-h-11 text-xs"
                        aria-describedby={descId}
                        confirm={`Agree to ${r.standin.name} in place of the ${teamName.get(otherTeamId) ?? "other team's"} captain? The standin is booked and told on Discord.`}
                      >
                        agree
                      </SubmitButton>
                    </ActionForm>
                  ) : null}
                  <ActionForm
                    action={declineStandinRequestAsAdmin}
                    hidden={{ requestId: r.id }}
                  >
                    <SubmitButton
                      variant="ghost"
                      size="sm"
                      className="min-h-11 text-xs text-danger-soft"
                      aria-describedby={descId}
                      confirm={`Decline ${r.standin.name} in place of the ${teamName.get(otherTeamId) ?? "other team's"} captain? The ${teamName.get(r.teamId) ?? "asking"} captain is told on Discord to find someone else.`}
                    >
                      decline
                    </SubmitButton>
                  </ActionForm>
                  {/* The asking captain's Withdraw, in their place: cleanup,
                      so it shows in every phase, like decline. */}
                  <ActionForm
                    action={withdrawStandinRequestAsAdmin}
                    hidden={{ requestId: r.id }}
                  >
                    <SubmitButton
                      variant="ghost"
                      size="sm"
                      className="min-h-11 text-xs text-danger-soft"
                      aria-describedby={descId}
                      confirm={`Withdraw the ${teamName.get(r.teamId) ?? "asking team's"} request for ${r.standin.name}, in their captain's place? The seat is free to book someone else, and nothing is posted on Discord.`}
                    >
                      withdraw
                    </SubmitButton>
                  </ActionForm>
                </span>
              </li>
            );
          })}
        </ul>
      ) : null}
      {!assignOpen ? null : (
        <ActionForm
          action={assignStandin}
          className="flex flex-wrap items-end gap-2"
        >
          <input type="hidden" name="matchId" value={m.id} />
          <CoverPicker
            key={JSON.stringify([preselect, m.scheduledAt?.getTime(), asg.map(a => a.id), requests.map(r => r.id)])}
            defaultTarget={preselect}
            kickoff={kickoff}
            targets={targets}
            options={pickerOptions.map(({ reg: s, blocked }) => ({
              id: s.userId, name: s.user.name, mmr: s.mmr, linked: !!s.user.discordId, blocked,
              option: (
                <option key={s.userId} value={s.userId} disabled={!!blocked}>
                  {s.user.name} ({blocked ?? standinMmrLabel(s.mmr)})
                </option>
              ),
            }))}
          />
        </ActionForm>
      )}
    </div>
  );
}

/**
 * The match page's Admin tools card: this fixture's /admin controls, folded
 * shut, for admins only. /admin's Needs attention items link here
 * (`#match-admin`), and AutoOpenDetails opens the card on that jump, so a
 * phone on match night goes straight from the checklist to the fix.
 *
 * Active season only: /admin manages the active season, and every action
 * below refuses an archived one.
 *
 * The season comes with the page's match (load.ts reads it once) and the
 * draft status from the request-cached getSeasonDraftStatus that load.ts's
 * loadDraftStatus wraps, so the card re-reads neither. Its other reads are
 * its own: the /admin shapes of both rosters, the standin pool and bookings,
 * the named OUT check-ins and the open reschedule.
 */
export async function AdminMatchTools({
  match,
  label,
  viewerHasCaptainTools = false,
  viewerId,
}: {
  match: AdminResultRowMatch & {
    seasonId: string;
    week: number;
    scheduleRevision: number;
    /** The box scores, which say whose booking is locked
     *  (lockedStandinBookings); load.ts reads them for the scoreboard. */
    games: { players: string }[];
    standins: StandinBlockAssignment[];
    /** PENDING standin requests, as load.ts reads them. */
    standinRequests: StandinRequestView[];
    season: {
      isActive: boolean;
      status: string;
      teamSize: number;
      championTeamId: string | null;
      dotaLeagueId: string | null;
    };
  };
  /** The fixture's round, e.g. "Week 3" or "Semifinal". */
  label: string;
  /** The admin also captains this match and the page shows their Captain
   *  tools, whose import form this card then points at instead of repeating. */
  viewerHasCaptainTools?: boolean;
  /** The admin viewing the page, for the standin block's "agree". */
  viewerId?: string;
}) {
  const season = { ...match.season, id: match.seasonId };
  if (!season.isActive) return null;
  const [draftStatus, fixtures, teams, { pool }, bookingRows, outRsvps, pending] =
    await Promise.all([
      getSeasonDraftStatus(match.seasonId),
      // The season's fixtures decide whether a later round already depends
      // on this result (matchCorrectionContext), exactly as on /admin.
      prisma.match.findMany({
        where: { seasonId: match.seasonId },
        select: { id: true, phase: true, week: true, bracketSlot: true },
      }),
      prisma.team.findMany({
        where: { id: { in: [match.homeTeamId, match.awayTeamId] } },
        select: {
          id: true,
          name: true,
          captainId: true,
          members: {
            select: {
              userId: true,
              user: { select: {
                name: true,
                registrations: { where: { seasonId: match.seasonId }, select: { mmr: true } },
              } },
            },
            orderBy: { createdAt: "asc" },
          },
        },
      }),
      loadMatchStandinPool(match),
      // The season's bookings on unplayed fixtures, for the picker's
      // already-booked / same-night check (the captain's picker reads the same).
      prisma.standinAssignment.findMany({
        where: {
          match: {
            seasonId: match.seasonId,
            status: { not: MATCH_STATUS.COMPLETED },
          },
        },
        select: {
          standinUserId: true,
          matchId: true,
          replaced: { select: { name: true } },
          match: {
            select: {
              scheduledAt: true,
              week: true,
              homeTeam: { select: { name: true } },
              awayTeam: { select: { name: true } },
            },
          },
        },
      }),
      prisma.matchAvailability.findMany({
        where: {
          matchId: match.id,
          status: "OUT",
          scheduleRevision: match.scheduleRevision,
        },
        select: {
          matchId: true,
          userId: true,
          user: { select: { name: true } },
        },
      }),
      prisma.rescheduleRequest.findFirst({
        where: { matchId: match.id, status: "PENDING" },
        select: {
          id: true,
          proposedTime: true,
          options: true,
          proposedBy: { select: { name: true } },
        },
      }),
    ]);
  const bookings: StandinBooking[] = bookingRows.map((b) => ({
    standinUserId: b.standinUserId,
    matchId: b.matchId,
    replacedName: b.replaced?.name ?? null,
    homeName: b.match.homeTeam.name,
    awayName: b.match.awayTeam.name,
    scheduledAt: b.match.scheduledAt,
    week: b.match.week,
  }));
  const correction = matchCorrectionContext(match, fixtures);
  const teamName = new Map(teams.map((t) => [t.id, t.name]));
  // The same gate as the captain's card and the service: open from the end of
  // the auction until the series is decided. Existing bookings still show, so
  // they can be removed.
  const assignOpen = standinAssignmentOpen(
    season.status,
    draftStatus,
    match.status,
  );
  const showStandins =
    match.status !== MATCH_STATUS.COMPLETED &&
    (assignOpen ||
      match.standins.length > 0 ||
      match.standinRequests.length > 0);
  const standinLocks = lockedStandinBookings(match.games, match.standins);
  // A server component renders once per request; the auto-check line is a
  // snapshot, like the same line on /admin.
  // eslint-disable-next-line react-hooks/purity
  const nowMs = Date.now();
  const importHelpId = `admin-import-help-${match.id}`;
  // The row's import controls render exactly when this is true, so the help
  // they point at is printed only for them.
  const rowImports =
    matchResultsOpen(season.status, match.phase) &&
    !correction.correctionBlockedByLaterRound &&
    match.status !== MATCH_STATUS.COMPLETED &&
    !viewerHasCaptainTools;
  return (
    <Card className="overflow-hidden">
      <AutoOpenDetails
        id={MATCH_ANCHOR.admin}
        className="group/admin scroll-mt-24"
      >
        {/* Set like CardHeader, as the match page's other cards are. */}
        <summary className="flex cursor-pointer list-none items-start justify-between gap-4 px-4 py-3 transition-colors hover:bg-surface-2/40 [&::-webkit-details-marker]:hidden">
          <div className="min-w-0 flex-1">
            <h2 className="text-[0.9375rem] font-semibold leading-snug text-fg">
              Admin tools
            </h2>
            <p className="mt-0.5 text-[13px] leading-relaxed text-muted">
              Kickoff, result, games and standins for this match. Only admins
              see this.
            </p>
          </div>
          <span
            aria-hidden
            className="text-muted transition-transform group-open/admin:rotate-180 motion-reduce:transition-none"
          >
            ▾
          </span>
        </summary>
        <div className="space-y-3 border-t border-line-soft p-4">
          <MatchRowsHelp
            id={importHelpId}
            seasonStatus={season.status}
            draftStatus={draftStatus}
            canImport={rowImports}
            hasScheduled={match.status === MATCH_STATUS.SCHEDULED}
            notes={[resultsLockNote(season.status, match.phase)]}
          />
          <MatchResultRow
            m={match}
            teams={teams}
            expectedActiveSeasonId={season.id}
            seasonStatus={season.status}
            leagueId={season.dotaLeagueId}
            nowMs={nowMs}
            importHelpId={importHelpId}
            draftStatus={draftStatus}
            championTeamId={season.championTeamId}
            correctionBlockedByLaterRound={
              correction.correctionBlockedByLaterRound
            }
            isSoleLatestPlayoffSeries={correction.isSoleLatestPlayoffSeries}
            idPrefix="admin-"
            captainImportOnPage={viewerHasCaptainTools}
            label={
              <span className="shrink-0 text-xs font-medium text-fg">
                {label}
              </span>
            }
          />
          {pending ? (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-accent/40 bg-accent/10 p-3 text-xs">
              <span className="min-w-0 flex-1">
                ⏳ <strong>{pending.proposedBy.name}</strong> proposes{" "}
                {parseRescheduleOptions(pending.options, pending.proposedTime).map(
                  (ts, i, all) => (
                    <span key={ts}>
                      {i > 0 ? (i === all.length - 1 ? " or " : ", ") : null}
                      <LocalTime
                        ts={ts}
                        variant="full"
                        initial={formatLeagueMatchTime(new Date(ts), "full")}
                      />
                    </span>
                  ),
                )}{" "}
                — a ready check is under way on the match page.
              </span>
              <ActionForm
                action={cancelReschedule}
                hidden={{ requestId: pending.id }}
              >
                <SubmitButton
                  variant="secondary"
                  confirm="Clear these proposed times? The existing kickoff stays in place and no Discord post goes out."
                >
                  Clear
                </SubmitButton>
              </ActionForm>
            </div>
          ) : null}
          {showStandins ? (
            <StandinMatchBlock
              m={match}
              teams={teams}
              pool={pool}
              ratings={new Map(teams.flatMap(team => team.members.map(member => [
                member.userId, member.user.registrations[0]?.mmr ?? 0,
              ] as const)))}
              bookings={bookings}
              outRsvps={outRsvps}
              assignments={match.standins}
              requests={match.standinRequests}
              teamName={teamName}
              teamSize={season.teamSize}
              assignOpen={assignOpen}
              viewerId={viewerId}
              locks={standinLocks}
              label="Standins"
            />
          ) : null}
          <p className="text-xs">
            <Link
              href={adminHref(adminMatchRowId(match.id))}
              className={textLink()}
            >
              Open this match in the admin panel <LinkArrow />
            </Link>
          </p>
        </div>
      </AutoOpenDetails>
    </Card>
  );
}
