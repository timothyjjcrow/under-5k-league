"use server";

// Admin actions for the season itself: create, archive, cancel, delete and
// reactivate it, move its phase, and save the settings forms on its card
// (name, MMR limit, draft settings, match night, series lengths, Valve league
// id) and the roll call's open switch. Also the site-wide "sign out all users"
// switch, the next season's signup date on Home and the league's stream link.

import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { raceHook } from "@/lib/race-hook";
import {
  archiveCompletedSeason,
  completedSeasonArchiveReadiness,
  getActiveSeason,
  reactivateSeason,
} from "@/lib/season";
import { unpinnedNewsNote } from "@/lib/news";
import { unpinNewsBeforeFinal } from "@/lib/news-rollover";
import {
  SEASON_STATUS,
  SEASON_PHASE_ORDER,
  DRAFT_STATUS,
  MATCH_STATUS,
  MATCH_PHASE,
  HARD_MMR_CEILING,
  DRAFT_CLOCK_LIMITS,
  type SeasonStatus,
} from "@/lib/constants";
import {
  compactNightProblem,
  SEASON_FORMAT_SELECT,
  formatName,
  parseFormatConfig,
  plannedSeasonFormat,
  playoffEntrantsPhrase,
  resolveSeasonFormat,
  seasonGroupKeys,
  seasonLengthPhrase,
  seasonPlan,
  serializeFormatConfig,
  type SeasonFormat,
} from "@/lib/season-format";
import { parseBreakDates } from "@/lib/season-breaks";
import {
  formatDiff,
  formatEditState,
  formatProblems,
  knobsLabel,
  parseFormatChoice,
} from "@/lib/season-builder";
import { ADMIN_PHASE_LABEL as PHASE_LABELS } from "@/lib/season-copy";
import {
  SERIES_LENGTH_PHASES,
  seriesLengthSyncNote,
  type SeriesLengths,
  type SeriesLengthSync,
} from "@/lib/series-lengths";
import {
  CARRIED_SEASON_SELECT,
  carriedSeasonSettings,
} from "@/lib/season-handoff";
import { draftClocksLine, normalizeDraftClocks } from "@/lib/draft";
import { draftSetupLockedMessage, draftSetupOpen } from "@/lib/draft-setup";
import { normalizeStreamUrl, streamEmbed } from "@/lib/broadcast";
import { parseLeagueId } from "@/lib/dota";
import { clampInt, localDate, str } from "@/lib/form";
import {
  nextSeasonDateProblem,
  parseNextSeasonPlan,
  serializeNextSeasonPlan,
} from "@/lib/next-season";
import { formatLeagueTime } from "@/lib/zoned-time";
import { regularSeasonStartedMessage, sendDiscordMessage } from "@/lib/discord";
import { announceSignupsOpenOnce } from "@/lib/signups-open-announcement";
import { logAdminAction } from "@/lib/admin-log";
import { productionDeleteBackupError } from "@/lib/backup-receipt.mjs";
import {
  SETTING_KEYS,
  seasonSettingScopeWhere,
  setSetting,
  stampResultChange,
} from "@/lib/settings";
import { publishDraftRoomChange } from "@/lib/draft-room-version";
import { bumpSessionEpoch } from "@/lib/session-epoch";
import type { ActionResult } from "@/lib/action-result";
import {
  recoverablePostseasonBracket,
  seasonPhasePolicy,
} from "@/lib/season-phase-policy";
import {
  isSerializationConflict,
  isUniqueViolation,
} from "@/lib/prisma-errors";
import { retrySerializable } from "@/lib/serializable-retry";
import { rollCallOpenRefusal } from "@/lib/roll-call-service";
import {
  adminOrError,
  ActiveSeasonChangedError,
  DraftSetupLockedError,
  refresh,
  refreshGames,
} from "./admin-shared";

/**
 * Thrown from inside a `$transaction` callback when a precondition that was
 * checked OUTSIDE it has since stopped holding. These must be throws, never
 * returns: a resolved callback COMMITS, which would persist exactly the
 * destructive half the check exists to prevent.
 */
class SeasonBecameActiveError extends Error {}

class SeasonArchiveBlockedError extends Error {}

class MultipleActiveSeasonsError extends Error {}

type RenderedSeasonClaim = {
  season: NonNullable<Awaited<ReturnType<typeof getActiveSeason>>>;
  expectedId: string;
  expectedUpdatedAt: Date;
};

/**
 * Values in these settings forms were rendered from one specific season. A
 * second admin can complete/archive/reactivate the league before submission;
 * resolving "whatever is active now" would then copy stale values into a
 * different season. The id catches the normal switch and updatedAt catches a
 * switch-away-and-back or another intervening edit.
 */
async function renderedSeasonClaim(
  formData: FormData,
): Promise<RenderedSeasonClaim | { error: string }> {
  const expectedId = str(formData, "expectedActiveSeasonId").trim();
  const expectedUpdatedAt = new Date(
    str(formData, "expectedSeasonUpdatedAt").trim(),
  );
  const season = await getActiveSeason();
  if (
    !season ||
    !expectedId ||
    season.id !== expectedId ||
    !Number.isFinite(expectedUpdatedAt.getTime()) ||
    season.updatedAt.getTime() !== expectedUpdatedAt.getTime()
  ) {
    return {
      error:
        "The active season changed while this page was open — reload before saving season settings.",
    };
  }
  return { season, expectedId, expectedUpdatedAt };
}

async function updateRenderedSeason(
  claim: RenderedSeasonClaim,
  data: Prisma.SeasonUpdateManyMutationInput,
  db: Pick<Prisma.TransactionClient, "season"> = prisma,
): Promise<boolean> {
  // Test seam for the real stale-form race: the rendered claim can be fresh at
  // read time and become stale before this write. The updateMany predicate is
  // the protection; keeping the seam here (rather than in each caller) covers
  // every settings form that shares this helper. setSeriesLengths calls it
  // inside its transaction, where a rival write from this seam needs Postgres
  // (SQLite's single connection waits out the transaction timeout).
  await raceHook("admin.updateRenderedSeason.beforeWrite");
  const updated = await db.season.updateMany({
    where: {
      id: claim.expectedId,
      isActive: true,
      updatedAt: claim.expectedUpdatedAt,
    },
    data,
  });
  return updated.count === 1;
}

const staleSeasonSettingsError = {
  error:
    "The season changed before this setting could be saved — reload and review the current values.",
} as const;

/**
 * Create a fresh active season. An existing season is archived only after its
 * authoritative champion is complete; cancelling an unfinished league must
 * never be disguised as the ordinary next-season button.
 */
export async function createSeason(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const admin = await adminOrError();
  if ("error" in admin) return admin;
  const name = str(formData, "name").trim().slice(0, 60);
  if (!name) return { error: "Enter a season name" };
  // This is the active season the admin was looking at when the form rendered.
  // Requiring it turns a duplicated/replayed POST into a harmless refusal: the
  // first request changes the active id, so the stale second request cannot
  // archive the season it just created and open another copy.
  const expectedActiveSeasonId = str(formData, "expectedActiveSeasonId").trim();
  // Every other setting is CARRIED from the season before (read inside the
  // transaction below), never posted: the handoff form states them in one
  // line and the new season's phase card changes them. Series lengths and the
  // league id used to reset silently to the defaults here.

  // SERIALIZABLE, matching the same zero-or-one-active invariant enforced by
  // offseason-only `reactivateSeason` (season.ts). Production's partial unique
  // index is the final database barrier. The transaction still matters: it
  // turns the whole archive-and-create handoff into one coherent claim, while
  // the index prevents a second active row even if an unexpected caller skips
  // this service.
  let handoff: {
    newSeasonId: string;
    archivedSeason: { id: string; name: string } | null;
  };
  try {
    handoff = await prisma.$transaction(
      async (tx) => {
        const activeRows = await tx.season.findMany({
          where: { isActive: true },
          orderBy: { createdAt: "desc" },
          take: 2,
        });
        if (activeRows.length > 1) throw new MultipleActiveSeasonsError();
        const active = activeRows[0] ?? null;
        if ((active?.id ?? "") !== expectedActiveSeasonId) {
          throw new ActiveSeasonChangedError();
        }
        // The season this one follows, whose settings it carries: the one
        // being closed, or from the offseason the most recent archived season
        // (the same row the handoff form described).
        const previous =
          active ??
          (await tx.season.findFirst({
            where: { isActive: false },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            select: CARRIED_SEASON_SELECT,
          }));
        if (active) {
          const [matches, teams] = await Promise.all([
            tx.match.findMany({
              where: { seasonId: active.id },
              select: {
                id: true,
                phase: true,
                bracketSlot: true,
                status: true,
                winnerTeamId: true,
                homeTeamId: true,
                awayTeamId: true,
              },
            }),
            tx.team.findMany({
              where: { seasonId: active.id },
              select: { id: true },
            }),
          ]);
          const readiness = completedSeasonArchiveReadiness(
            active,
            matches,
            teams.map((team) => team.id),
          );
          if (!readiness.ready) {
            throw new SeasonArchiveBlockedError(readiness.reason);
          }
        }
        await tx.season.updateMany({
          where: { isActive: true },
          data: { isActive: false },
        });
        const created = await tx.season.create({
          data: {
            name,
            ...carriedSeasonSettings(previous),
            status: SEASON_STATUS.SIGNUPS,
            isActive: true,
          },
          select: { id: true },
        });
        await stampResultChange(tx);
        return {
          newSeasonId: created.id,
          archivedSeason: active ? { id: active.id, name: active.name } : null,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  } catch (error) {
    if (error instanceof SeasonArchiveBlockedError) {
      return { error: error.message };
    }
    if (error instanceof MultipleActiveSeasonsError) {
      return {
        error:
          "More than one season is marked active. Resolve that data integrity issue before opening another season.",
      };
    }
    if (
      error instanceof ActiveSeasonChangedError ||
      isSerializationConflict(error) ||
      isUniqueViolation(error)
    ) {
      return {
        error:
          "The active season changed while this form was open — reload before creating another season.",
      };
    }
    throw error;
  }
  if (handoff.archivedSeason) {
    await logAdminAction({
      action: "archiveSeasonForHandoff",
      summary: `Archived completed season "${handoff.archivedSeason.name}" before opening "${name}"`,
      seasonId: handoff.archivedSeason.id,
    });
  }
  // Last season's pinned posts ("Grand final this Sunday") would otherwise sit
  // under the new season's signup hero until someone remembered them. After
  // the handoff has committed and best effort: the new season is open either
  // way, and the toast names what was unpinned so it can be pinned again.
  let unpinned: string[] = [];
  try {
    const previousSeasonId =
      handoff.archivedSeason?.id ??
      (
        await prisma.season.findFirst({
          where: { isActive: false },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          select: { id: true },
        })
      )?.id;
    if (previousSeasonId) {
      unpinned = await unpinNewsBeforeFinal(previousSeasonId);
    }
  } catch (error) {
    console.error("createSeason: could not unpin last season's news", error);
  }
  // Rule P (draft-room-version.ts): the draft room shows the active season.
  await publishDraftRoomChange();
  const quiet = str(formData, "signupNotice") === "quiet";
  await logAdminAction({
    action: "createSeason",
    summary:
      (handoff.archivedSeason
        ? `Created "${name}" after closing "${handoff.archivedSeason.name}"`
        : `Created "${name}" from the offseason`) +
      (quiet ? " · No Discord post requested" : "") +
      (unpinned.length > 0
        ? `; unpinned ${unpinned.length} news post${unpinned.length === 1 ? "" : "s"} from before last season's final`
        : ""),
    seasonId: handoff.newSeasonId,
  });
  // Post-commit and best-effort: the season exists whatever Discord says.
  let announced = false;
  try {
    if (!quiet) announced = await announceSignupsOpenOnce(handoff.newSeasonId);
  } catch {
    console.error("[admin] SIGNUPS_OPEN_ANNOUNCEMENT_FAILED");
  }
  refresh();
  const note = unpinnedNewsNote(unpinned);
  const notice = quiet ? "No Discord post requested." : formData.has("signupNotice")
    ? announced ? "Signup announcement accepted for Discord without mentions." : "No new Discord post queued. Check Discord settings before sharing manually."
    : "";
  return { message: [note ? `Created ${name}. ${note}` : `Created ${name}${notice ? "." : ""}`, notice].filter(Boolean).join(" ") };
}

/** Close a valid completed season without immediately opening signups. */
export async function archiveCompletedSeasonAction(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const admin = await adminOrError();
  if ("error" in admin) return admin;
  const result = await archiveCompletedSeason(
    str(formData, "expectedActiveSeasonId").trim(),
  );
  if (!result.ok) return { error: result.error };
  // Rule P (draft-room-version.ts): the draft room shows the active season.
  await publishDraftRoomChange();
  await logAdminAction({
    action: "archiveCompletedSeason",
    summary: `Closed completed season "${result.name}" and entered the offseason`,
    seasonId: result.id,
  });
  refresh();
  return {
    message: `${result.name} is safely archived — the league is now in the offseason`,
  };
}

/**
 * Explicitly cancel an unfinished season into the offseason. This preserves
 * the old capability that Create season used to hide inside its normal path,
 * but makes the impact a separate, named, reversible command.
 */
export async function archiveIncompleteSeasonAction(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const admin = await adminOrError();
  if ("error" in admin) return admin;
  const expectedId = str(formData, "expectedActiveSeasonId").trim();
  const expectedUpdatedAt = new Date(
    str(formData, "expectedSeasonUpdatedAt").trim(),
  );
  if (!expectedId || !Number.isFinite(expectedUpdatedAt.getTime())) {
    return {
      error:
        "This cancellation control is stale — reload before changing the league lifecycle.",
    };
  }
  try {
    const result = await prisma.$transaction(
      async (tx) => {
        const active = await tx.season.findMany({
          where: { isActive: true },
          orderBy: { createdAt: "desc" },
          take: 2,
        });
        if (active.length > 1) return { kind: "multiple" as const };
        const season = active[0];
        if (
          !season ||
          season.id !== expectedId ||
          season.updatedAt.getTime() !== expectedUpdatedAt.getTime()
        ) {
          return { kind: "changed" as const };
        }
        if (season.status === SEASON_STATUS.COMPLETE) {
          return { kind: "complete" as const };
        }
        const archived = await tx.season.updateMany({
          where: {
            id: season.id,
            isActive: true,
            status: season.status,
            updatedAt: expectedUpdatedAt,
          },
          data: { isActive: false },
        });
        if (archived.count !== 1) return { kind: "changed" as const };
        // Cancelling a live Draft must park its clocks in the SAME lifecycle
        // transaction. Otherwise an already-open poll can sell the expired lot
        // after the season disappears, and reactivation would immediately
        // resolve deadlines that elapsed throughout the offseason. Preserve the
        // lot itself so an admin can review it, then Resume grants a fresh clock.
        const parkedDraft = await tx.draft.updateMany({
          where: {
            seasonId: season.id,
            // Touch PAUSED too. A concurrent Resume read the row's updatedAt;
            // this write invalidates that claim, while a Resume that wins first
            // flips to IN_PROGRESS and is parked by the same predicate.
            status: {
              in: [DRAFT_STATUS.IN_PROGRESS, DRAFT_STATUS.PAUSED],
            },
          },
          data: {
            status: DRAFT_STATUS.PAUSED,
            bidEndsAt: null,
            nominationEndsAt: null,
          },
        });
        await stampResultChange(tx);
        return {
          kind: "archived" as const,
          id: season.id,
          name: season.name,
          status: season.status,
          draftParked: parkedDraft.count === 1,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
    if (result.kind === "multiple") {
      return {
        error:
          "More than one season is marked active. Resolve that data integrity issue before cancelling one.",
      };
    }
    if (result.kind === "changed") {
      return {
        error:
          "The active season changed while this cancellation was open — reload and review the current league.",
      };
    }
    if (result.kind === "complete") {
      return {
        error:
          "A Complete season is not a cancellation. Reconcile its champion, then use the normal Season handoff.",
      };
    }
    // Rule P (draft-room-version.ts): the draft room shows the active season.
    await publishDraftRoomChange();
    await logAdminAction({
      action: "archiveIncompleteSeason",
      summary: `Cancelled unfinished season "${result.name}" from ${result.status} and entered the offseason; all saved data was preserved${result.draftParked ? " and its live auction was paused" : ""}`,
      seasonId: result.id,
    });
    refresh();
    return {
      message: `${result.name} was cancelled and archived without deleting its saved data${result.draftParked ? "; its live auction is paused for review" : ""}`,
    };
  } catch (error) {
    if (isSerializationConflict(error)) {
      return {
        error:
          "The season changed while it was being cancelled — reload and try again.",
      };
    }
    throw error;
  }
}

/**
 * Permanently delete an archived season and everything under it (teams,
 * matches, registrations, draft history) — for test runs and misfires.
 * The active season can never be deleted.
 */
export async function deleteSeason(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const admin = await adminOrError();
  if ("error" in admin) return admin;
  const seasonId = str(formData, "seasonId");
  const season = await prisma.season.findUnique({ where: { id: seasonId } });
  if (!season) return { error: "Unknown season" };
  if (str(formData, "confirmationName").trim() !== season.name.trim()) {
    return {
      error: `Type the exact season name, “${season.name}”, to confirm permanent deletion.`,
    };
  }
  const expectedUpdatedAt = new Date(
    str(formData, "expectedSeasonUpdatedAt").trim(),
  );
  if (!Number.isFinite(expectedUpdatedAt.getTime())) {
    return {
      error: "This delete confirmation is stale — reload and try again.",
    };
  }
  if (season.isActive) {
    return {
      error:
        "That's the active season — use Season handoff to enter the offseason first. An unfinished season requires explicit cancellation.",
    };
  }
  const backupError = productionDeleteBackupError(
    str(formData, "backupReceipt"),
    process.env,
  );
  if (backupError) {
    return {
      error: `${backupError} No season data was deleted.`,
    };
  }

  // Matches must go before teams (Match→Team is RESTRICT); the season delete
  // cascades to everything else. Operational markers live in the relationless
  // Setting table, so gather match ids and clean the complete shared scope.
  // The archived-ness that AUTHORIZED this delete is re-asserted at the write.
  // /seasons offers "Make active again" right beside Delete, so the gap between
  // the check above and a cascading delete of every team, registration, draft
  // and roster row is genuinely reachable — and there is no undo.
  // deleteMany-with-a-predicate, then a count check, then throw so the match
  // deletion rolls back too (a return would commit it).
  // Seam: the rival must COMMIT before this transaction's snapshot for the
  // predicate to see it (the leaveLeague rule) — which also makes the test
  // SQLite-runnable.
  await raceHook("admin.deleteSeason.beforeTx");
  try {
    await prisma.$transaction(async (tx) => {
      const matchIds = (
        await tx.match.findMany({
          where: { seasonId },
          select: { id: true },
        })
      ).map((match) => match.id);
      const claimedDotaIds = [
        ...(await tx.game.findMany({
          where: { match: { seasonId } },
          select: { dotaMatchId: true },
        })),
        ...(await tx.scrimGame.findMany({
          where: { scrim: { seasonId } },
          select: { dotaMatchId: true },
        })),
      ].map((game) => game.dotaMatchId);
      await tx.setting.deleteMany({
        where: seasonSettingScopeWhere(seasonId, matchIds),
      });
      if (claimedDotaIds.length > 0) {
        await tx.dotaMatchClaim.deleteMany({
          where: { dotaMatchId: { in: claimedDotaIds } },
        });
      }
      await tx.match.deleteMany({ where: { seasonId } });
      const gone = await tx.season.deleteMany({
        where: {
          id: seasonId,
          isActive: false,
          updatedAt: expectedUpdatedAt,
        },
      });
      if (gone.count === 0) throw new SeasonBecameActiveError();
      // The global public snapshot revision must survive the season cascade.
      await stampResultChange(tx);
    });
  } catch (e) {
    if (e instanceof SeasonBecameActiveError) {
      return {
        error:
          "That season was activated or changed after this confirmation opened — nothing was deleted. Reload and review it again.",
      };
    }
    throw e;
  }
  // Logged AFTER the delete but the row survives it — AdminAction has no
  // relation to Season (seasonId is a bare string), precisely so the record of
  // a deletion outlives the thing deleted. A cascading FK here would erase the
  // one line explaining where the season went.
  // Rule P (draft-room-version.ts): the draft room shows the active season.
  await publishDraftRoomChange();
  await logAdminAction({
    action: "deleteSeason",
    summary: `PERMANENTLY DELETED season "${season.name}" and all of its matches, games, rosters and registrations`,
    seasonId,
  });
  // Deleting a season cascades its Game rows. Bust both season-scoped and
  // all-time stat scans so Records, Compare, careers, and archived boards
  // cannot retain the deleted history until the TTL expires.
  refreshGames();
  return { message: `Deleted ${season.name} and all of its history` };
}

/** Restore an archived season after an admin deliberately enters offseason. */
export async function reactivateSeasonAction(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const admin = await adminOrError();
  if ("error" in admin) return admin;
  const res = await reactivateSeason(
    str(formData, "seasonId"),
    new Date(str(formData, "expectedTargetUpdatedAt").trim()),
  );
  if (!res.ok) return { error: res.error };
  // Rule P (draft-room-version.ts): the draft room shows the active season.
  await publishDraftRoomChange();
  await logAdminAction({
    action: "reactivateSeason",
    summary: `Reactivated archived season "${res.name}" from the offseason in ${res.status}; no other season was archived${res.draftParked ? " and its auction remained paused" : ""}`,
    seasonId: res.id,
  });
  refresh();
  return {
    message:
      res.status === SEASON_STATUS.COMPLETE
        ? `${res.name} is active again and remains Complete; use the dedicated correction controls if needed`
        : `${res.name} is active again in ${PHASE_LABELS[res.status as SeasonStatus] ?? res.status}${res.draftParked ? "; its auction remains paused for review" : ""}`,
  };
}

/**
 * The opening week as the season-start post lists it: the first week's
 * fixtures in kickoff order, and the teams with a bye. Read after the phase
 * commits, for the announcement only.
 */
async function seasonOpeningSlate(seasonId: string) {
  const [fixtures, teams, season] = await Promise.all([
    prisma.match.findMany({
      where: { seasonId, phase: MATCH_PHASE.REGULAR },
      orderBy: [{ week: "asc" }, { createdAt: "asc" }, { id: "asc" }],
      select: {
        week: true,
        scheduledAt: true,
        homeTeamId: true,
        awayTeamId: true,
        homeTeam: { select: { name: true } },
        awayTeam: { select: { name: true } },
      },
    }),
    prisma.team.findMany({
      where: { seasonId },
      orderBy: { draftOrder: "asc" },
      select: { id: true, name: true, groupKey: true, withdrawn: true },
    }),
    prisma.season.findUnique({
      where: { id: seasonId },
      select: { firstMatchNight: true, breakDates: true, ...SEASON_FORMAT_SELECT },
    }),
  ]);
  if (fixtures.length === 0 || !season) return undefined;
  // The season's shape and calendar: its groups, and when the reserved
  // tiebreaker week and the playoffs fall (season-format.ts). The format
  // counts the whole field, as every page does; byes and the group lists
  // name only the teams still in.
  const format = resolveSeasonFormat(season, teams, true);
  const groupKeys = seasonGroupKeys(teams);
  const stillIn = teams.filter((team) => !team.withdrawn);
  const plan =
    format && season.firstMatchNight
      ? seasonPlan(
          format,
          season.firstMatchNight,
          Math.max(...fixtures.map((fixture) => fixture.week)),
          undefined,
          parseBreakDates(season.breakDates),
        )
      : null;
  const week = fixtures[0].week;
  const opening = fixtures
    .filter((fixture) => fixture.week === week)
    .map((fixture, index) => ({ fixture, index }))
    // Kickoff order, untimed last, creation order within a kickoff.
    .sort(
      (a, b) =>
        (a.fixture.scheduledAt?.getTime() ?? Infinity) -
          (b.fixture.scheduledAt?.getTime() ?? Infinity) || a.index - b.index,
    )
    .map(({ fixture }) => fixture);
  const playing = new Set(
    opening.flatMap((fixture) => [fixture.homeTeamId, fixture.awayTeamId]),
  );
  return {
    week,
    fixtures: opening.map((fixture) => ({
      home: fixture.homeTeam.name,
      away: fixture.awayTeam.name,
      whenMs: fixture.scheduledAt?.getTime() ?? null,
    })),
    byes: stillIn.filter((team) => !playing.has(team.id)).map((team) => team.name),
    // Every season names its cut: an admin may have chosen a top 2 or a top
    // 8, so it no longer follows from the team count. A format this release
    // can't read (a newer one's, after a rollback) gets no line: its
    // stand-in could name a cut the standings don't use, and a post is
    // never corrected.
    ...(format && parseFormatConfig(season.formatConfig).kind !== "UNREADABLE"
      ? { format: `${formatName(format)}: ${playoffEntrantsPhrase(format)} make the playoffs.` }
      : {}),
    ...(groupKeys
      ? {
          groups: groupKeys.map((key) => ({
            key,
            teams: stillIn.filter((team) => team.groupKey === key).map((team) => team.name),
          })),
        }
      : {}),
    tiebreakerMs: plan?.find((step) => step.kind === "TIEBREAKER")?.from?.getTime() ?? null,
    playoffsMs: plan?.find((step) => step.kind === "PLAYOFF")?.from?.getTime() ?? null,
    breaksMs: (plan ?? []).flatMap((step) =>
      step.kind === "BREAK" && step.from ? [step.from.getTime()] : [],
    ),
  };
}

/** Apply a policy-approved, non-destructive phase handoff or recovery. */
export async function setSeasonPhase(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const admin = await adminOrError();
  if ("error" in admin) return admin;
  const target = str(formData, "phase") as SeasonStatus;
  if (!SEASON_PHASE_ORDER.includes(target)) return { error: "Invalid phase" };
  const season = await getActiveSeason();
  if (!season) return { error: "No active season" };
  const expectedActiveSeasonId = str(formData, "expectedActiveSeasonId").trim();
  if (!expectedActiveSeasonId || expectedActiveSeasonId !== season.id) {
    return {
      error:
        "The active season changed while this phase control was open — reload before moving the league.",
    };
  }
  if (formData.has("expectedPhase") && str(formData, "expectedPhase") !== season.status) {
    return { error: "Another admin moved the league to a different phase. Refresh to review the current step." };
  }
  if (season.status === target) {
    return { error: `The season is already in ${PHASE_LABELS[target]}` };
  }
  const [
    draft,
    matchCount,
    regularMatchCount,
    playedResults,
    importedGames,
    postseasonMatches,
  ] = await Promise.all([
    prisma.draft.findUnique({
      where: { seasonId: season.id },
      select: { status: true },
    }),
    prisma.match.count({ where: { seasonId: season.id } }),
    prisma.match.count({
      where: { seasonId: season.id, phase: MATCH_PHASE.REGULAR },
    }),
    prisma.match.count({
      where: { seasonId: season.id, status: MATCH_STATUS.COMPLETED },
    }),
    prisma.game.count({ where: { match: { seasonId: season.id } } }),
    prisma.match.findMany({
      where: {
        seasonId: season.id,
        phase: { in: [MATCH_PHASE.PLAYOFF, MATCH_PHASE.FINAL] },
      },
      select: { phase: true, bracketSlot: true },
    }),
  ]);
  const transition = seasonPhasePolicy({
    current: season.status,
    target,
    draftStatus: draft?.status,
    matchCount,
    regularMatchCount,
    hasPlayedResult: playedResults > 0,
    hasImportedGame: importedGames > 0,
    postseasonMatchCount: postseasonMatches.length,
    postseasonBracketReady: recoverablePostseasonBracket(postseasonMatches),
    hasChampion: season.championTeamId != null,
  });
  if (!transition.available) return { error: transition.reason };
  // The decisive pass is transactional across Season + Draft. The outer reads
  // above provide fast, specific feedback; this pass re-judges every
  // load-bearing condition in one SERIALIZABLE snapshot. In particular it
  // pairs with undoLastSale's Season read, closing the write-skew where phase
  // advance and Undo could previously leave REGULAR_SEASON + IN_PROGRESS.
  await raceHook("admin.setSeasonPhase.beforeWrite");
  try {
    const result = await prisma.$transaction(
      async (tx) => {
        const [
          currentSeason,
          currentDraft,
          currentMatchCount,
          currentRegularCount,
          playedNow,
          gamesNow,
          postseasonNow,
        ] = await Promise.all([
          tx.season.findUnique({ where: { id: season.id } }),
          tx.draft.findUnique({
            where: { seasonId: season.id },
            select: { status: true },
          }),
          tx.match.count({ where: { seasonId: season.id } }),
          tx.match.count({
            where: { seasonId: season.id, phase: MATCH_PHASE.REGULAR },
          }),
          tx.match.count({
            where: {
              seasonId: season.id,
              status: MATCH_STATUS.COMPLETED,
            },
          }),
          tx.game.count({ where: { match: { seasonId: season.id } } }),
          tx.match.findMany({
            where: {
              seasonId: season.id,
              phase: { in: [MATCH_PHASE.PLAYOFF, MATCH_PHASE.FINAL] },
            },
            select: { phase: true, bracketSlot: true },
          }),
        ]);
        if (
          !currentSeason?.isActive ||
          currentSeason.status !== season.status
        ) {
          return {
            error:
              "The season's phase just changed under you — reload and try again",
          };
        }
        const currentTransition = seasonPhasePolicy({
          current: currentSeason.status,
          target,
          draftStatus: currentDraft?.status,
          matchCount: currentMatchCount,
          regularMatchCount: currentRegularCount,
          hasPlayedResult: playedNow > 0,
          hasImportedGame: gamesNow > 0,
          postseasonMatchCount: postseasonNow.length,
          postseasonBracketReady: recoverablePostseasonBracket(postseasonNow),
          hasChampion: currentSeason.championTeamId != null,
        });
        if (!currentTransition.available) {
          return { error: currentTransition.reason };
        }
        const flipped = await tx.season.updateMany({
          where: {
            id: season.id,
            isActive: true,
            status: currentSeason.status,
          },
          data: { status: target },
        });
        if (flipped.count === 1) {
          await stampResultChange(tx);
        }
        return {
          error:
            flipped.count === 0
              ? "The season's phase just changed under you — reload and try again"
              : null,
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
    if (result.error) return { error: result.error };
  } catch (error) {
    if (isSerializationConflict(error)) {
      return {
        error:
          "The season, auction, or results changed while you moved the phase — reload and try again.",
      };
    }
    throw error;
  }
  // Rule P (draft-room-version.ts): the draft room shows the active season.
  await publishDraftRoomChange();
  await logAdminAction({
    action: "setSeasonPhase",
    summary: `Season phase ${PHASE_LABELS[season.status as SeasonStatus]} → ${PHASE_LABELS[target]}`,
    seasonId: season.id,
  });
  let notificationWarning = "";
  if (
    season.status === SEASON_STATUS.DRAFT &&
    target === SEASON_STATUS.REGULAR_SEASON
  ) {
    // The phase has committed; a failed read only costs the post its list.
    const opening = await seasonOpeningSlate(season.id).catch(() => undefined);
    const sent = await sendDiscordMessage(
      // Fantasy is open until the first import locks it; say so while it is.
      regularSeasonStartedMessage(season.name, opening, !season.fantasyLockedAt),
    );
    if (!sent) {
      notificationWarning =
        " — the phase changed, but the Discord announcement failed; post the schedule link manually";
    }
  }
  refresh();
  return {
    message: `Season moved to ${PHASE_LABELS[target]}${notificationWarning}`,
  };
}

/** Rename the active season — its name is the hero title on the home page. */
export async function renameSeason(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const admin = await adminOrError();
  if ("error" in admin) return admin;
  const claim = await renderedSeasonClaim(formData);
  if ("error" in claim) return claim;
  const name = str(formData, "name").trim().slice(0, 60);
  if (!name) return { error: "Enter a season name" };
  if (!(await updateRenderedSeason(claim, { name }))) {
    return staleSeasonSettingsError;
  }
  // Rule P (draft-room-version.ts): the draft room shows the active season.
  await publishDraftRoomChange();
  await logAdminAction({
    action: "renameSeason",
    summary: `Renamed season "${claim.season.name}" → "${name}"`,
    seasonId: claim.season.id,
  });
  refresh();
  return { message: `Season renamed to ${name}` };
}

/**
 * Break-glass: invalidate EVERY signed-in session (advances the session epoch).
 * Use if a token may have leaked / an account is compromised — everyone,
 * including the admin who ran it, must log in again. Normal logout is unchanged.
 */
export async function revokeAllSessions(
  _prev: ActionResult,
  _fd: FormData,
): Promise<ActionResult> {
  const admin = await adminOrError();
  if ("error" in admin) return admin;
  await bumpSessionEpoch();
  await logAdminAction({
    action: "revokeAllSessions",
    summary: "Revoked every outstanding login session",
    actor: admin,
  });
  refresh();
  return {
    message: "Signed out all users — everyone must log in again.",
  };
}

/** Set the active season's soft MMR limit / review threshold (0 = none). */
export async function setMaxMmr(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const admin = await adminOrError();
  if ("error" in admin) return admin;
  const claim = await renderedSeasonClaim(formData);
  if ("error" in claim) return claim;
  const season = claim.season;
  const maxMmr = clampInt(
    formData,
    "maxMmr",
    season.maxMmr,
    0,
    HARD_MMR_CEILING,
  );
  if (!(await updateRenderedSeason(claim, { maxMmr }))) {
    return staleSeasonSettingsError;
  }
  await logAdminAction({
    action: "setMaxMmr",
    summary:
      maxMmr > 0
        ? `Set the soft MMR review threshold to ${maxMmr}`
        : "Cleared the soft MMR review threshold",
    seasonId: season.id,
  });
  refresh();
  return {
    message:
      maxMmr > 0
        ? `Soft MMR review limit set to ${maxMmr}`
        : "Soft MMR review limit cleared",
  };
}

/**
 * Edit the season's draft settings after creation.
 *
 * These were write-once at Create-season: the only way to change a team size
 * or budget you'd second-guessed was a NEW season, which orphans every
 * registration made so far. They only take effect at `startDraft` (budgets)
 * and during the auction (team size, the clocks), so editing them before the
 * draft is safe; afterwards the numbers are baked into rosters, spend and the
 * running clocks, so refuse. A form without the clock fields (rendered by an
 * older build) keeps the stored clocks.
 */
export async function setDraftSettings(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const admin = await adminOrError();
  if ("error" in admin) return admin;
  const claim = await renderedSeasonClaim(formData);
  if ("error" in claim) return claim;
  const season = claim.season;
  const expectedActiveSeasonId = claim.expectedId;
  const teamSize = clampInt(formData, "teamSize", season.teamSize, 2, 10);
  const minTeams = clampInt(formData, "minTeams", season.minTeams, 2, 32);
  const draftBudget = clampInt(
    formData,
    "draftBudget",
    season.draftBudget,
    10,
    100000,
  );
  const budgetMmrWeight = clampInt(
    formData,
    "budgetMmrWeight",
    season.budgetMmrWeight,
    0,
    50,
  );
  // The bounds are the engine's (normalizeDraftClocks), which also keeps the
  // short clock no longer than the full one; the toast says what was stored.
  const clocks = normalizeDraftClocks({
    bidSeconds: clampInt(
      formData,
      "draftBidSeconds",
      season.draftBidSeconds,
      DRAFT_CLOCK_LIMITS.bidSeconds.min,
      DRAFT_CLOCK_LIMITS.bidSeconds.max,
    ),
    uncontestedBidSeconds: clampInt(
      formData,
      "draftUncontestedBidSeconds",
      season.draftUncontestedBidSeconds,
      DRAFT_CLOCK_LIMITS.uncontestedBidSeconds.min,
      DRAFT_CLOCK_LIMITS.uncontestedBidSeconds.max,
    ),
    nominationSeconds: clampInt(
      formData,
      "draftNominationSeconds",
      season.draftNominationSeconds,
      DRAFT_CLOCK_LIMITS.nominationSeconds.min,
      DRAFT_CLOCK_LIMITS.nominationSeconds.max,
    ),
  });
  await raceHook("admin.setDraftSettings.beforeTx");
  try {
    await prisma.$transaction(
      async (tx) => {
        const [currentSeason, draft] = await Promise.all([
          tx.season.findUnique({
            where: { id: expectedActiveSeasonId },
            select: { isActive: true, status: true, updatedAt: true },
          }),
          tx.draft.findUnique({
            where: { seasonId: expectedActiveSeasonId },
            select: { status: true },
          }),
        ]);
        if (
          !currentSeason?.isActive ||
          currentSeason.updatedAt.getTime() !==
            claim.expectedUpdatedAt.getTime()
        ) {
          throw new ActiveSeasonChangedError();
        }
        if (!draftSetupOpen(currentSeason.status, draft?.status)) {
          throw new DraftSetupLockedError(
            draftSetupLockedMessage(currentSeason.status, draft?.status),
          );
        }
        const updated = await tx.season.updateMany({
          where: {
            id: expectedActiveSeasonId,
            isActive: true,
            status: currentSeason.status,
            updatedAt: claim.expectedUpdatedAt,
          },
          data: {
            teamSize,
            minTeams,
            draftBudget,
            budgetMmrWeight,
            draftBidSeconds: clocks.bidSeconds,
            draftUncontestedBidSeconds: clocks.uncontestedBidSeconds,
            draftNominationSeconds: clocks.nominationSeconds,
          },
        });
        if (updated.count === 0) throw new ActiveSeasonChangedError();
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  } catch (error) {
    if (error instanceof DraftSetupLockedError) return { error: error.message };
    if (
      error instanceof ActiveSeasonChangedError ||
      isSerializationConflict(error)
    ) {
      return {
        error: "The season or draft just changed — reload and try again.",
      };
    }
    throw error;
  }
  // Rule P (draft-room-version.ts): the draft room shows the active season.
  await publishDraftRoomChange();
  await logAdminAction({
    action: "setDraftSettings",
    summary: `Set draft configuration to teams of ${teamSize}, target ${minTeams}, $${draftBudget}, MMR weight ${budgetMmrWeight}%, ${draftClocksLine(clocks)}`,
    seasonId: season.id,
  });
  refresh();
  return {
    // The team goal too: it moves Home's "N more to reach the goal" count.
    message: `Draft settings saved · teams of ${teamSize}, a ${minTeams}-team goal, $${draftBudget} budget · ${draftClocksLine(clocks)}`,
  };
}

/**
 * Set the best-of series lengths for regular / playoff / final matches. Regular
 * may be even (a Bo2 can draw 1-1); playoff & final are forced odd so they can't
 * tie. Each fixture carries its own length (copied when it is created), so the
 * save also moves every existing fixture of that phase that has not started
 * (see syncUnstartedSeriesLengths). Completed series, series under way and
 * fixtures past their kickoff keep theirs, and the toast names what it left.
 */
export async function setSeriesLengths(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const admin = await adminOrError();
  if ("error" in admin) return admin;
  const claim = await renderedSeasonClaim(formData);
  if ("error" in claim) return claim;
  const season = claim.season;
  const regularBestOf = clampInt(
    formData,
    "regularBestOf",
    season.regularBestOf,
    1,
    15,
  );
  let playoffBestOf = clampInt(
    formData,
    "playoffBestOf",
    season.playoffBestOf,
    1,
    15,
  );
  let finalBestOf = clampInt(
    formData,
    "finalBestOf",
    season.finalBestOf,
    1,
    15,
  );
  if (playoffBestOf % 2 === 0) playoffBestOf += 1;
  if (finalBestOf % 2 === 0) finalBestOf += 1;
  const lengths: SeriesLengths = { regularBestOf, playoffBestOf, finalBestOf };
  // One clock for every attempt: a fixture judged "not kicked off" is judged
  // against the moment the admin pressed Save.
  const now = new Date();
  // Test seam: another settings save landing between the rendered claim's
  // read and this transaction must refuse inside it, before any fixture moves.
  await raceHook("admin.setSeriesLengths.beforeTransaction");
  let syncs: SeriesLengthSync[] | null;
  try {
    // Serializable, because the bracket and the schedule create fixtures
    // from these settings in their own Serializable transactions: a round
    // built from the old length either commits first (and this sync moves
    // it) or conflicts. Result writers (recordResult, imports, withdrawals)
    // re-read bestOf and write the same Match row in Serializable
    // transactions, so a score judged against the old length cannot land on
    // the new one. A conflict is retried: the worker's result scan touches
    // fixture rows every minute, and a fresh attempt re-claims the rendered
    // season, so a real change still refuses.
    syncs = await retrySerializable(() =>
      prisma.$transaction(
        async (tx) => {
          // The first write: a stale form may still refuse here without
          // leaving anything half-done.
          if (!(await updateRenderedSeason(claim, lengths, tx))) return null;
          return syncUnstartedSeriesLengths(
            tx,
            claim.expectedId,
            lengths,
            now,
          );
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      ),
    );
  } catch (error) {
    if (!isSerializationConflict(error)) throw error;
    return {
      error:
        "A match or the season changed while saving — reload and try again.",
    };
  }
  if (!syncs) return staleSeasonSettingsError;
  const note = seriesLengthSyncNote(syncs);
  await logAdminAction({
    action: "setSeriesLengths",
    summary: `Set series lengths to regular Bo${regularBestOf}, playoffs Bo${playoffBestOf}, final Bo${finalBestOf}${note}`,
    seasonId: season.id,
  });
  refresh();
  return {
    message: `Series lengths saved · regular Bo${regularBestOf}, playoffs Bo${playoffBestOf}, final Bo${finalBestOf}${note}`,
  };
}

/** A save the season's state refuses; its message is the toast. */
class FormatSaveRefusal extends Error {}

/**
 * Save the season's format (the season builder). Before the schedule exists
 * it is the plan generation will build; while fixtures exist and no result
 * does, only the playoff places change here, in place, and a change to the
 * groups or how often teams meet goes through Regenerate, which writes the
 * layout with its fixtures. Locked while any result stands
 * (`formatEditState`, which the card shares).
 */
export async function saveSeasonFormat(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const admin = await adminOrError();
  if ("error" in admin) return admin;
  const claim = await renderedSeasonClaim(formData);
  if ("error" in claim) return claim;
  const choice = parseFormatChoice({
    formatChoice: str(formData, "formatChoice"),
    groups: str(formData, "groups"),
    meet: str(formData, "meet"),
    playoffs: str(formData, "playoffs"),
    doubleElimination: str(formData, "doubleElimination"),
  });
  if (!choice) {
    return {
      error:
        "Pick Recommended, or a layout: one table or two groups, once or twice, and the top 2, 4 or 8.",
    };
  }
  const nextConfig = serializeFormatConfig(choice.kind === "CUSTOM" ? choice.knobs : null);
  const seasonId = claim.expectedId;
  let saved: {
    teamCount: number;
    built: boolean;
    /** A built season's playoff places moved (the result stamp did too). */
    cutMoved: boolean;
    countFinal: boolean;
    before: SeasonFormat | null;
    after: SeasonFormat | null;
  } | null;
  try {
    // Serializable, with both rivals in its read set: generate and swap
    // read this row and write the fixtures this counts, and a first result
    // (recordResult, an import, a withdrawal) reads this row and writes the
    // matches and games this counts. Whichever commits second conflicts.
    saved = await retrySerializable(() =>
      prisma.$transaction(
        async (tx) => {
          const [season, draft, teams, regularFixtures, regularResults, games] =
            await Promise.all([
              tx.season.findUnique({
                where: { id: seasonId },
                select: { isActive: true, status: true, firstMatchNight: true, ...SEASON_FORMAT_SELECT },
              }),
              tx.draft.findUnique({ where: { seasonId }, select: { status: true } }),
              tx.team.findMany({ where: { seasonId }, select: { groupKey: true } }),
              tx.match.count({ where: { seasonId, phase: MATCH_PHASE.REGULAR } }),
              tx.match.count({
                where: {
                  seasonId,
                  phase: MATCH_PHASE.REGULAR,
                  status: MATCH_STATUS.COMPLETED,
                },
              }),
              tx.game.count({ where: { match: { seasonId } } }),
            ]);
          if (!season?.isActive) return null;
          const state = formatEditState({
            seasonStatus: season.status,
            draftStatus: draft?.status,
            regularFixtures,
            regularResults,
            games,
          });
          if (state.mode === "LOCKED") {
            throw new FormatSaveRefusal(`${state.lockReason} Nothing was changed.`);
          }
          // Fixtures built from a format this version can't read: it can't
          // tell whether a new layout keeps them, so only a rebuild may
          // replace it (generate saves the layout with its fixtures).
          if (
            state.mode === "BUILT" &&
            parseFormatConfig(season.formatConfig).kind === "UNREADABLE"
          ) {
            throw new FormatSaveRefusal(
              "These fixtures were built from a format saved by a newer version of the site, so this version can't tell whether a new layout keeps them. Use Regenerate schedule, which saves the layout with its new fixtures. Nothing was changed.",
            );
          }
          const before = resolveSeasonFormat(season, teams, regularFixtures > 0);
          const after = plannedSeasonFormat({ formatConfig: nextConfig }, teams.length);
          if (
            state.mode === "BUILT" &&
            before &&
            after &&
            (before.kind !== after.kind ||
              before.doubleRound !== after.doubleRound ||
              before.groupSizes.join() !== after.groupSizes.join())
          ) {
            throw new FormatSaveRefusal(
              "That changes the groups or how often teams meet, so the fixtures must be rebuilt. Use Regenerate schedule, which saves the layout with its new fixtures. Nothing was changed.",
            );
          }
          if (state.countFinal && choice.kind === "CUSTOM") {
            const [error] = formatProblems(choice.knobs, teams.length).errors;
            if (error) {
              throw new FormatSaveRefusal(
                `This layout doesn't fit the season's ${teams.length} teams: ${error} Nothing was changed.`,
              );
            }
          }
          if (after?.doubleElimination) {
            const timing = compactNightProblem(after.doubleElimination, season.firstMatchNight);
            if (timing) throw new FormatSaveRefusal(timing);
          }
          // The first write: a stale form still refuses without a half-save.
          if (!(await updateRenderedSeason(claim, { formatConfig: nextConfig }, tx))) {
            return null;
          }
          // The playoff cut moved under existing fixtures: public snapshots
          // are keyed on the result stamp. A save that resolves to the same
          // cut (a custom layout equal to Recommended) moves nothing.
          const cutMoved =
            state.mode === "BUILT" && before?.playoffSpots !== after?.playoffSpots;
          if (cutMoved || (state.mode === "BUILT" && (before?.doubleElimination || after?.doubleElimination))) {
            await stampResultChange(tx);
          }
          return {
            teamCount: teams.length,
            built: state.mode === "BUILT",
            cutMoved,
            countFinal: state.countFinal,
            before,
            after,
          };
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      ),
    );
  } catch (error) {
    if (error instanceof FormatSaveRefusal) return { error: error.message };
    if (!isSerializationConflict(error)) throw error;
    return {
      error:
        "The season changed while the format was being saved. Nothing was changed; reload and try again.",
    };
  }
  if (!saved) return staleSeasonSettingsError;
  const label = choice.kind === "CUSTOM" ? knobsLabel(choice.knobs) : "Recommended";
  const length = saved.after ? ` · ${seasonLengthPhrase(saved.after)} with ${saved.teamCount} teams` : "";
  const unfit =
    !saved.countFinal && choice.kind === "CUSTOM"
      ? formatProblems(choice.knobs, saved.teamCount).errors[0]
      : undefined;
  const diff = saved.before && saved.after ? formatDiff(saved.before, saved.after) : "";
  await logAdminAction({
    action: "saveSeasonFormat",
    summary: `Season format: ${saved.before ? formatName(saved.before) : "none"} → ${label}${diff ? ` (${diff})` : ""}`,
    seasonId: claim.season.id,
  });
  refresh();
  return {
    message: `Season format saved · ${label}${length}${
      saved.built
        ? saved.cutMoved
          ? " · the fixtures stay as they are; only the playoff places changed"
          : " · the fixtures and the playoff places stay as they are"
        : ""
    }${unfit ? ` · with ${saved.teamCount} captains today it can't be generated: ${unfit}` : ""}`,
  };
}

/**
 * Move every fixture of the season that has not started to its phase's saved
 * length. "Not started" is claimed in the WHERE: SCHEDULED, 0-0, no game, and
 * a kickoff still ahead (or unset). A fixture past its kickoff may have been
 * played with its games not imported yet (the feed reads 25 minutes after
 * kickoff, the roster fallback after three hours), and importing a Bo5's games
 * into a Bo3 stops at the first 2-0. Counts, afterwards, the unfinished
 * fixtures left at another length, so the admin is told about each.
 */
async function syncUnstartedSeriesLengths(
  tx: Prisma.TransactionClient,
  seasonId: string,
  lengths: SeriesLengths,
  now: Date,
): Promise<SeriesLengthSync[]> {
  const syncs: SeriesLengthSync[] = [];
  for (const { phase, field } of SERIES_LENGTH_PHASES) {
    const bestOf = lengths[field];
    const moved = await tx.match.updateMany({
      where: {
        seasonId,
        phase: phase,
        status: MATCH_STATUS.SCHEDULED,
        homeScore: 0,
        awayScore: 0,
        games: { none: {} },
        bestOf: { not: bestOf },
        OR: [{ scheduledAt: null }, { scheduledAt: { gt: now } }],
      },
      data: { bestOf },
    });
    const [left, kickedOff] = await Promise.all([
      tx.match.count({
        where: {
          seasonId,
          phase,
          status: { not: MATCH_STATUS.COMPLETED },
          bestOf: { not: bestOf },
        },
      }),
      tx.match.count({
        where: {
          seasonId,
          phase,
          status: MATCH_STATUS.SCHEDULED,
          homeScore: 0,
          awayScore: 0,
          games: { none: {} },
          bestOf: { not: bestOf },
          scheduledAt: { lte: now },
        },
      }),
    ]);
    syncs.push({
      phase,
      bestOf,
      updated: moved.count,
      underWay: left - kickedOff,
      kickedOff,
    });
  }
  return syncs;
}

/** Set (or clear) the season's Valve league id for in-client league games. */
export async function setLeagueId(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const admin = await adminOrError();
  if ("error" in admin) return admin;
  const claim = await renderedSeasonClaim(formData);
  if ("error" in claim) return claim;
  const value = str(formData, "dotaLeagueId").trim();
  // Empty means "clear it" — an explicit, useful action (it turns the league
  // feed off and hands auto-sync back to the per-match roster scan).
  if (!value) {
    if (!(await updateRenderedSeason(claim, { dotaLeagueId: null }))) {
      return staleSeasonSettingsError;
    }
    await logAdminAction({
      action: "setLeagueId",
      summary:
        "Cleared the Valve league id; automatic results returned to roster scans",
      seasonId: claim.season.id,
    });
    refresh();
    return { message: "League id cleared — results sync by roster scan again" };
  }
  // REFUSE rather than store junk. This action used to take the first digit run
  // of anything, and a truthy-but-wrong id silently disables all result import
  // (see parseLeagueId). Leaving the stored id alone is the safe failure.
  const leagueId = parseLeagueId(value);
  if (!leagueId) {
    return {
      error:
        "That doesn't look like a league id — paste the number from the league's page (at least 4 digits), not the whole URL.",
    };
  }
  if (!(await updateRenderedSeason(claim, { dotaLeagueId: leagueId }))) {
    return staleSeasonSettingsError;
  }
  await logAdminAction({
    action: "setLeagueId",
    summary: `Set the Valve league id to ${leagueId}`,
    seasonId: claim.season.id,
  });
  refresh();
  return { message: `League id set to ${leagueId}` };
}

/**
 * Set (or clear) the per-season weekly match slot shown before signup.
 * Empty clears it back to the app-wide default (MATCH_SCHEDULE.label).
 */
export async function setMatchSchedule(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const admin = await adminOrError();
  if ("error" in admin) return admin;
  const claim = await renderedSeasonClaim(formData);
  if ("error" in claim) return claim;
  const value = str(formData, "matchSchedule").trim().slice(0, 80);
  if (
    !(await updateRenderedSeason(claim, {
      matchSchedule: value || null,
    }))
  ) {
    return staleSeasonSettingsError;
  }
  await logAdminAction({
    action: "setMatchSchedule",
    summary: value
      ? `Set the published weekly match slot to "${value}"`
      : "Cleared the custom weekly match slot; the league default applies",
    seasonId: claim.season.id,
  });
  refresh();
  return {
    message: value
      ? `Match-night schedule saved: ${value}`
      : "Match-night schedule cleared — the league default now applies",
  };
}

/**
 * Open the season's roll call (Home's "I'm in" for the match night) from
 * /admin's Roll call section. Refused while it can't run: outside signups
 * and the draft, with no match night set, or while a match-night poll is
 * still deciding it (rollCallCannotOpen). Answers given before a close count
 * again, as long as the night hasn't moved.
 */
export async function openRollCall(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const admin = await adminOrError();
  if ("error" in admin) return admin;
  const claim = await renderedSeasonClaim(formData);
  if ("error" in claim) return claim;
  const refusal = await rollCallOpenRefusal();
  if (refusal) return { error: refusal };
  if (claim.season.rollCallOpenedAt) {
    return { message: "The roll call is already open on Home." };
  }
  if (!(await updateRenderedSeason(claim, { rollCallOpenedAt: new Date() }))) {
    return staleSeasonSettingsError;
  }
  // Rule P: an open roll call is the draft room's pool before the auction.
  await publishDraftRoomChange();
  await logAdminAction({
    action: "openRollCall",
    summary: "Opened the roll call on Home",
    seasonId: claim.season.id,
  });
  refresh();
  return {
    message:
      "Roll call open: every player signed up for the draft now sees \"I'm in\" on Home, with the list of who's in.",
  };
}

/** Close the roll call: Home stops showing it, and every answer is kept. */
export async function closeRollCall(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const admin = await adminOrError();
  if ("error" in admin) return admin;
  const claim = await renderedSeasonClaim(formData);
  if ("error" in claim) return claim;
  if (!claim.season.rollCallOpenedAt) {
    return { message: "The roll call is already closed." };
  }
  if (!(await updateRenderedSeason(claim, { rollCallOpenedAt: null }))) {
    return staleSeasonSettingsError;
  }
  // Rule P: closing it puts every signup back in the room's pool.
  await publishDraftRoomChange();
  await logAdminAction({
    action: "closeRollCall",
    summary: "Closed the roll call on Home",
    seasonId: claim.season.id,
  });
  refresh();
  return { message: "Roll call closed. Home no longer shows it; every answer is kept." };
}

/**
 * Set when the next season's signups are planned to open, from the Season
 * handoff card while the league rests in Season complete. Home's hero prints
 * it with a countdown ("Next season: signups open …"). Display only: it opens
 * nothing, posts nothing and wakes no worker; "Open signups" stays the
 * admin's button.
 *
 * Refused outside Season complete (the card that renders the field shows only
 * there). The season check is read-time on purpose: the plan names the season
 * it was saved during (next-season.ts), so a save that loses a race with the
 * handoff lands on the old season's id and never shows.
 */
export async function setNextSeasonDate(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const admin = await adminOrError();
  if ("error" in admin) return admin;
  const season = await getActiveSeason();
  if (!season || season.id !== str(formData, "expectedActiveSeasonId").trim()) {
    return {
      error:
        "The active season changed while this page was open — reload before setting the next season's date.",
    };
  }
  if (season.status !== SEASON_STATUS.COMPLETE) {
    return {
      error:
        "The next season's date can be set once this season is complete.",
    };
  }
  const when = localDate(formData, "nextSignupsAt", "nextSignupsAtTs");
  if (!when) {
    return { error: "Pick the date and time the next season's signups open." };
  }
  const problem = nextSeasonDateProblem(when.getTime(), Date.now());
  if (problem) return { error: problem };
  if (!await saveSeasonPlan(formData, season.id, when.getTime())) {
    return { error: "The countdown changed. Refresh to review the date on Home." };
  }
  const label = formatLeagueTime(when);
  await logAdminAction({
    action: "setNextSeasonDate",
    summary: `Set the next season's signup date shown on Home to ${label}`,
    seasonId: season.id,
  });
  refresh();
  return {
    message: `Home now says the next season's signups open ${label}`,
  };
}

// A second admin may have updated the public countdown or opened signups.
// Compare the date shown to this admin in the same transaction as the write.
async function saveSeasonPlan(form: FormData, seasonId: string, signupsAtMs: number | null) {
  const key = SETTING_KEYS.NEXT_SEASON_PLAN;
  try {
    return await retrySerializable(() => prisma.$transaction(async tx => {
      const active = await tx.season.findMany({
        where: { isActive: true }, take: 2,
        select: { id: true, status: true },
      });
      if (active.length !== 1 || active[0].id !== seasonId || active[0].status !== SEASON_STATUS.COMPLETE) return false;
      const row = await tx.setting.findUnique({ where: { key } });
      const current = parseNextSeasonPlan(row?.value ?? null, seasonId);
      if (form.has("expectedDate") && str(form, "expectedDate") !== String(current?.signupsAtMs ?? "")) return false;
      if (signupsAtMs === null) {
        if (!current) return false;
        await tx.setting.delete({ where: { key } });
      } else {
        const value = serializeNextSeasonPlan({ seasonId, signupsAtMs });
        await tx.setting.upsert({ where: { key }, create: { key, value }, update: { value } });
      }
      return true;
    }, { isolationLevel: "Serializable" }));
  } catch (error) {
    if (isUniqueViolation(error) || isSerializationConflict(error)) return false;
    throw error;
  }
}

/** Take the next season's date off Home; it says "coming soon" again. */
export async function clearNextSeasonDate(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const admin = await adminOrError();
  if ("error" in admin) return admin;
  const season = await getActiveSeason();
  if (!season || (formData.has("expectedActiveSeasonId") && str(formData, "expectedActiveSeasonId") !== season.id)
    || !await saveSeasonPlan(formData, season.id, null)) {
    return { error: "The season or countdown changed. Refresh before clearing the date." };
  }
  await logAdminAction({
    action: "clearNextSeasonDate",
    summary:
      "Cleared the next season's signup date; Home says \"coming soon\" again",
    seasonId: season?.id ?? null,
  });
  refresh();
  return { message: "Next season's date cleared: Home says coming soon" };
}

/**
 * Set or clear the league's stream channel (/admin's Match stream card).
 * Playoff and final matches link to it: "Streamed on Twitch" before kickoff,
 * "Live now · Watch on Twitch" through the series, with a player on the match
 * page when the link names something one can show (broadcast.ts). It belongs
 * to the league, not a season, so it needs no active season and survives the
 * handoff. Blank clears it; anything else must pass normalizeStreamUrl, and
 * the toast says what was stored.
 */
export async function setLeagueStreamUrl(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const admin = await adminOrError();
  if ("error" in admin) return admin;
  const result = normalizeStreamUrl(str(formData, "streamUrl"));
  if ("error" in result) return { error: result.error };
  const season = await getActiveSeason();
  if (!result.stream) {
    await setSetting(SETTING_KEYS.LEAGUE_STREAM_URL, "");
    await logAdminAction({
      action: "setLeagueStreamUrl",
      summary: "Removed the league stream link; matches show no watch links",
      seasonId: season?.id ?? null,
    });
    refresh();
    return { message: "Stream link removed: matches show no watch links" };
  }
  await setSetting(SETTING_KEYS.LEAGUE_STREAM_URL, result.stream.url);
  await logAdminAction({
    action: "setLeagueStreamUrl",
    summary: `Set the league stream link to ${result.stream.url}`,
    seasonId: season?.id ?? null,
  });
  refresh();
  const saved = `Stream link saved: playoff and final matches now link to ${result.stream.url}`;
  // A link no player can show (a YouTube @handle, a site page) still links
  // out; say so, and what would play.
  if (streamEmbed(result.stream)) {
    return { message: `${saved}, and play it on the site while live` };
  }
  return {
    message: `${saved}. It can't play on the site: ${
      result.stream.platform === "YouTube"
        ? "use the live video's link or a youtube.com/channel/UC… link for that"
        : "use the channel's own link for that"
    }`,
  };
}
