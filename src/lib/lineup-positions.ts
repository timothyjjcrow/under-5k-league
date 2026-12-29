import { parseRoles } from "@/lib/roles";

const SEATS = ["1", "2", "3", "4", "5"] as const;

export type LineupSeat<T> = {
  /** The position this row stands for; null for a sixth player. */
  position: string | null;
  player: T | null;
};

/**
 * One team's players on positions 1 to 5, from the positions each picked at
 * signup. Signup positions are a set, not an order, so this seats as many
 * players as it can on one they picked, the earlier in `players` first, and
 * puts everyone else on what is left. It is a guess for reading two teams
 * side by side: the page says so.
 */
export function lineupByPosition<T extends { roles: string }>(players: readonly T[]): LineupSeat<T>[] {
  const five = players.slice(0, SEATS.length);
  const picked = five.map((player) => parseRoles(player.roles));
  let best: { seats: (number | null)[]; score: number } = { seats: [], score: -1 };
  // One more player on a pick always counts for more than which player it is.
  const worth = (i: number) => 64 + 2 ** (SEATS.length - 1 - i);
  // Five seats is at most 120 ways round. Trying them in order keeps the
  // answer the same on every load.
  const place = (seats: (number | null)[], used: Set<number>, score: number, empty: number) => {
    if (seats.length === SEATS.length) {
      if (score > best.score) best = { seats, score };
      return;
    }
    const seat = SEATS[seats.length];
    for (let i = 0; i < five.length; i++) {
      if (used.has(i)) continue;
      place([...seats, i], new Set(used).add(i), score + (picked[i].includes(seat) ? worth(i) : 0), empty);
    }
    if (empty > 0) place([...seats, null], used, score, empty - 1);
  };
  place([], new Set(), 0, SEATS.length - five.length);
  return [
    ...best.seats.map((at, i) => ({ position: SEATS[i], player: at == null ? null : five[at] })),
    ...players.slice(SEATS.length).map((player) => ({ position: null, player })),
  ];
}
