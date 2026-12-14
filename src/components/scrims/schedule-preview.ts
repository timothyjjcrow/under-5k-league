import { MATCH_STATUS, SCRIM_STATUS } from "@/lib/constants";
import { SCRIM_COLLISION_WINDOW_MS } from "@/lib/scrim-schedule-conflict";

type Booking = {
  id: string;
  status: string;
  scheduledAt: Date;
  hostTeamId: string;
  opponentTeamId: string | null;
};

type Fixture = {
  id: string;
  scheduledAt: Date | null;
  status: string;
  homeTeamId: string;
  awayTeamId: string;
};

export type Commitment = { at: number; type: "scrim" | "league match"; href: string };

/** Same season and same inclusive window as assertTeamTimeAvailable. Only
 * team event links and times cross the wire. Open offers do not reserve time. */
export function commitmentsFor(
  teamId: string,
  matches: readonly Fixture[],
  scrims: readonly Booking[],
): Commitment[] {
  const result: Commitment[] = [];
  for (const m of matches) {
    if (!m.scheduledAt || m.status === MATCH_STATUS.COMPLETED) continue;
    if (m.homeTeamId === teamId || m.awayTeamId === teamId) {
      result.push({ at: m.scheduledAt.getTime(), type: "league match", href: `/matches/${m.id}` });
    }
  }
  for (const s of scrims) {
    if (s.status !== SCRIM_STATUS.LIVE && s.status !== SCRIM_STATUS.SCHEDULED) continue;
    if (s.hostTeamId === teamId || s.opponentTeamId === teamId) {
      result.push({ at: s.scheduledAt.getTime(), type: "scrim", href: `/scrims/${s.id}` });
    }
  }
  return result.sort((a, b) => a.at - b.at);
}

export function clashAt(events: readonly Commitment[], ts: number) {
  return events.find((e) => Math.abs(e.at - ts) <= SCRIM_COLLISION_WINDOW_MS);
}

/** First free quarter hour after all adjacent four-hour blocks. */
export function nextFreeTime(events: readonly Commitment[], ts: number) {
  const quarter = 15 * 60_000;
  let next = ts;
  for (const event of events) {
    if (Math.abs(event.at - next) <= SCRIM_COLLISION_WINDOW_MS) {
      next = (Math.floor((event.at + SCRIM_COLLISION_WINDOW_MS) / quarter) + 1) * quarter;
    }
  }
  return next;
}
