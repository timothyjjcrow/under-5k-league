import { Prisma } from "@prisma/client";
import { MATCH_STATUS, REGISTRATION_STATUS, SEASON_STATUS } from "./constants";
import { prisma } from "./prisma";
import { isRecordNotFound, isSerializationConflict } from "./prisma-errors";
import { singleActiveSeason } from "./season";
import {
  cancelPendingStandinRequests,
  StandinRequestsChangedError,
  type CancelledStandinRequest,
} from "./standin-service";
import { pendingCoverWhere } from "./standin";
import { loadEliminatedTeamIds } from "./standin-elimination";

/** Consent belongs to the signed-in player's current seat, never the entire team. */
export async function setPlayoffStandin(
  userId: string,
  memberId: string,
  join: boolean,
): Promise<{ error: string } | { message: string; cancelled: CancelledStandinRequest[] }> {
  const changed = "Your roster or the playoff bracket changed. Reload and try again.";
  try {
    return await prisma.$transaction(
      async (tx) => {
        const season = singleActiveSeason(
          await tx.season.findMany({
            where: { isActive: true },
            select: { id: true, isActive: true, status: true },
            take: 2,
          }),
        );
        if (season?.status !== SEASON_STATUS.PLAYOFFS) return { error: changed };
        const where = { seasonId_userId: { seasonId: season.id, userId } };
        const [member, signup] = await Promise.all([
          tx.teamMember.findUnique({ where, select: { id: true, teamId: true } }),
          tx.registration.findUnique({ where, select: { status: true } }),
        ]);
        if (!member || member.id !== memberId || signup?.status !== REGISTRATION_STATUS.ACTIVE)
          return { error: changed };
        if (join && !(await loadEliminatedTeamIds(tx, season)).has(member.teamId))
          return {
            error: "Only players whose teams are out of the playoffs can join the standin pool.",
          };

        await tx.teamMember.update({
          where: { id: member.id },
          data: { playoffStandin: join },
        });
        let cancelled: CancelledStandinRequest[] = [];
        if (!join) {
          await tx.standinOffer.deleteMany({
            where: {
              userId,
              match: { seasonId: season.id, status: { not: MATCH_STATUS.COMPLETED } },
            },
          });
          // Unapproved requests hold a seat. Release it when consent is withdrawn.
          // Confirmed assignments are commitments and keep their check-in rights.
          cancelled = await cancelPendingStandinRequests(
            tx, pendingCoverWhere(userId, season.id), userId,
          );
        }
        return {
          cancelled,
          message: join
            ? "You joined the playoff standin pool."
            : "You left the playoff standin pool. Confirmed bookings still stand.",
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  } catch (error) {
    if (error instanceof StandinRequestsChangedError) return { error: error.message };
    if (isSerializationConflict(error) || isRecordNotFound(error)) return { error: changed };
    throw error;
  }
}
