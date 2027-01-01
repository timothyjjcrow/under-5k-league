// League bans (Tim, 2027-01-01): the writes and reads. The rules and words
// are league-ban.ts.
//
// A ban is one Serializable transaction: the ban itself, their seat
// (releaseSeat, exactly what Release does), the standin bookings and requests
// they hold on unplayed matches, and their signup. The signup goes to
// WITHDRAWN, not REMOVED: the ban is what keeps them out, so once it ends or
// is lifted they can sign up again themselves. saveRegistration and
// reinstateSignup, the only two ways a signup comes back, read the ban inside
// their own Serializable transactions, and this one reads the signup, so a
// signup and a ban that cross can't both stand.

import { Prisma } from "@prisma/client";
import { DRAFT_STATUS, REGISTRATION_STATUS, REGISTRATION_TYPE, SEASON_STATUS } from "./constants";
import { publishDraftRoomChange } from "./draft-room-version";
import {
  leagueBanCovers,
  leagueBanEndsAt,
  type LeagueBanEffects,
  type LeagueBanInput,
} from "./league-ban";
import { prisma } from "./prisma";
import { isSerializationConflict } from "./prisma-errors";
import { raceHook } from "./race-hook";
import { releaseSeat, type ReleasedSeat } from "./roster-release";
import { getActiveSeason, singleActiveSeason } from "./season";
import { retrySerializable } from "./serializable-retry";
import { canStaff } from "./staff-permissions";
import { staffRefusal } from "./staff-scope";
import { pendingCoverWhere } from "./standin";
import { lockedStandinBookings } from "./standin-series";
import {
  cancelPendingStandinRequests,
  StandinRequestsChangedError,
  type CancelledStandinRequest,
} from "./standin-service";
import type { SessionUser } from "./auth";

type Db = Prisma.TransactionClient | typeof prisma;

const banSelect = {
  id: true,
  reason: true,
  createdAt: true,
  endsAt: true,
  seasonId: true,
  liftedAt: true,
} as const;

/** The ban keeping this player out of this season now, or null. */
export async function leagueBanFor(
  db: Db,
  userId: string,
  seasonId: string | null,
  nowMs: number = Date.now(),
) {
  const rows = await db.leagueBan.findMany({
    where: { userId, liftedAt: null },
    orderBy: [{ createdAt: "desc" }, { id: "asc" }],
    select: banSelect,
  });
  return rows.find((ban) => leagueBanCovers(ban, seasonId, nowMs)) ?? null;
}

/** An expected refusal; its message is shown as it is. Thrown, so it is as
 *  safe after the first write as before it. */
class BanRefused extends Error {}

const bookingSelect = {
  id: true,
  matchId: true,
  teamId: true,
  standinUserId: true,
  standin: {
    select: {
      name: true,
      discordId: true,
      steamId: true,
      dotaAccountIdV2: true,
      legacyDotaAccountId: true,
    },
  },
  match: {
    select: {
      id: true,
      seasonId: true,
      week: true,
      phase: true,
      bracketSlot: true,
      homeTeamId: true,
      homeTeam: { select: { name: true, captain: { select: { discordId: true } } } },
      awayTeam: { select: { name: true, captain: { select: { discordId: true } } } },
      games: { select: { players: true } },
    },
  },
} as const;

export type LeagueBanBooking = Prisma.StandinAssignmentGetPayload<{
  select: typeof bookingSelect;
}>;

export type LeagueBanSaved = LeagueBanEffects & {
  ok: true;
  name: string;
  discordId: string | null;
  seasonId: string | null;
  /** The season the ban acted in, for the log. */
  activeSeasonId: string | null;
  endsAt: Date | null;
  released: ReleasedSeat | null;
  cancelledBookings: LeagueBanBooking[];
  cancelledRequests: CancelledStandinRequest[];
};

export async function banLeaguePlayer(
  staff: SessionUser,
  input: LeagueBanInput,
): Promise<LeagueBanSaved | { ok: false; error: string }> {
  if (!canStaff(staff.role, "bans")) return { ok: false, error: "Not authorized" };
  const seats = await prisma.teamMember.findMany({
    where: { userId: input.userId, season: { isActive: true } },
    select: { teamId: true },
  });
  const limit = await staffRefusal(staff, {
    userIds: [input.userId],
    teamIds: seats.map((s) => s.teamId),
  });
  if (limit) return { ok: false, error: limit };

  try {
    const saved = await retrySerializable(() =>
      prisma.$transaction(
        async (tx) => {
          const now = new Date();
          const [user, active] = await Promise.all([
            tx.user.findUnique({
              where: { id: input.userId },
              select: { id: true, name: true, discordId: true },
            }),
            tx.season
              .findMany({ where: { isActive: true }, take: 2, select: { id: true, status: true } })
              .then(singleActiveSeason),
          ]);
          if (!user) throw new BanRefused("That player no longer exists.");
          // A finished season is a record: nothing in it is undone.
          const season = active && active.status !== SEASON_STATUS.COMPLETE ? active : null;
          if (input.length === "season" && !season) {
            throw new BanRefused("No season is running. Choose six months or permanent.");
          }

          let member: Prisma.TeamMemberGetPayload<{ include: { team: true } }> | null = null;
          let bookings: LeagueBanBooking[] = [];
          if (season) {
            const key = { seasonId_userId: { seasonId: season.id, userId: user.id } };
            const [captained, signup, draft, seat, covers] = await Promise.all([
              tx.team.findFirst({
                where: { seasonId: season.id, captainId: user.id },
                select: { name: true },
              }),
              tx.registration.findUnique({ where: key, select: { status: true, type: true } }),
              tx.draft.findUnique({ where: { seasonId: season.id }, select: { status: true } }),
              tx.teamMember.findUnique({ where: key, include: { team: true } }),
              tx.standinAssignment.findMany({
                where: pendingCoverWhere(user.id, season.id),
                select: bookingSelect,
              }),
            ]);
            if (captained) {
              throw new BanRefused(
                `${user.name} captains ${captained.name}. Hand the team to someone else first.`,
              );
            }
            if (
              (draft?.status === DRAFT_STATUS.IN_PROGRESS ||
                draft?.status === DRAFT_STATUS.PAUSED) &&
              (seat ||
                (signup?.status === REGISTRATION_STATUS.ACTIVE &&
                  signup.type === REGISTRATION_TYPE.PLAYER))
            ) {
              throw new BanRefused(`${user.name} is in the draft that's running. Ban them after it.`);
            }
            // A booking whose standin has played is part of the record
            // (removeStandinGuarded); each match judges its own.
            for (const cover of covers) {
              if (lockedStandinBookings(cover.match.games, [cover]).size > 0) {
                throw new BanRefused(
                  `${user.name} is standing in for a series that has started. Ban them once it's finished.`,
                );
              }
            }
            member = seat;
            bookings = covers;
          }
          // Seam: everything judged, nothing written.
          await raceHook("leagueBan.ban.beforeWrite");
          // One running ban per player: this one replaces any other, so
          // changing a length is one step. A season ban from a season that
          // is over has run its course and is left as it was.
          const running = (
            await tx.leagueBan.findMany({
              where: { userId: user.id, liftedAt: null },
              select: banSelect,
            })
          ).filter((ban) => leagueBanCovers(ban, active?.id ?? null, now.getTime()));
          if (running.length > 0) {
            await tx.leagueBan.updateMany({
              where: { id: { in: running.map((ban) => ban.id) } },
              data: { liftedAt: now, liftedByName: staff.name },
            });
          }
          const ban = await tx.leagueBan.create({
            data: {
              userId: user.id,
              reason: input.reason,
              createdAt: now,
              endsAt: leagueBanEndsAt(input.length, now.getTime()),
              seasonId: input.length === "season" ? season!.id : null,
              bannedById: staff.id,
              bannedByName: staff.name,
            },
            select: { endsAt: true, seasonId: true },
          });
          if (!season) {
            return {
              ...ban,
              name: user.name,
              discordId: user.discordId,
              activeSeasonId: null,
              teamName: null,
              signupRemoved: false,
              bookings: 0,
              released: null,
              cancelledBookings: [],
              cancelledRequests: [],
            };
          }
          const released = member ? await releaseSeat(tx, member, season.id, staff.id) : null;
          if (bookings.length > 0) {
            const gone = await tx.standinAssignment.deleteMany({
              where: { id: { in: bookings.map((b) => b.id) } },
            });
            if (gone.count !== bookings.length) throw new BanRefused(CHANGED);
          }
          await tx.standinOffer.deleteMany({
            where: { userId: user.id, match: { seasonId: season.id } },
          });
          const cancelledRequests = await cancelPendingStandinRequests(
            tx,
            pendingCoverWhere(user.id, season.id),
            staff.id,
          );
          const signup = await tx.registration.updateMany({
            where: {
              seasonId: season.id,
              userId: user.id,
              status: REGISTRATION_STATUS.ACTIVE,
            },
            data: {
              status: REGISTRATION_STATUS.WITHDRAWN,
              draftConfirmedRevision: null,
              draftConfirmedAt: null,
              draftConfirmedFor: null,
            },
          });
          return {
            ...ban,
            name: user.name,
            discordId: user.discordId,
            activeSeasonId: season.id,
            teamName: released?.teamName ?? null,
            signupRemoved: signup.count > 0,
            bookings: bookings.length,
            released,
            cancelledBookings: bookings,
            cancelledRequests,
          };
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      ),
    );
    // Rule P (draft-room-version.ts): the draft room's pool drops them.
    await publishDraftRoomChange();
    return { ok: true, ...saved };
  } catch (error) {
    if (error instanceof BanRefused) return { ok: false, error: error.message };
    if (
      error instanceof StandinRequestsChangedError ||
      isSerializationConflict(error) ||
      (error instanceof Error &&
        (error.message === "CAPTAINCY_CHANGED" || error.message === "ALREADY_RELEASED"))
    ) {
      return { ok: false, error: CHANGED };
    }
    throw error;
  }
}

const CHANGED = "Their team or signup changed while you were banning them. Reload and try again.";

/** Lift a running ban. They can sign up again; no seat comes back. */
export async function liftLeagueBan(
  staff: SessionUser,
  banId: string,
): Promise<{ ok: true; name: string } | { ok: false; error: string }> {
  if (!canStaff(staff.role, "bans")) return { ok: false, error: "Not authorized" };
  const ban = await prisma.leagueBan.findUnique({
    where: { id: banId },
    select: { userId: true, user: { select: { name: true } } },
  });
  if (!ban) return { ok: false, error: "That ban no longer exists." };
  const limit = await staffRefusal(staff, { notSelfIds: [ban.userId] });
  if (limit) return { ok: false, error: limit };
  const lifted = await prisma.leagueBan.updateMany({
    where: { id: banId, liftedAt: null },
    data: { liftedAt: new Date(), liftedByName: staff.name },
  });
  return lifted.count === 1
    ? { ok: true, name: ban.user.name }
    : { ok: false, error: "That ban was already lifted." };
}

/** Every ban, newest first, each with whether it is running now. */
export async function loadLeagueBanRows(nowMs: number = Date.now()) {
  const [active, rows] = await Promise.all([
    getActiveSeason(),
    prisma.leagueBan.findMany({
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      take: 100,
      select: {
        ...banSelect,
        userId: true,
        bannedByName: true,
        liftedByName: true,
        user: { select: { name: true, avatar: true } },
        season: { select: { name: true } },
      },
    }),
  ]);
  return rows.map((row) => ({
    ...row,
    active: leagueBanCovers(row, active?.id ?? null, nowMs),
  }));
}

export type LeagueBanRow = Awaited<ReturnType<typeof loadLeagueBanRows>>[number];
