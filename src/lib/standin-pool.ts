import type { Match, Prisma, Season, TeamMember } from "@prisma/client";
import { cache } from "react";
import { isPlayoffPhase } from "./league-lifecycle";
import { MATCH_STATUS, REGISTRATION_STATUS } from "./constants";
import { prisma } from "./prisma";
import { loadEliminatedTeamIds } from "./standin-elimination";

type Fixture = Pick<Match, "phase" | "homeTeamId" | "awayTeamId">;
type Seat = Pick<TeamMember, "teamId" | "playoffStandin">;

/** Check the current fixture and bracket in the transaction doing the write. */
export async function eliminatedTeamsForCover(
  db: Pick<Prisma.TransactionClient, "match" | "team">,
  match: Pick<Match, "id" | "seasonId">,
): Promise<Set<string>> {
  const fixture = await db.match.findUnique({
    where: { id: match.id },
    select: {
      phase: true,
      status: true,
      homeTeamId: true,
      awayTeamId: true,
      season: { select: { id: true, isActive: true, status: true } },
    },
  });
  if (
    !fixture ||
    fixture.season.id !== match.seasonId ||
    !isPlayoffPhase(fixture.phase) ||
    fixture.status === MATCH_STATUS.COMPLETED
  )
    return new Set();
  const out = await loadEliminatedTeamIds(db, fixture.season);
  out.delete(fixture.homeTeamId);
  out.delete(fixture.awayTeamId);
  return out;
}

/** An opt-in never puts a player on either side of their own fixture. */
export function canCoverFromRoster(
  seat: Seat,
  eliminated: ReadonlySet<string>,
  match: Fixture,
): boolean {
  return (
    seat.playoffStandin &&
    isPlayoffPhase(match.phase) &&
    seat.teamId !== match.homeTeamId &&
    seat.teamId !== match.awayTeamId &&
    eliminated.has(seat.teamId)
  );
}

/** All three pickers start with active signups, including undrafted players. */
export function standinPoolForMatch<T extends { userId: string }>(
  registrations: readonly T[],
  members: readonly (Seat & { userId: string })[],
  eliminated: ReadonlySet<string>,
  match: Fixture,
): T[] {
  const roster = new Map(members.map((m) => [m.userId, m]));
  return registrations.filter((r) => {
    const seat = roster.get(r.userId);
    return !seat || canCoverFromRoster(seat, eliminated, match);
  });
}

// The captain and admin cards on the same match page share this read. Keep
// rostered players' MMRs for the captain's Covers menu even when ineligible.
export const loadMatchStandinPool = cache(
  async (
    match: Fixture & {
      seasonId: string;
      season: Pick<Season, "status" | "isActive">;
    },
  ) => {
    const { seasonId } = match;
    const [registrations, members, eliminated] = await Promise.all([
      prisma.registration.findMany({
        where: { seasonId, status: REGISTRATION_STATUS.ACTIVE },
        select: {
          userId: true,
          mmr: true,
          roles: true,
          user: { select: { id: true, name: true, discordId: true, discordName: true } },
        },
        orderBy: { mmr: "desc" },
      }),
      prisma.teamMember.findMany({
        where: { seasonId },
        select: { userId: true, teamId: true, playoffStandin: true },
      }),
      loadEliminatedTeamIds(prisma, { ...match.season, id: seasonId }),
    ]);
    return {
      registrations,
      pool: standinPoolForMatch(registrations, members, eliminated, match),
      mmrOf: new Map(registrations.map((r) => [r.userId, r.mmr])),
    };
  },
);
