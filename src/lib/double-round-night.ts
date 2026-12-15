import type { DoubleEliminationSettings } from "./double-elimination";
import { FIXTURE_CONFLICT_WINDOW_MS, upcomingRoundNight } from "./schedule";
import { doubleEliminationNight, firstPlayoffWeek } from "./season-format";

/**
 * A live bracket starts from the actual opening playoff week, which can
 * include extra tiebreaker weeks. Roll late series forward on their own
 * league clock, keeping a full fixture window between a moved lower
 * semifinal and the lower final even when they share a night.
 */
export function upcomingDoubleRoundNight(
  firstMatchNight: Date,
  playoff: readonly { week: number; scheduledAt: Date | null }[],
  nextRound: number,
  settings: DoubleEliminationSettings,
  breaks: readonly string[],
  nowMs: number,
  timeZone?: string | null,
) {
  const firstWeek = Math.min(...playoff.map((m) => m.week));
  const offset = firstPlayoffWeek(0, 0, settings.tiebreakWeek);
  const night = doubleEliminationNight(
    firstMatchNight, firstWeek - offset, nextRound, settings, breaks, timeZone,
  );
  const previous = Math.max(...playoff.map((m) => m.scheduledAt?.getTime() ?? 0));
  const earliest = Math.max(nowMs, previous + FIXTURE_CONFLICT_WINDOW_MS);
  return {
    week: night.week,
    scheduledAt: upcomingRoundNight(night.scheduledAt, 1, breaks, earliest, timeZone),
  };
}
