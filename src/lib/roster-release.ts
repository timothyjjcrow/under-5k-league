// Taking a player off their team, inside the caller's Serializable
// transaction: the seat, the refund, the cover booked for them and the
// requests to cover them. releasePlayer and a league ban both do exactly
// this, so neither can leave half of it behind.

import type { Prisma } from "@prisma/client";
import { MATCH_STATUS } from "./constants";
import { closeRosterTenure } from "./roster-history";
import { cancelPendingStandinRequests } from "./standin-service";

export type ReleasedSeat = Awaited<ReturnType<typeof releaseSeat>>;

/** Throws CAPTAINCY_CHANGED or ALREADY_RELEASED when the seat isn't there to take. */
export async function releaseSeat(
  tx: Prisma.TransactionClient,
  member: Prisma.TeamMemberGetPayload<{ include: { team: true } }>,
  seasonId: string,
  actorId: string,
) {
  // THE claim, and the FIRST write — a deleteMany re-asserting the row still
  // exists, never a raw delete: two releases racing (second tab, second
  // admin) made the loser die on an unhandled P2025 (the undoLastSale
  // lesson), and a `return` here after later writes would COMMIT them, so
  // the zero-count case THROWS and rolls the transaction back whole.
  const gone = await tx.teamMember.deleteMany({
    where: {
      id: member.id,
      seasonId: seasonId,
      isCaptain: false,
      // Team.captainId is authoritative. A transfer that promoted this row
      // after the page rendered must beat the stale Release instead of being
      // left pointing at a roster seat this transaction deleted.
      team: { captainId: { not: member.userId } },
    },
  });
  if (gone.count === 0) {
    const current = await tx.teamMember.findUnique({
      where: { id: member.id },
      select: { isCaptain: true, team: { select: { captainId: true } } },
    });
    if (current?.isCaptain || current?.team.captainId === member.userId) {
      throw new Error("CAPTAINCY_CHANGED");
    }
    throw new Error("ALREADY_RELEASED");
  }
  await closeRosterTenure(tx, member, "RELEASE", actorId);
  // Only cover on a series that hasn't started. Once a game is imported the
  // assignment is load-bearing for the REST of that series: gatherTeamAccounts
  // re-reads StandinAssignment on every import, so deleting it mid-Bo3 drops
  // the standin from the team's account set for games 2 and 3 — their lines get
  // stored with a null teamId, and if the side falls under classifyGame's
  // recognizable-account floor the later games stop importing altogether. This
  // is exactly the deletion removeStandinGuarded refuses ("would strip them
  // from the rest of the series"); do not let release do it by the back door.
  const covering = await tx.standinAssignment.findMany({
    where: {
      replacingUserId: member.userId,
      match: {
        seasonId: seasonId,
        status: { not: MATCH_STATUS.COMPLETED },
      },
    },
    // The standin + fixture fields are carried so the STAND-DOWN can be
    // announced below. Being told to turn up for a game is the most
    // action-demanding message this league sends, and release was the one
    // path that cancelled such a booking in silence — the standin kept a
    // live Discord instruction (with an @mention) for a match they had been
    // removed from, and nothing ever corrected it. Both removeStandin and
    // captainRemoveStandin have always sent this.
    select: {
      id: true,
      standinUserId: true,
      standin: { select: { name: true, discordId: true } },
      match: {
        select: {
          games: { select: { id: true }, take: 1 },
          week: true,
          phase: true,
          homeTeam: { select: { name: true } },
          awayTeam: { select: { name: true } },
        },
      },
    },
  });
  const removable = covering.filter((a) => a.match.games.length === 0);
  let cancelled = 0;
  if (removable.length) {
    // The "no games imported yet" condition rides in the WHERE, not just in
    // the JS filter above: on Postgres READ COMMITTED a series can acquire
    // its first game between the findMany and this delete, and dropping
    // cover mid-series is precisely what removeStandinGuarded refuses.
    // The toast counts what the DELETE actually matched, so it can never
    // claim a cancellation the predicate refused.
    ({ count: cancelled } = await tx.standinAssignment.deleteMany({
      where: {
        id: { in: removable.map((s) => s.id) },
        match: { games: { none: {} } },
      },
    }));
  }
  if (member.price > 0) {
    await tx.team.update({
      where: { id: member.teamId },
      data: { budget: { increment: member.price } },
    });
  }
  // A request is not cover, so a started series loses its request too:
  // only a booking is load-bearing for the games left.
  const closedRequests = await cancelPendingStandinRequests(
    tx,
    {
      replacingUserId: member.userId,
      match: {
        seasonId: seasonId,
        status: { not: MATCH_STATUS.COMPLETED },
      },
    },
    actorId,
  );
  return {
    // What the DELETE actually matched — never what the JS filter hoped.
    cancelled,
    kept: covering.length - cancelled,
    closedRequests,
    // Only announce if the DELETE really took them all; if the predicate
    // refused some row we cannot tell which, and telling a standin to stand
    // down from a game they are still booked for is worse than silence.
    standDowns: cancelled === removable.length ? removable : [],
    teamName: member.team.name,
  };
}
