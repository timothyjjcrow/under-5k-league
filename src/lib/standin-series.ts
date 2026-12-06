import {
  effectiveDotaAccountId,
  type DotaAccountIdentity,
} from "./dota-account";
import { decodeGamePlayers } from "./player-stats";

/**
 * Whether a booked standin has played a recorded game of their series, read
 * from the games' box scores (`Game.players`, the canonical record).
 *
 * - "played": a line carries their user id or their Dota account.
 * - "unknown": a box score can't rule them out. It doesn't decode, a line was
 *   rejected, it has no lines, or a line has no user and no account that
 *   proves it isn't them (a private profile, or a standin with no known
 *   account). Unknown is never read as "sat out".
 * - "not_played": every game decodes and no line is theirs, or no game is
 *   recorded yet.
 *
 * Removal mid-series turns on this (`removeStandinGuarded`): a booking whose
 * standin played is part of the record and stays, since a re-import of their
 * game would drop their line and the "in for" history would go with it. One
 * whose standin sat every recorded game out is still only a plan, so the
 * captain can take it back, as before the series started. That is the
 * resumed series: a game postponed to a later night needs that night's cover.
 */
export type StandinSeriesPlay = "played" | "not_played" | "unknown";

export function standinSeriesPlay(
  games: readonly { players: string }[],
  standin: { userId: string; accountId: number | null },
): StandinSeriesPlay {
  let unknown = false;
  for (const game of games) {
    const decoded = decodeGamePlayers(game.players);
    if (decoded.players.length === 0 || decoded.malformed || decoded.invalidLines > 0)
      unknown = true;
    for (const line of decoded.players) {
      if (line.userId === standin.userId) return "played";
      if (standin.accountId != null && line.accountId === standin.accountId)
        return "played";
      // A line with no user could be them unless its account proves it isn't.
      if (
        line.userId == null &&
        (line.accountId == null || standin.accountId == null)
      )
        unknown = true;
    }
  }
  return unknown ? "unknown" : "not_played";
}

/** A booking that removal refuses mid-series, and why. */
export type StandinBookingLock = Exclude<StandinSeriesPlay, "not_played">;

/**
 * The bookings of one match that can't be removed, keyed by booking id. Every
 * other booking can: before the first game all of them, and mid-series those
 * whose standin sat every recorded game out. The UI and the service read the
 * same rule, so no page offers a Remove the server refuses.
 */
export function lockedStandinBookings(
  games: readonly { players: string }[],
  bookings: readonly {
    id: string;
    standinUserId: string;
    standin: DotaAccountIdentity;
  }[],
): Map<string, StandinBookingLock> {
  const locked = new Map<string, StandinBookingLock>();
  if (games.length === 0) return locked;
  for (const booking of bookings) {
    const play = standinSeriesPlay(games, {
      userId: booking.standinUserId,
      accountId: effectiveDotaAccountId(booking.standin),
    });
    if (play !== "not_played") locked.set(booking.id, play);
  }
  return locked;
}

/** The note a locked booking shows where its Remove would be. */
export function standinLockLabel(lock: StandinBookingLock): string {
  return lock === "played"
    ? "Locked: played in this series"
    : "Locked: a recorded game may include them";
}

/** Why the seat's standin can't be swapped, or how to swap them. */
export function standinSwapHint(play: StandinSeriesPlay): string {
  if (play === "not_played") return "remove that assignment first to swap";
  return play === "played"
    ? "they played in this series, so the booking can't be swapped — the remaining games record whoever actually plays"
    : "a recorded game of this series may include them, so the booking can't be swapped — the remaining games record whoever actually plays";
}

/** The refusal a locked booking's removal gets. */
export function standinRemoveRefusal(
  standinName: string,
  lock: StandinBookingLock,
): string {
  return lock === "played"
    ? `${standinName} played in this series, so the booking is part of its record and stays — the remaining games record whoever actually plays`
    : `A recorded game of this series may include ${standinName}, so the booking stays — the remaining games record whoever actually plays`;
}
