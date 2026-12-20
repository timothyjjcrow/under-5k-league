import { Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { recordHistoryAction, type HistoryActor } from "./roster-history";
import { prisma } from "./prisma";
import {
  nextRoundPairings,
  slotIndex,
  slotRound,
  upcomingRoundNight,
} from "./schedule";
import {
  doubleEliminationOpeners,
  doubleEliminationRound,
  doubleRoundName,
  doubleSlotReset,
  isDoubleSlot,
} from "./double-elimination";
import { upcomingDoubleRoundNight } from "./double-round-night";
import { parseBreakDates } from "./season-breaks";
import { bracketShapeProblem, projectPlayoffField } from "./playoff-field";
import {
  FORMAT_UNREADABLE_MESSAGE,
  compactNightProblem,
  firstPlayoffWeek,
  parseFormatConfig,
} from "./season-format";
import {
  playoffSetupRevision,
  type PlayoffCommandIntent,
} from "./playoff-command";
import {
  DOTA_MATCH_KIND,
  MATCH_PHASE,
  MATCH_STATUS,
  SCRIM_STATUS,
  SEASON_STATUS,
  STANDIN_REQUEST_STATUS,
} from "./constants";
import { championMessage, getWebhookUrl, sendDiscordMessage } from "./discord";
import { raceHook } from "./race-hook";
import {
  championAnnouncedKey,
  playoffGamesArchiveKey,
  playoffRoundAnnouncedPrefix,
  playoffRoundBuiltKey,
  playoffRoundBuiltPrefix,
  resultAnnouncedKey,
  missingTicketKey,
  stampResultChange,
  weekReminderKey,
} from "./settings";
import { regularSeasonStatus } from "./schedule-status";
import { resolveChampionPresentation } from "./champion-presentation";
import {
  announcementDedupeKey,
  claimAnnouncementMarker,
  markAnnouncementFailed,
  markAnnouncementSent,
  releaseAnnouncementClaim,
} from "./announcement-marker";
import { UserFacingError } from "./user-facing-error";
import { describeScrimYield } from "./scrim-schedule-conflict";
import {
  ScrimClashChangedError,
  yieldScrimsToOfficialFixture,
  type OfficialFixtureScrimClash,
} from "./scrim-service";
import { playoffRoundLabel, scrimYieldedMessage } from "./scrim-discord";
import { mentionsOf, mentionUsers } from "./discord-mentions";
import { announcePlayoffRoundOnce } from "./playoff-round-announcement";
import { logAdminAction } from "./admin-log";
import { isSerializationConflict, isUniqueViolation } from "./prisma-errors";

/** One deleted playoff game, kept so the postseason can be re-imported. */
type ArchivedGame = { dotaMatchId: string; slot: string | null; week: number };

/** The round-build's inputs stopped being true mid-flight (reset / correction /
 *  close-out) — thrown inside the build transaction so nothing commits. */
class StaleBracketError extends Error {}

/** The bracket-build snapshot lost a race before its guarded phase write. */
class BracketBuildRaceError extends Error {}

const BRACKET_BUILD_RACE_MESSAGE =
  "The season, standings, or playoff bracket changed while it was being built — reload and try again";

/** Who the activity log names when no admin pressed anything. */
const AUTOMATION_ACTOR: HistoryActor = {
  id: "system",
  name: "League automation",
};

/**
 * A playoff round's night beats any practice booked near it (see
 * yieldScrimsToOfficialFixture). Cancel the booked scrims, keep the ones
 * already under way, and hand both back for reporting after commit.
 */
function yieldScrimsToRound(
  tx: Prisma.TransactionClient,
  seasonId: string,
  pairings: Array<{ home: string; away: string }>,
  scheduledAt: Date | null,
): Promise<OfficialFixtureScrimClash[]> {
  return yieldScrimsToOfficialFixture(tx, {
    seasonId,
    teamIds: [...new Set(pairings.flatMap((p) => [p.home, p.away]))],
    scheduledAt,
  });
}

/**
 * Post-commit and best-effort: each overridden scrim's two captains hear it on
 * Discord (mentioned, never a league broadcast), and the admin reads the same
 * facts in the activity log. A failed send or log never undoes the round.
 */
async function reportScrimYields(
  seasonId: string,
  clashes: OfficialFixtureScrimClash[],
  round: { pairs: number; scheduledAt: Date | null; doubleRound?: number },
  actor?: HistoryActor,
): Promise<string[]> {
  if (clashes.length === 0 || !round.scheduledAt) return [];
  const fixtureLabel = round.doubleRound !== undefined
    ? `the ${doubleRoundName(round.doubleRound).toLowerCase()}`
    : playoffRoundLabel(round.pairs);
  for (const clash of clashes) {
    try {
      await sendDiscordMessage(
        scrimYieldedMessage({
          scrimId: clash.id,
          hostTeamName: clash.hostTeamName,
          opponentTeamName: clash.opponentTeamName,
          scrimAtMs: clash.scheduledAt.getTime(),
          cancelled: clash.cancelled,
          fixtureLabel,
          fixtureAtMs: round.scheduledAt.getTime(),
        }),
        await mentionUsers(clash.captainIds),
      );
    } catch {
      console.error("[playoffs] SCRIM_YIELD_ANNOUNCEMENT_FAILED");
    }
  }
  const sentences = clashes.map((clash) =>
    describeScrimYield(clash, fixtureLabel, round.scheduledAt!),
  );
  await logAdminAction({
    action: "yieldScrimsToPlayoffs",
    summary: sentences.join(" "),
    seasonId,
    actor: actor ?? AUTOMATION_ACTOR,
  });
  return sentences;
}

/** A cover booking the teardown just deleted — display-ready so the ACTION can
 *  announce the stand-down without a second query. */
export type StandDown = {
  standinName: string;
  discordId: string | null;
  teamId: string;
  homeName: string;
  awayName: string;
  week: number;
};

export type PlayoffBracketClaim = {
  intent: PlayoffCommandIntent;
  expectedSeasonStatus: string;
  expectedRevision: string;
};

type PostseasonRemoval = {
  standDowns: StandDown[];
  removedGameCount: number;
  /** PENDING standin requests on the removed fixtures, gone by cascade. */
  standinRequestsCancelled: number;
};

/**
 * Preserve the exact removed fixture, game and lineup evidence transactionally,
 * while retaining the compact OpenDota ID archive used by reimport controls.
 * Reset playoffs and Return to regular season share this command so their
 * cascade cleanup and retention cannot drift apart.
 */
async function removePostseason(
  tx: Prisma.TransactionClient,
  seasonId: string,
  matches: { id: string; phase: string; week: number }[],
  intent: "RESET_PLAYOFFS" | "RETURN_TO_REGULAR_SEASON",
  actor?: HistoryActor,
): Promise<PostseasonRemoval> {
  const postseasonMatches = matches.filter(
    (match) => match.phase === MATCH_PHASE.PLAYOFF || match.phase === MATCH_PHASE.FINAL,
  );
  const archiveKey = playoffGamesArchiveKey(seasonId);
  const [doomedFixtures, priorRaw, doomedCover, doomedRequests] = await Promise.all([
    tx.match.findMany({
      where: { seasonId, phase: { in: [MATCH_PHASE.PLAYOFF, MATCH_PHASE.FINAL] } },
      orderBy: [{ week: "asc" }, { id: "asc" }],
      include: {
        games: { orderBy: { id: "asc" }, include: { participants: { orderBy: { sourceLineIndex: "asc" } } } },
        lineups: { orderBy: [{ teamId: "asc" }, { revision: "asc" }], include: { seats: { orderBy: { seatKey: "asc" } } } },
        standins: { orderBy: { id: "asc" } },
        homeTeam: { select: { name: true } },
        awayTeam: { select: { name: true } },
      },
    }),
    tx.setting.findUnique({ where: { key: archiveKey } }),
    tx.standinAssignment.findMany({
      where: {
        match: {
          seasonId,
          phase: { in: [MATCH_PHASE.PLAYOFF, MATCH_PHASE.FINAL] },
        },
      },
      select: {
        teamId: true,
        standin: { select: { name: true, discordId: true } },
        match: {
          select: {
            week: true,
            homeTeam: { select: { name: true } },
            awayTeam: { select: { name: true } },
          },
        },
      },
    }),
    // Waiting standin requests cascade with their fixture. Only counted, for
    // the admin's toast and log: a request is not cover, so nobody stands
    // down, and the rebuilt or withdrawn bracket leaves its captain nothing
    // to answer.
    tx.standinRequest.count({
      where: {
        status: STANDIN_REQUEST_STATUS.PENDING,
        match: {
          seasonId,
          phase: { in: [MATCH_PHASE.PLAYOFF, MATCH_PHASE.FINAL] },
        },
      },
    }),
  ]);

  // Test-only deterministic seam: every recovery/stand-down dependency has
  // been snapshotted, but no teardown write has begun. A child row committed
  // here must make this Serializable transaction lose rather than disappear
  // through the Match cascade without appearing in the snapshot above.
  await raceHook("playoffs.removePostseason.afterSnapshot");

  const operationId = randomUUID();
  for (const fixture of doomedFixtures) {
    // Required, not best-effort: a snapshot failure must roll back the reset.
    // One receipt per fixture keeps a natural archive boundary; no rows or
    // canonical payload fields are silently truncated. Contact details from
    // stand-down messaging are intentionally absent from this archive.
    await recordHistoryAction(tx, actor ?? { id: "unknown", name: "(actor not recorded)" },
      seasonId, "archiveRemovedPostseasonFixture", `Preserved playoff fixture ${fixture.id} before ${intent}`, {
        operationId, intent, capturedAt: new Date().toISOString(), fixture,
      });
  }
  const doomedGames = doomedFixtures.flatMap((fixture) => fixture.games.map((game) => ({
    dotaMatchId: game.dotaMatchId, match: { bracketSlot: fixture.bracketSlot, week: fixture.week },
  })));

  let prior: ArchivedGame[] = [];
  try {
    const parsed = JSON.parse(priorRaw?.value ?? "[]");
    if (Array.isArray(parsed)) prior = parsed as ArchivedGame[];
  } catch {
    // A corrupt prior receipt must not cost the ids being removed now.
  }
  const merged = [
    ...prior,
    ...doomedGames.map((game) => ({
      dotaMatchId: game.dotaMatchId,
      slot: game.match.bracketSlot,
      week: game.match.week,
    })),
  ];
  const archiveValue = JSON.stringify([
    ...new Map(merged.map((game) => [game.dotaMatchId, game])).values(),
  ]);

  await tx.setting.deleteMany({
    // Round markers (settings.ts's playoffRoundBuiltKey): without clearing
    // them, a reset season could never advance past a round it had already
    // built once.
    where: { key: { startsWith: playoffRoundBuiltPrefix(seasonId) } },
  });
  // …and their "round is set" posts: a post still queued for a round this
  // reset deletes must not go out, and the rebuilt round announces afresh.
  await tx.setting.deleteMany({
    where: { key: { startsWith: playoffRoundAnnouncedPrefix(seasonId) } },
  });
  await tx.setting.deleteMany({
    where: { key: championAnnouncedKey(seasonId) },
  });
  if (postseasonMatches.length > 0) {
    await tx.setting.deleteMany({
      where: {
        key: {
          in: postseasonMatches.flatMap(({ id }) => [resultAnnouncedKey(id), missingTicketKey(id)]),
        },
      },
    });
    const postseasonWeeks = [
      ...new Set(postseasonMatches.map((match) => match.week)),
    ];
    await tx.setting.deleteMany({
      where: {
        OR: postseasonWeeks.map((week) => ({
          key: { startsWith: `${weekReminderKey(seasonId, week)}:` },
        })),
      },
    });
  }
  if (doomedGames.length > 0) {
    await tx.setting.upsert({
      where: { key: archiveKey },
      create: { key: archiveKey, value: archiveValue },
      update: { value: archiveValue },
    });
    // The archive exists specifically so these games can be re-imported onto
    // the rebuilt bracket. Release their cross-mode claims in the same commit
    // that deletes the old playoff fixtures; otherwise the new global registry
    // would turn the recovery receipt into unusable IDs.
    await tx.dotaMatchClaim.deleteMany({
      where: {
        dotaMatchId: {
          in: doomedGames.map((game) => game.dotaMatchId),
        },
        kind: DOTA_MATCH_KIND.LEAGUE,
      },
    });
  }
  await tx.match.deleteMany({
    where: {
      seasonId,
      phase: { in: [MATCH_PHASE.PLAYOFF, MATCH_PHASE.FINAL] },
    },
  });

  return {
    removedGameCount: doomedGames.length,
    standinRequestsCancelled: doomedRequests,
    standDowns: doomedCover.map((assignment) => ({
      standinName: assignment.standin.name,
      discordId: assignment.standin.discordId,
      teamId: assignment.teamId,
      homeName: assignment.match.homeTeam.name,
      awayName: assignment.match.awayTeam.name,
      week: assignment.match.week,
    })),
  };
}

export async function createPlayoffBracket(
  seasonId: string,
  claim?: PlayoffBracketClaim,
  actor?: HistoryActor,
): Promise<{
  standDowns: StandDown[];
  removedGameCount: number;
  /** PENDING standin requests a reset removed with the old bracket. */
  standinRequestsCancelled: number;
  /** One admin-facing sentence per practice scrim the first round overrode. */
  scrimNotes: string[];
}> {
  // Test seam immediately before the authoritative snapshot. Every input used
  // below is read after this point, so a result, withdrawal, game import or
  // phase change that lands while an admin is looking at a stale page is either
  // included in the new bracket or refused — never silently overwritten.
  await raceHook("playoffs.create.beforeTx");

  let built;
  try {
    built = await prisma.$transaction(
      async (tx) => {
        const season = await tx.season.findUnique({ where: { id: seasonId } });
        if (!season) throw new UserFacingError("No season");
        if (!season.isActive) {
          throw new UserFacingError(
            "Only the active season can start or reset playoffs",
          );
        }

        const teams = await tx.team.findMany({ where: { seasonId } });
        if (
          season.status !== SEASON_STATUS.REGULAR_SEASON &&
          season.status !== SEASON_STATUS.PLAYOFFS &&
          season.status !== SEASON_STATUS.COMPLETE
        ) {
          throw new UserFacingError(
            "Playoffs can only start after the regular season or be reset from Playoffs/Complete",
          );
        }

        const matches = await tx.match.findMany({
          where: { seasonId },
          include: {
            games: { select: { id: true, dotaMatchId: true } },
            availability: { select: { id: true, userId: true, status: true } },
            standins: {
              select: {
                id: true,
                teamId: true,
                standinUserId: true,
                replacingUserId: true,
              },
            },
            predictions: {
              select: { id: true, userId: true, pickedTeamId: true },
            },
            reschedules: {
              select: {
                id: true,
                proposedById: true,
                proposedTime: true,
                status: true,
              },
            },
          },
        });
        const hasPostseason = matches.some(
          (match) => match.phase === MATCH_PHASE.PLAYOFF || match.phase === MATCH_PHASE.FINAL,
        );
        if (claim) {
          if (season.status !== claim.expectedSeasonStatus) {
            throw new UserFacingError(
              "The season phase changed while this playoff control was open — reload and try again",
            );
          }
          const currentRevision = playoffSetupRevision({
            season,
            teams,
            matches,
          });
          if (currentRevision !== claim.expectedRevision) {
            throw new UserFacingError(
              "The standings, playoff bracket, imported games, or playoff activity changed while this control was open — reload before trying again",
            );
          }
          if (claim.intent === "start") {
            if (hasPostseason) {
              throw new UserFacingError(
                "The playoff bracket already exists — reload before using the separate Reset playoffs control",
              );
            }
            if (season.status !== SEASON_STATUS.REGULAR_SEASON) {
              throw new UserFacingError(
                "A new playoff bracket can only start from the Regular season phase",
              );
            }
          } else {
            if (!hasPostseason) {
              throw new UserFacingError(
                "There is no playoff bracket to reset — reload before starting it",
              );
            }
            if (
              season.status !== SEASON_STATUS.PLAYOFFS &&
              season.status !== SEASON_STATUS.COMPLETE
            ) {
              throw new UserFacingError(
                "A playoff bracket can only reset from Playoffs or Complete",
              );
            }
          }
        }
        const format = parseFormatConfig(season.formatConfig);
        if (format.kind === "UNREADABLE") {
          throw new UserFacingError(FORMAT_UNREADABLE_MESSAGE);
        }
        const playoffField = projectPlayoffField(teams, matches, season);
        if (playoffField.eligibleTeamIds.length < 2) {
          throw new UserFacingError(
            "Need at least 2 eligible teams for playoffs",
          );
        }

        const regular = regularSeasonStatus(matches);
        if (!regular.allComplete) {
          if (regular.total === 0) {
            throw new UserFacingError(
              "Generate and complete the regular-season schedule before starting playoffs",
            );
          }
          throw new UserFacingError(
            `${regular.pending} regular-season result${regular.pending === 1 ? " is" : "s are"} still outstanding`,
          );
        }

        if (playoffField.tiebreakers.error) {
          throw new UserFacingError(playoffField.tiebreakers.error);
        }
        if (!playoffField.tiebreakers.resolved || playoffField.seedingDeadHeatTeamIds.length > 0) {
          throw new UserFacingError(
            "Playoff qualification or seeding is still tied. Schedule and complete the tiebreaker week before starting playoffs.",
          );
        }

        const double = format.kind === "CUSTOM" ? format.knobs.doubleElimination : undefined;
        if (double) {
          if (playoffField.bracketSize !== 8 || playoffField.groups?.length !== 2) {
            throw new UserFacingError("Double elimination needs eight eligible teams in two groups.");
          }
          const timingProblem = compactNightProblem(double, season.firstMatchNight);
          if (timingProblem) throw new UserFacingError(timingProblem);
        }
        const shapeProblem = bracketShapeProblem(playoffField);
        if (shapeProblem) {
          throw new UserFacingError(`${shapeProblem} Nothing was changed.`);
        }

        const opening = double
          ? doubleEliminationOpeners(playoffField.seededTeamIds, double.reset)
          : null;
        if (opening && opening.length !== 4) {
          throw new UserFacingError("Double elimination requires eight different seeds.");
        }
        const pairings = opening ?? playoffField.pairings;
        const lastWeekOf = (phase: string) =>
          matches
            .filter((match) => match.phase === phase)
            .reduce((max, match) => Math.max(max, match.week), 0);
        // Always wait for actual tiebreakers, even if a week for them wasn't reserved.
        const roundOneWeek = firstPlayoffWeek(
          lastWeekOf(MATCH_PHASE.REGULAR),
          lastWeekOf(MATCH_PHASE.TIEBREAKER),
          double?.tiebreakWeek ?? true,
        );
        const phase =
          pairings.length === 1 ? MATCH_PHASE.FINAL : MATCH_PHASE.PLAYOFF;
        const bestOf =
          phase === MATCH_PHASE.FINAL
            ? season.finalBestOf
            : season.playoffBestOf;
        const lastTiebreakerKickoff = matches
          .filter((match) => match.phase === MATCH_PHASE.TIEBREAKER)
          .reduce((latest, match) => Math.max(latest, match.scheduledAt?.getTime() ?? 0), 0);
        const playoffScheduledAt = season.firstMatchNight
          ? upcomingRoundNight(
              season.firstMatchNight,
              roundOneWeek,
              parseBreakDates(season.breakDates),
              Math.max(Date.now(), lastTiebreakerKickoff + 1),
            )
          : null;
        // League fixtures win: a practice scrim booked near the first
        // round's night is cancelled (or, if already under way, kept and
        // reported) rather than blocking the bracket. Same transaction as the
        // build, so a failed build keeps the scrim booked.
        const scrimClashes = await yieldScrimsToRound(
          tx,
          seasonId,
          pairings,
          playoffScheduledAt,
        );
        // These teardown reads and deletes share this Serializable snapshot
        // with the fresh bracket creation. A late game import or standin claim
        // therefore conflicts instead of disappearing through a cascade.
        const removed = await removePostseason(tx, seasonId, matches, "RESET_PLAYOFFS", actor);
        await tx.match.createMany({
          data: pairings.map((pairing, index) => ({
            seasonId,
            week: roundOneWeek,
            phase,
            homeTeamId: pairing.home,
            awayTeamId: pairing.away,
            bracketSlot: opening?.[index].slot ?? `R0M${index}`,
            bestOf,
            scheduledAt: playoffScheduledAt,
          })),
        });
        const phaseClaim = await tx.season.updateMany({
          where: {
            id: seasonId,
            isActive: true,
            status: season.status,
          },
          data: { status: SEASON_STATUS.PLAYOFFS, championTeamId: null },
        });
        if (phaseClaim.count === 0) throw new BracketBuildRaceError();
        await stampResultChange(tx);

        return {
          ...removed,
          scrimClashes,
          round: {
            pairs: pairings.length,
            scheduledAt: playoffScheduledAt,
            doubleRound: double ? 0 : undefined,
          },
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  } catch (error) {
    if (
      error instanceof BracketBuildRaceError ||
      error instanceof ScrimClashChangedError ||
      isSerializationConflict(error)
    ) {
      throw new UserFacingError(BRACKET_BUILD_RACE_MESSAGE);
    }
    throw error;
  }
  const scrimNotes = await reportScrimYields(
    seasonId,
    built.scrimClashes,
    built.round,
    actor,
  );
  return {
    standDowns: built.standDowns,
    removedGameCount: built.removedGameCount,
    standinRequestsCancelled: built.standinRequestsCancelled,
    scrimNotes,
  };
}

/**
 * Deliberately tear down the postseason and reopen the existing regular
 * season for result correction. This is the only supported backward phase
 * transition once a bracket exists: a raw status flip would leave stale
 * playoff winners and a champion attached to a mutable table.
 */
export async function returnToRegularSeason(
  seasonId: string,
  claim: Pick<PlayoffBracketClaim, "expectedSeasonStatus" | "expectedRevision">,
  actor?: HistoryActor,
): Promise<PostseasonRemoval> {
  await raceHook("playoffs.returnToRegular.beforeTx");
  try {
    return await prisma.$transaction(
      async (tx) => {
        const season = await tx.season.findUnique({ where: { id: seasonId } });
        if (!season?.isActive) {
          throw new UserFacingError(
            "Only the active season can return to the regular season",
          );
        }
        if (
          season.status !== SEASON_STATUS.PLAYOFFS &&
          season.status !== SEASON_STATUS.COMPLETE
        ) {
          throw new UserFacingError(
            "Only a Playoffs or Complete season can return to the regular season",
          );
        }
        const [teams, matches] = await Promise.all([
          tx.team.findMany({ where: { seasonId } }),
          tx.match.findMany({
            where: { seasonId },
            include: {
              games: { select: { id: true, dotaMatchId: true } },
              availability: {
                select: { id: true, userId: true, status: true },
              },
              standins: {
                select: {
                  id: true,
                  teamId: true,
                  standinUserId: true,
                  replacingUserId: true,
                },
              },
              predictions: {
                select: { id: true, userId: true, pickedTeamId: true },
              },
              reschedules: {
                select: {
                  id: true,
                  proposedById: true,
                  proposedTime: true,
                  status: true,
                },
              },
            },
          }),
        ]);
        if (season.status !== claim.expectedSeasonStatus) {
          throw new UserFacingError(
            "The season phase changed while this recovery control was open — reload and try again",
          );
        }
        if (
          playoffSetupRevision({ season, teams, matches }) !==
          claim.expectedRevision
        ) {
          throw new UserFacingError(
            "The standings, playoff bracket, imported games, or playoff activity changed while this recovery control was open — reload before trying again",
          );
        }
        if (!matches.some((match) => match.phase === MATCH_PHASE.PLAYOFF || match.phase === MATCH_PHASE.FINAL)) {
          throw new UserFacingError("There is no playoff bracket to remove");
        }

        const removed = await removePostseason(tx, seasonId, matches, "RETURN_TO_REGULAR_SEASON", actor);
        const moved = await tx.season.updateMany({
          where: {
            id: seasonId,
            isActive: true,
            status: season.status,
          },
          data: {
            status: SEASON_STATUS.REGULAR_SEASON,
            championTeamId: null,
          },
        });
        if (moved.count !== 1) throw new BracketBuildRaceError();
        await stampResultChange(tx);
        return removed;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  } catch (error) {
    if (
      error instanceof BracketBuildRaceError ||
      isSerializationConflict(error)
    ) {
      throw new UserFacingError(BRACKET_BUILD_RACE_MESSAGE);
    }
    throw error;
  }
}

/**
 * After a playoff result is entered, advance the bracket: if the current
 * (latest) round is fully decided, either create the next round from its
 * winners or — if that round was the final — crown the champion and complete
 * the season. Safe to call after every result; no-ops until a round finishes.
 */
/**
 * Crown the champion in Discord exactly once, RETRYABLY.
 *
 * Unlike a series result this has exactly one natural trigger, ever:
 * advancePlayoffBracket early-returns unless the season is PLAYOFFS, and the
 * crowning claim has just set it COMPLETE — so nothing ever calls the path
 * again and a single failed send ate the message of the season permanently.
 * Same marker/`failed:` contract as announceSeriesResultOnce, so
 * retryFailedAnnouncements re-claims it.
 */
export async function announceChampionOnce(seasonId: string): Promise<boolean> {
  // No webhook ⇒ never burn the once-only marker (the announceSeriesResultOnce
  // rule: a league that wires Discord up later must still get its champion).
  if (!(await getWebhookUrl())) return false;
  const marker = championAnnouncedKey(seasonId);
  const claim = await claimAnnouncementMarker(marker);
  if (!claim) return false;
  const [season, matches] = await Promise.all([
    prisma.season.findUnique({
      where: { id: seasonId },
      select: { name: true, status: true, championTeamId: true },
    }),
    prisma.match.findMany({
      where: { seasonId },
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
  ]);
  const presentedChampionTeamId = season
    ? resolveChampionPresentation(season, matches).championTeamId
    : null;
  const champion = presentedChampionTeamId
    ? await prisma.team.findFirst({
        where: { id: presentedChampionTeamId, seasonId },
        select: {
          name: true,
          // The roster is congratulated, and its linked players mentioned.
          members: {
            orderBy: [{ isCaptain: "desc" }, { createdAt: "asc" }, { id: "asc" }],
            select: { user: { select: { name: true, discordId: true } } },
          },
        },
      })
    : null;
  // Un-crowned since (Reset playoffs) or the season is gone: there is nothing
  // to announce and never will be for THIS crowning. Drop the marker rather
  // than stamping `failed:`, which would make the sweep retry it forever and
  // starve real failures out of its take-window — the orphan lesson already
  // learned in retryFailedAnnouncements.
  if (!season || !champion) {
    await releaseAnnouncementClaim(claim);
    return false;
  }
  const roster = champion.members.map((member) => member.user);
  const sent = await sendDiscordMessage(
    championMessage(season.name, champion.name, seasonId, roster),
    // Every linked player on the winning roster: exactly the mentions the
    // post shows. Nobody else.
    mentionsOf(roster.map((player) => player.discordId)),
    {
      dedupeKey: announcementDedupeKey("champion", claim),
      marker: { key: claim.key, eventId: claim.eventId },
    },
  );
  if (!sent) {
    await markAnnouncementFailed(claim);
    return false;
  }
  return markAnnouncementSent(claim);
}

/** Returns true only when this caller committed a new round or champion. */
export async function advancePlayoffBracket(
  seasonId: string,
): Promise<boolean> {
  const season = await prisma.season.findUnique({ where: { id: seasonId } });
  if (!season?.isActive || season.status !== SEASON_STATUS.PLAYOFFS)
    return false;

  const playoff = await prisma.match.findMany({
    where: {
      seasonId,
      phase: { in: [MATCH_PHASE.PLAYOFF, MATCH_PHASE.FINAL] },
    },
  });
  if (playoff.length === 0) return false;

  // A double-elimination round can draw from *both* lanes and from
  // earlier rounds. Only the complete, consistent bracket proves its next step.
  const format = parseFormatConfig(season.formatConfig);
  const double = format.kind === "CUSTOM" ? format.knobs.doubleElimination : undefined;
  if (!!double !== playoff.some((m) => isDoubleSlot(m.bracketSlot))) return false;
  const plan = double ? doubleEliminationRound(playoff) : null;
  if (double && (!plan || doubleSlotReset(playoff[0].bracketSlot) !== double.reset)) return false;

  const maxRound = Math.max(...playoff.map((m) => slotRound(m.bracketSlot)));
  const current = playoff
    .filter((m) => slotRound(m.bracketSlot) === maxRound)
    .sort(
      (a, b) => (slotIndex(a.bracketSlot) ?? 0) - (slotIndex(b.bracketSlot) ?? 0),
    );

  const allDecided = current.every(
    (m) => m.status === MATCH_STATUS.COMPLETED && m.winnerTeamId,
  );
  if (!allDecided) return false;

  // The lower bracket has solo rounds. Even a grand final can still
  // require a reset, so only the explicit terminal step can crown a team.
  if (plan ? plan.championId !== null : current.length === 1) {
    if (current.length !== 1 || current[0].phase !== MATCH_PHASE.FINAL) return false;
    // The final is decided — crown the champion. Everything above is a cheap
    // preflight; the transaction below re-proves that this exact final is still
    // the sole latest round, is still completed, and still names the same
    // winner. A remove/reopen/correction changes the Match row, while crowning
    // changes the Season row, so a season-only CAS cannot detect that race.
    await raceHook("playoffs.advance.beforeCrown");
    const expectedFinal = current[0];
    let championTeamId: string | null = null;
    try {
      championTeamId = await prisma.$transaction(
        async (tx) => {
          const [seasonNow, playoffNow] = await Promise.all([
            tx.season.findUnique({
              where: { id: seasonId },
              select: { isActive: true, status: true },
            }),
            tx.match.findMany({
              where: {
                seasonId,
                phase: { in: [MATCH_PHASE.PLAYOFF, MATCH_PHASE.FINAL] },
              },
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
          ]);
          if (
            !seasonNow?.isActive ||
            seasonNow.status !== SEASON_STATUS.PLAYOFFS
          )
            return null;

          const latestRound = Math.max(
            ...playoffNow.map((match) => slotRound(match.bracketSlot)),
          );
          const latest = playoffNow.filter(
            (match) => slotRound(match.bracketSlot) === latestRound,
          );
          const finalNow = latest.length === 1 ? latest[0] : null;
          const winnerStillValid =
            finalNow?.id === expectedFinal.id &&
            finalNow.phase === MATCH_PHASE.FINAL &&
            finalNow.status === MATCH_STATUS.COMPLETED &&
            finalNow.winnerTeamId === expectedFinal.winnerTeamId &&
            (finalNow.winnerTeamId === finalNow.homeTeamId ||
              finalNow.winnerTeamId === finalNow.awayTeamId);
          if (!winnerStillValid) return null;
          if (plan && doubleEliminationRound(playoffNow)?.championId !== finalNow.winnerTeamId)
            return null;

          const crowned = await tx.season.updateMany({
            where: {
              id: seasonId,
              isActive: true,
              status: SEASON_STATUS.PLAYOFFS,
            },
            data: {
              championTeamId: finalNow.winnerTeamId,
              status: SEASON_STATUS.COMPLETE,
            },
          });
          if (crowned.count !== 1) return null;
          // The league is over: unstarted practice offers should not remain
          // actionable in the archive. Preserve LIVE scrims so an in-progress
          // series can still record its remaining games.
          await tx.scrim.updateMany({
            where: {
              seasonId,
              status: { in: [SCRIM_STATUS.OPEN, SCRIM_STATUS.SCHEDULED] },
            },
            data: { status: SCRIM_STATUS.CANCELLED },
          });
          await stampResultChange(tx);
          return finalNow.winnerTeamId;
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
    } catch (error) {
      // A concurrent correction/crown/reset won the Serializable ordering. Its
      // own caller either advances the fresh state or leaves it for the next
      // idempotent sync pass; this stale caller must not surface a false error.
      if (!isSerializationConflict(error)) throw error;
      return false;
    }
    if (!championTeamId) return false;
    // Best-effort AND retryable: the `crowned` claim above is still the
    // single-winner gate; the marker only adds a way back from a Discord blip.
    // The database crown is already committed, so even an unexpected marker or
    // transport exception must not erase this caller's truthful mutation signal.
    try {
      await announceChampionOnce(seasonId);
    } catch {
      // The crown is already durable. Log only a stable code: transport and
      // database exceptions can embed webhook URLs or player-controlled text,
      // while the persisted automation/outbox state is the operator detail.
      console.error("[playoffs] CHAMPION_ANNOUNCEMENT_FAILED");
    }
    return true;
  }

  const pairings = plan?.pairings ??
    nextRoundPairings(current.map((m) => m.winnerTeamId as string));
  const nextRound = plan?.round ?? maxRound + 1;
  const isFinal = plan ? nextRound >= 5 : pairings.length === 1;
  const phase = isFinal ? MATCH_PHASE.FINAL : MATCH_PHASE.PLAYOFF;
  const sources = plan ? playoff : current;

  // Two imports can decide the round's last two series near-simultaneously —
  // both reach here with allDecided true.
  //
  // A findFirst-then-createMany inside a transaction does NOT make that safe,
  // whatever the old comment here claimed: a read matching ZERO rows takes no
  // predicate lock, so on Postgres READ COMMITTED each caller is blind to the
  // other's uncommitted insert and BOTH build the round. Nothing else stops
  // them — Match has no unique constraint on bracketSlot. The damage is worst
  // at the final: two R{n}M0 rows make `current.length === 2`, so the
  // `current.length === 1` crowning branch above becomes unreachable and the
  // season NEVER gets a champion.
  //
  // The fix is the atomic Setting-row CREATE this codebase already uses for
  // exactly-once work (`weekReminder:`, `honorsAnnounced:`, `resultAnnounced:`).
  // It lives in the SAME transaction as the createMany, so a failed insert
  // rolls the marker back too, and P2002 — the only way a second caller can
  // lose — is caught OUTSIDE the callback, because a query error poisons a
  // Postgres transaction and the commit would fail if we swallowed it inside.
  const exists = await prisma.match.findFirst({
    where: { seasonId, bracketSlot: { startsWith: `R${nextRound}M` } },
    select: { id: true },
  });
  if (exists) return false; // cheap fast path; the claim below is the real guard
  await raceHook("playoffs.advance.beforeBuild");
  let built;
  try {
    built = await prisma.$transaction(
      async (tx) => {
        // Re-assert the build's INPUTS inside the transaction — everything
        // above was read at default isolation, several round trips ago. The
        // rival that made this real is Reset playoffs: its teardown deletes
        // the round markers FIRST, so a stale advance's marker create
        // SUCCEEDS and it would pair pre-reset winners into the brand-new
        // bracket — a phantom R{n} that is never COMPLETED, which makes
        // maxRound point at it forever: the rebuilt bracket can finish but
        // never advance, no champion, and the only repair is ANOTHER reset.
        // Re-reading the current round catches it (the reset deleted those
        // match rows); re-reading the winners catches a removeGame /
        // recordResult correction landing mid-build; re-reading Season catches
        // both a close-out phase flip and an explicit unfinished-season
        // cancellation racing the import (a round must not be built into a
        // COMPLETE or inactive season).
        const [seasonNow, currentNow] = await Promise.all([
          tx.season.findUnique({
            where: { id: seasonId },
            select: {
              isActive: true,
              status: true,
              playoffBestOf: true,
              finalBestOf: true,
              firstMatchNight: true,
              breakDates: true,
              formatConfig: true,
            },
          }),
          tx.match.findMany({
            where: plan
              ? { seasonId, phase: { in: [MATCH_PHASE.PLAYOFF, MATCH_PHASE.FINAL] } }
              : { id: { in: sources.map((m) => m.id) } },
            select: {
              id: true,
              week: true,
              scheduledAt: true,
              phase: true,
              bracketSlot: true,
              homeTeamId: true,
              awayTeamId: true,
              status: true,
              winnerTeamId: true,
            },
          }),
        ]);
        if (
          !seasonNow?.isActive ||
          seasonNow.status !== SEASON_STATUS.PLAYOFFS
        ) {
          throw new StaleBracketError();
        }
        const sourceById = new Map(sources.map((m) => [m.id, m]));
        const inputsHold =
          seasonNow.formatConfig === season.formatConfig &&
          currentNow.length === sources.length &&
          currentNow.every((m) => {
            const expected = sourceById.get(m.id);
            return expected &&
              m.status === MATCH_STATUS.COMPLETED &&
              m.winnerTeamId &&
              m.winnerTeamId === expected.winnerTeamId &&
              m.homeTeamId === expected.homeTeamId &&
              m.awayTeamId === expected.awayTeamId &&
              m.phase === expected.phase &&
              m.bracketSlot === expected.bracketSlot;
          });
        if (!inputsHold) throw new StaleBracketError();
        // Test seam (Postgres-only): a series-length save committing after
        // this read must not leave the new round at the old length.
        await raceHook("playoffs.advance.afterConfigRead");
        await tx.setting.create({
          data: {
            key: playoffRoundBuiltKey(seasonId, nextRound),
            value: new Date().toISOString(),
          },
        });
        if (plan && nextRound === 6) {
          // The first grand final is played at finalBestOf. If the lower
          // finalist forces a reset, move the FINAL designation atomically
          // so correction, archive and champion readers see one title match.
          await tx.match.update({
            where: { id: current[0].id },
            data: { phase: MATCH_PHASE.PLAYOFF },
          });
        }
        const lastWeek = Math.max(...currentNow.map((match) => match.week));
        let week = double?.compact && nextRound === 4 ? lastWeek : lastWeek + 1;
        const bestOf =
          phase === MATCH_PHASE.FINAL
            ? seasonNow.finalBestOf
            : seasonNow.playoffBestOf;
        const breaks = parseBreakDates(seasonNow.breakDates);
        const firstNight = seasonNow.firstMatchNight;
        let scheduledAt: Date | null = null;
        if (firstNight && double) {
          const night = upcomingDoubleRoundNight(
            firstNight, currentNow, nextRound, double, breaks, Date.now(),
          );
          week = night.week;
          scheduledAt = night.scheduledAt;
        } else if (firstNight) {
          scheduledAt = upcomingRoundNight(firstNight, week, breaks, Date.now());
        }
        // League fixtures win. A practice scrim booked near this round's
        // night used to leave the build marker unclaimed and the round (the
        // final included) unbuilt until someone noticed and cancelled it; it
        // is now cancelled here, or kept and reported if already under way.
        const scrimClashes = await yieldScrimsToRound(
          tx,
          seasonId,
          pairings,
          scheduledAt,
        );
        await tx.match.createMany({
          data: pairings.map((p, i) => ({
            seasonId,
            week,
            phase,
            homeTeamId: p.home,
            awayTeamId: p.away,
            bracketSlot: plan?.pairings[i].slot ?? `R${nextRound}M${i}`,
            bestOf,
            // Same guard as the first round: a round created after its arithmetic
            // date has passed must roll forward, not be born already stale.
            scheduledAt,
          })),
        });
        await stampResultChange(tx);
        return { scrimClashes, scheduledAt };
      },
      // Serializable so the reset (also Serializable, touching the same
      // marker/match/season rows) and this build are guaranteed to serialize —
      // one of them aborts with P2034 instead of interleaving.
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  } catch (e) {
    // Someone else is building (or already built) this exact round.
    if (isUniqueViolation(e)) return false;
    // SSI loser — a rival build or a reset serialized ahead of us.
    if (isSerializationConflict(e)) return false;
    // The bracket we computed from no longer exists as we read it.
    if (e instanceof StaleBracketError) return false;
    // A clashing scrim changed mid-build; the reconciler retries the same
    // idempotent advance on its next run.
    if (e instanceof ScrimClashChangedError) return false;
    throw e;
  }
  // Post-commit and best-effort, like the champion: the round is built
  // whatever Discord says, and this caller still reports the mutation.
  try {
    await announcePlayoffRoundOnce(seasonId, nextRound);
  } catch {
    console.error("[playoffs] ROUND_ANNOUNCEMENT_FAILED");
  }
  await reportScrimYields(seasonId, built.scrimClashes, {
    pairs: pairings.length,
    scheduledAt: built.scheduledAt,
    doubleRound: plan?.round,
  });
  return true;
}
