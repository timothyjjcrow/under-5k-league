import { MATCH_STATUS } from "@/lib/constants";
import { isRelevantOpenMatch, type SlateMatch } from "@/lib/schedule";

type Fixture = SlateMatch & { homeTeamId: string; awayTeamId: string };

// A moved fixture can now come after a later week. Keep stalled series
// available for reporting, without opening their controls on arrival when
// another match is happening now.
export function openFixtures<T extends Fixture>(
  matches: readonly T[],
  teamId: string,
  nowMs = Date.now(),
): T[] {
  const priority = (m: T) => {
    if (!isRelevantOpenMatch(m, nowMs)) return 2;
    return m.status === MATCH_STATUS.LIVE ? 0 : 1;
  };
  const time = (m: T) => m.scheduledAt?.getTime() ?? Number.MAX_SAFE_INTEGER;
  return matches
    .filter((m) => m.status !== MATCH_STATUS.COMPLETED &&
      (m.homeTeamId === teamId || m.awayTeamId === teamId))
    .sort((a, b) => priority(a) - priority(b) || time(a) - time(b) ||
      a.week - b.week || a.id.localeCompare(b.id));
}
