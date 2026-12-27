// The Captains page's and Home's "3 of 5 haven't checked in": which match it
// is about, and the words. Pure; `loadCaptainCheckins` reads the answers.

import { MATCH_STATUS, WEEK_REMINDER } from "./constants";
import { matchCheckinOpen } from "./league-lifecycle";

/**
 * How long before kickoff a missing answer becomes something to chase. Any
 * earlier and it would sit in "Needs you" all week, about a match nobody has
 * had reason to answer yet.
 */
export const CHASE_CHECKINS_HOURS = 72;

type Fixture = {
  id: string;
  status: string;
  scheduledAt: Date | null;
  homeTeamId: string;
  awayTeamId: string;
};

/**
 * The team's next match once its check-ins are worth chasing, or null. A
 * kickoff hours past is over, whatever its status says; a live series asks
 * for readiness on its own card.
 */
export function nextCheckinFixture<T extends Fixture>(
  matches: readonly T[],
  teamId: string,
  seasonStatus: string,
  draftStatus: string | null,
  nowMs: number,
): T | null {
  const from = nowMs - WEEK_REMINDER.BEHIND_HOURS * 3600_000;
  const until = nowMs + CHASE_CHECKINS_HOURS * 3600_000;
  const at = (m: T) => m.scheduledAt?.getTime() ?? NaN;
  return (
    matches
      .filter(
        (m) =>
          (m.homeTeamId === teamId || m.awayTeamId === teamId) &&
          m.status === MATCH_STATUS.SCHEDULED &&
          at(m) >= from &&
          at(m) <= until &&
          matchCheckinOpen(seasonStatus, draftStatus, m.status, m.scheduledAt, nowMs),
      )
      .sort((a, b) => at(a) - at(b) || a.id.localeCompare(b.id))[0] ?? null
  );
}

/** "3 of 5 haven't checked in" / "1 of 5 hasn't checked in". */
export function checkinsMissingLine(waiting: number, of: number): string {
  return `${waiting} of ${of} ${waiting === 1 ? "hasn't" : "haven't"} checked in`;
}
