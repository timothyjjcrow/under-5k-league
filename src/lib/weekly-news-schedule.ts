import type { Match, Season } from "@prisma/client";
import { MATCH_PHASE, MATCH_STATUS, SEASON_STATUS } from "./constants";
import { doubleSlotCode } from "./double-elimination";
import { parseFormatConfig } from "./season-format";

type Fixture = Pick<Match, "week" | "bracketSlot" | "phase" | "status" | "forfeit" | "completedAt" | "winnerTeamId">;
type Schedule = Pick<Season, "status" | "championTeamId" | "formatConfig"> & { matches: readonly Fixture[] };

const HOUR = 3_600_000;
export const NEWS_WEEK_MS = 7 * 24 * HOUR;

/**
 * The scheduler and the publisher use the same clock. Give the final series
 * an hour for imports, corrections and post-game discussion. Late fixtures
 * move that clock with them, and an old season isn't replayed on rollout.
 */
export function weeklyNewsWindows(season: Schedule, nowMs: number) {
  const windows: { phase: string; week: number; publishAt: number }[] = [];
  if (season.status !== SEASON_STATUS.REGULAR_SEASON &&
      season.status !== SEASON_STATUS.PLAYOFFS &&
      season.status !== SEASON_STATUS.COMPLETE) return windows;

  const weeks = new Map<number, Fixture[]>();
  for (const match of season.matches) {
    const slate = weeks.get(match.week) ?? [];
    slate.push(match);
    weeks.set(match.week, slate);
  }
  for (const [week, slate] of weeks) {
    const { phase } = slate[0];
    if (week < 1 || week > 999 || !Number.isInteger(week) ||
        !Object.values(MATCH_PHASE).some((value) => value === phase) ||
        slate.some((m) => m.phase !== phase || m.status !== MATCH_STATUS.COMPLETED) ||
        slate.every((m) => m.forfeit)) continue;
    // A compact double-elimination night creates its second series only
    // after the lower semifinal ends. An import alone cannot close the week.
    if (slate.some((m) => doubleSlotCode(m.bracketSlot) === "LR5") &&
        !slate.some((m) => doubleSlotCode(m.bracketSlot) === "LBF")) {
      const format = parseFormatConfig(season.formatConfig);
      if (format.kind !== "CUSTOM" || format.knobs.doubleElimination?.compact !== false) continue;
    }
    if (phase === MATCH_PHASE.FINAL &&
        (season.status !== SEASON_STATUS.COMPLETE || !season.championTeamId ||
         slate[0].winnerTeamId !== season.championTeamId)) continue;
    const closedAt = Math.max(...slate.map((m) => m.completedAt?.getTime() ?? 0));
    if (closedAt > nowMs - NEWS_WEEK_MS && closedAt <= nowMs) {
      windows.push({ phase, week, publishAt: closedAt + HOUR });
    }
  }
  return windows.sort((a, b) => a.publishAt - b.publishAt || a.week - b.week);
}
