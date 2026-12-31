import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { singleActiveSeason } from "./season";
import { MATCH_PHASE, MATCH_STATUS, SEASON_STATUS } from "./constants";
import { type DoubleEliminationSettings } from "./double-elimination";
import { groupConversionPlans } from "./group-conversion";
import { compactNightProblem, parseFormatConfig, serializeFormatConfig } from "./season-format";
import { formatProblems, formatToken } from "./season-builder";
import { stampResultChange, weekReminderKey } from "./settings";
import { assertFixtureMoveFits } from "./fixture-conflict";
import { invalidateMatchNudges } from "./announcement-marker";
import { describeScrimConflict, findConfirmedScrimConflict } from "./scrim-schedule-conflict";
import { UserFacingError } from "./user-facing-error";

type Conversion = { kind: "CONVERT"; claim: string; confirmationName: string; clearActivity: boolean };
export type GroupChange = Conversion | { kind: "EDIT" };
type Input = {
  seasonId: string;
  expectedSeasonUpdatedAt: string;
  expectedFormat: string;
  settings: DoubleEliminationSettings;
  change: GroupChange;
};

const STALE = "The season, its fixtures or player activity changed. Reload and review the format before saving.";

async function convert(
  tx: Prisma.TransactionClient,
  season: Parameters<typeof groupConversionPlans>[0] & { name: string },
  teams: Parameters<typeof groupConversionPlans>[1],
  change: Conversion,
) {
  if (change.confirmationName.trim() !== season.name.trim()) {
    throw new UserFacingError("Type the season name exactly to confirm the change.");
  }
  const seasonId = season.id;
  const fixtures = await tx.match.findMany({ where: { seasonId }, include: { _count: true } });
  const plan = groupConversionPlans(season, teams, fixtures, Date.now()).find(p => p.claim === change.claim);
  if (!plan) throw new UserFacingError(STALE);
  if (plan.blocked.length > 0) {
    throw new UserFacingError(`This change would affect a fixture with activity or a revised kickoff (${plan.blocked[0]}). No fixtures changed.`);
  }

  // Remove only predictions whose pairing ceases to exist and check-ins
  // whose kickoff disappears. Any difference from the reviewed counts aborts.
  if (plan.picks || plan.checkins) {
    if (!change.clearActivity) throw new UserFacingError("Review and confirm the affected picks and check-ins.");
    const affected = [...plan.removed, ...plan.moves.map(m => m.id)];
    const picks = await tx.prediction.deleteMany({ where: { matchId: { in: plan.removed } } });
    const checkins = await tx.matchAvailability.deleteMany({ where: { matchId: { in: affected } } });
    if (picks.count !== plan.picks || checkins.count !== plan.checkins) throw new UserFacingError(STALE);
  }

  // Require empty fixtures in the writes as well as in the preview.
  // In particular, never let a cascade discard a newly booked standin.
  const untouched: Prisma.MatchWhereInput = {
    seasonId, phase: MATCH_PHASE.REGULAR, status: MATCH_STATUS.SCHEDULED,
    scheduleRevision: 0, logisticsRevision: 0, scheduledAt: { gt: new Date() },
    games: { none: {} }, availability: { none: {} }, reschedules: { none: {} },
    standins: { none: {} }, standinRequests: { none: {} }, standinOffers: { none: {} },
    lineups: { none: {} },
  };
  const removed = await tx.match.deleteMany({
    where: { ...untouched, id: { in: plan.removed }, predictions: { none: {} } },
  });
  if (removed.count !== 16) throw new UserFacingError(STALE);
  for (const move of plan.moves) {
    const changed = await tx.match.updateMany({
      where: { ...untouched, id: move.id },
      data: {
        week: move.week, scheduledAt: move.scheduledAt, scheduleRevision: { increment: 1 },
        kickoffChangedAt: new Date(), autoSyncedAt: null, autoSyncAttempts: 0,
      },
    });
    if (changed.count !== 1) throw new UserFacingError(STALE);
  }
  // Compare at final times, after other moved or removed fixtures are gone.
  for (const move of plan.moves) {
    const m = fixtures.find(f => f.id === move.id)!;
    const teamIds = [m.homeTeamId, m.awayTeamId];
    await assertFixtureMoveFits(tx, seasonId, m.id, teamIds, move.scheduledAt);
    const scrim = await findConfirmedScrimConflict(tx, { seasonId, teamIds, scheduledAt: move.scheduledAt });
    if (scrim) throw new UserFacingError(`A new kickoff conflicts with ${describeScrimConflict(scrim)}. Nothing changed.`);
  }
  const groups = { A: plan.groupA, B: plan.groupB };
  for (const [groupKey, ids] of Object.entries(groups)) {
    const changed = await tx.team.updateMany({
      where: { seasonId, id: { in: ids }, withdrawn: false, groupKey: null },
      data: { groupKey },
    });
    if (changed.count !== 4) throw new UserFacingError(STALE);
  }
  // Drop stale outbox sources for changed fixtures only. Week 1's reminders
  // and check-in throttles must survive along with its match IDs.
  for (const id of [...plan.removed, ...plan.moves.map(m => m.id)]) await invalidateMatchNudges(tx, id);
  const weeks = [2, 3, 4, 5, 6, 7].map(week => weekReminderKey(seasonId, week));
  await tx.setting.deleteMany({
    where: { OR: [{ key: { in: weeks } }, ...weeks.map(key => ({ key: { startsWith: key + ":" } }))] },
  });
  const names = new Map(teams.map(t => [t.id, t.name]));
  const draw = Object.entries(groups).map(([key, ids]) => `Group ${key} · ${ids.map(id => names.get(id)).join(", ")}`);
  return `Converted to two groups of four. Kept Week 1, moved ${plan.moves.length} kickoffs and removed 16 cross-group fixtures. Cleared ${plan.picks} picks and ${plan.checkins} check-ins. ${draw.join(". ")}`;
}

/** The edit path cannot change entrants, group membership or fixtures.
 * Seeding matches and the playoff bracket freeze their timing rules. */
export async function applyGroupChange(input: Input) {
  const { seasonId, settings, change } = input;
  return prisma.$transaction(async tx => {
    const season = singleActiveSeason(await tx.season.findMany({
      where: { isActive: true }, take: 2,
    }));
    if (!season || season.id !== seasonId || season.status !== SEASON_STATUS.REGULAR_SEASON ||
        season.updatedAt.toISOString() !== input.expectedSeasonUpdatedAt ||
        formatToken(season.formatConfig) !== input.expectedFormat) throw new UserFacingError(STALE);
    const teams = await tx.team.findMany({
      where: { seasonId }, select: { id: true, name: true, withdrawn: true, groupKey: true },
    });
    const stored = parseFormatConfig(season.formatConfig);
    const before = stored.kind === "CUSTOM" ? stored.knobs : null;
    if (change.kind === "EDIT" && (!before?.doubleElimination ||
        await tx.match.count({ where: { seasonId, phase: { not: MATCH_PHASE.REGULAR } } }))) {
      throw new UserFacingError("Playoff settings can only change before the first tiebreaker or playoff fixture.");
    }
    const knobs = {
      ...(change.kind === "EDIT" ? before! : { groups: 2, meet: 1, playoffs: 8 }),
      doubleElimination: settings,
    };
    const problem = formatProblems(knobs, teams.length).errors[0] ??
      compactNightProblem(settings, season.firstMatchNight);
    if (problem) throw new UserFacingError(problem);

    const summary = change.kind === "CONVERT"
      ? await convert(tx, season, teams, change)
      : "Saved double-elimination settings. Regular fixtures are unchanged.";
    const saved = await tx.season.updateMany({
      where: { id: seasonId, isActive: true, status: season.status, updatedAt: season.updatedAt,
        formatConfig: season.formatConfig },
      data: { formatConfig: serializeFormatConfig(knobs) },
    });
    if (saved.count !== 1) throw new UserFacingError(STALE);
    await stampResultChange(tx);
    return summary;
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}
