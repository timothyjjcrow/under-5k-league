import { randomUUID } from "node:crypto";
import { isPlayoffPhase } from "./league-lifecycle";
import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import {
  DEFAULTS,
  DRAFT_STATUS,
  MATCH_PHASE,
  MATCH_STATUS,
  SEASON_STATUS,
  STANDIN_REQUEST_STATUS,
} from "./constants";
import { effectiveDotaAccountId } from "./dota-account";
import {
  bidClockSeconds,
  canBid,
  canNominate,
  draftClocks,
  maxBid,
  nominationDeadline,
  teamNeed,
  nextNominatorIndex,
  type DraftClocks,
  type DraftTeam,
} from "./draft";
import { draftBudgetsForDisplay } from "./draft-budgets";
import { draftSetupOpen } from "./draft-setup";
import { readDraftLine } from "./roll-call-service";
import { undoSaleTarget, type UndoTarget } from "./draft-admin";
import { captainInRoom, draftPresenceTracked } from "./draft-presence";
import { readCaptainLastSeen } from "./draft-presence-service";
import type { SessionUser } from "./auth";
import { raceHook } from "./race-hook";
import { draftRecap } from "./draft-recap";
import type {
  DraftLotExpectation,
  DraftTurnExpectation,
} from "./draft-http";
import { draftClockNoticeKey, draftTeamsPingKey, weekReminderPrefix } from "./settings";
import {
  draftCompleteAnnouncement,
  draftLiveAnnouncementGroup,
  draftRecapMessage,
  sendDiscordMessage,
} from "./discord";
import { expireLeagueAnnouncementGroup } from "./league-announcement-outbox";
import { mentionsOf } from "./discord-mentions";
import { canViewLeagueContact } from "./visibility";
import { captureRosterTenure, closeRosterTenure } from "./roster-history";
import {
  abortDraftHistory, appendAcceptedDraftBid, ensureCurrentDraftLot,
  DraftHistoryRaceError,
  openDraftLot, readDraftSales, setDraftRunStatus, settleDraftLot,
  undoDraftSaleHistory, voidDraftLot,
  readDraftablePool,
} from "./draft-history";
import { isSerializationConflict, isUniqueViolation } from "./prisma-errors";
import { publishDraftRoomChange } from "./draft-room-version";
import { refreshLeagueRoles } from "./discord-league-roles";

export type DraftActionResult = { ok: true } | { ok: false; error: string };

// Every committed transition supersedes the old notice, even a quiet one.
// Serialize on the draft row, not on the order the actions reach Discord.
async function recordClockChange(tx: Prisma.TransactionClient, seasonId: string, value: string) {
  const key = draftClockNoticeKey(seasonId);
  await tx.setting.upsert({ where: { key }, create: { key, value }, update: { value } });
}

/**
 * When the bid clock runs out on a lot about to stand at `price`, held by
 * `highBidderTeamId`: the season's full clock, or its short one when no other
 * team can top that price (bidClockSeconds). Every caller reads this inside
 * its own transaction and writes it in its own guarded claim, and that claim
 * is what keeps the deadline honest:
 *
 * - The price and the high bidder are what the claim itself writes, and the
 *   claim re-asserts the lot/turn it read, so a rival bid or nomination that
 *   landed first makes it match no row — a clock is never committed next to a
 *   price it wasn't computed for.
 * - Team budgets and rosters, the other input, change only when a lot sells
 *   (resolveExpiredNomination clears the lot and moves the turn) or a sale is
 *   undone (undoLastSale repoints the turn and refuses a live lot at its own
 *   write). Both rewrite the Draft row the caller's claim re-asserts. Admin
 *   roster moves (sign, release) are refused until the auction is complete.
 */
async function bidDeadline(
  tx: Prisma.TransactionClient,
  lot: {
    seasonId: string;
    teamSize: number;
    clocks: DraftClocks;
    price: number;
    highBidderTeamId: string | null;
  },
): Promise<Date> {
  const teams = await tx.team.findMany({
    where: { seasonId: lot.seasonId },
    select: { id: true, budget: true, _count: { select: { members: true } } },
  });
  const seconds = bidClockSeconds({
    teams: teams.map((t) => ({
      id: t.id,
      budget: t.budget,
      rosterCount: t._count.members,
    })),
    teamSize: lot.teamSize,
    price: lot.price,
    highBidderTeamId: lot.highBidderTeamId,
    clocks: lot.clocks,
  });
  return new Date(Date.now() + seconds * 1000);
}

/**
 * The active run's frozen pool (readDraftablePool): the only players this
 * auction may sell, when the roll call's draft line decided them at Start,
 * else null and every active full-player signup may be sold. The snapshot
 * never changes during a run, so reading it inside any transaction is enough.
 */
async function draftablePoolOf(
  tx: Prisma.TransactionClient,
  draft: { activeRunId: string | null },
): Promise<Set<string> | null> {
  if (!draft.activeRunId) return null;
  const run = await tx.draftRun.findUnique({
    where: { id: draft.activeRunId },
    select: { poolSnapshot: true },
  });
  return readDraftablePool(run?.poolSnapshot);
}

/** Whether a player may be sold in this run (draftablePoolOf). */
function inDraftablePool(pool: Set<string> | null, userId: string): boolean {
  return !pool || pool.has(userId);
}

/**
 * Finalize a nomination whose clock has expired: the current high bidder wins
 * the player at the current price, budget is deducted, and the nomination
 * advances to the next captain who still needs players. Idempotent and safe
 * under concurrent leased maintenance calls (it no-ops unless a nomination
 * has actually expired).
 */
export async function resolveExpiredNomination(seasonId: string): Promise<boolean> {
  // Set inside the transaction when this call is the one that finishes the
  // draft; the Discord posts go out only after the commit. A single sale posts
  // nothing: the room shows it live, and the teams post at the end tags every
  // drafted player once instead of ~25 one-line posts that tagged nobody.
  let completed: CompletedDraft | null = null;
  const resolved = await prisma.$transaction(async (tx) => {
    const draft = await tx.draft.findUnique({ where: { seasonId } });
    if (
      !draft ||
      draft.status !== DRAFT_STATUS.IN_PROGRESS ||
      !draft.nominatedUserId ||
      !draft.currentBidTeamId ||
      !draft.bidEndsAt
    ) {
      return false;
    }
    if (draft.bidEndsAt.getTime() > Date.now()) return false;

    const season = await tx.season.findUnique({ where: { id: seasonId } });
    // Draft.status is not sufficient on its own: phase is the outer lifecycle
    // gate. If a prior race ever stranded a live Draft outside DRAFT, a random
    // visitor must not auto-sell another player before an admin repairs it.
    if (
      !season?.isActive ||
      season.status !== SEASON_STATUS.DRAFT
    )
      return false;

    // Claim the resolution atomically (the placeBid optimistic-lock pattern):
    // clear the nomination only if the auction is still exactly as read. Two
    // concurrent pollers both reaching here must produce ONE sale — without
    // this, Postgres read-committed lets both award the player (double
    // TeamMember create → P2002 explosion mid-poll, double budget decrement).
    const claim = await tx.draft.updateMany({
      where: {
        seasonId,
        status: DRAFT_STATUS.IN_PROGRESS,
        nominatedUserId: draft.nominatedUserId,
        currentBidTeamId: draft.currentBidTeamId,
        currentBid: draft.currentBid,
        bidEndsAt: draft.bidEndsAt,
        currentLotId: draft.currentLotId,
      },
      data: {
        nominatedUserId: null,
        currentBid: 0,
        currentBidTeamId: null,
        bidEndsAt: null,
      },
    });
    if (claim.count === 0) return false;

    // Void the lot — no charge, no roster add — if the player was withdrawn
    // mid-auction (admin moderation) OR flipped to STANDIN on /me while on
    // the block. The type half matters: saveRegistration now refuses type
    // changes during a live/paused draft, but this is the write-time backstop
    // — a flip that slips through must cost nothing rather than charging the
    // team and minting a rostered STANDIN (the exact both-worlds state the
    // rostered-player check exists to prevent). The claim above already
    // cleared the nomination; the rotation still advances below.
    const nomReg = await tx.registration.findUnique({
      where: { seasonId_userId: { seasonId, userId: draft.nominatedUserId } },
    });
    if (nomReg && nomReg.status === "ACTIVE" && nomReg.type === "PLAYER") {
      // Award the player to the winning team.
      const member = await tx.teamMember.create({
        data: {
          seasonId,
          teamId: draft.currentBidTeamId,
          userId: draft.nominatedUserId,
          price: draft.currentBid,
          isCaptain: false,
        },
      });
      await settleDraftLot(tx, draft, member, nomReg.mmr, nomReg.roles);
      await tx.team.update({
        where: { id: draft.currentBidTeamId },
        data: { budget: { decrement: draft.currentBid } },
      });
    } else {
      await voidDraftLot(tx, draft, "NOMINEE_NO_LONGER_ELIGIBLE", null);
      await tx.bid.deleteMany({ where: { draftId: draft.id, userId: draft.nominatedUserId } });
    }

    // Recompute needs and pick the next nominator.
    const teams = await tx.team.findMany({
      where: { seasonId },
      orderBy: { draftOrder: "asc" },
      include: { _count: { select: { members: true } } },
    });
    const draftTeams: DraftTeam[] = teams.map((t) => ({
      id: t.id,
      budget: t.budget,
      rosterCount: t._count.members,
    }));
    const lastIndex = teams.findIndex((t) => t.id === draft.nominatorTeamId);
    const nextIdx = nextNominatorIndex(
      draftTeams,
      season.teamSize,
      lastIndex < 0 ? 0 : lastIndex,
    );

    // If the signup pool is exhausted, the draft is over even when some teams
    // are short — otherwise it would wait forever on a nomination that can
    // never happen (short teams play with standins).
    const [regs, members, pool] = await Promise.all([
      tx.registration.findMany({
        where: { seasonId, status: "ACTIVE", type: "PLAYER" },
        select: { userId: true },
      }),
      tx.teamMember.findMany({ where: { seasonId }, select: { userId: true } }),
      draftablePoolOf(tx, draft),
    ]);
    const draftedIds = new Set(members.map((m) => m.userId));
    const poolDry = !regs.some(
      (r) => !draftedIds.has(r.userId) && inDraftablePool(pool, r.userId),
    );

    // The nomination fields were already cleared by the claim above; these
    // updates only advance the rotation (or finish the draft).
    if (nextIdx === -1 || poolDry) {
      await tx.draft.update({
        where: { seasonId },
        data: { nominationEndsAt: null, status: DRAFT_STATUS.COMPLETE },
      });
      completed = {
        name: season.name,
        teamSize: season.teamSize,
        runId: await setDraftRunStatus(tx, draft, "COMPLETE"),
      };
    } else {
      await tx.draft.update({
        where: { seasonId },
        data: {
          nominatorTeamId: teams[nextIdx].id,
          nominationIndex: nextIdx,
          nominationEndsAt: nominationDeadline(draftClocks(season), Date.now()),
        },
      });
    }
    return true;
  });
  // Rule P (draft-room-version.ts): announce the commit to the held ticks
  // before the completion posts, which can take seconds.
  if (resolved) await publishDraftRoomChange();
  if (completed) await announceDraftComplete(seasonId, completed);
  return resolved;
}

/** The season a resolver just finished the draft for, and the run it closed. */
type CompletedDraft = { name: string; teamSize: number; runId: string };

/**
 * Claim the run's one mention-bearing teams post. The Setting row is CREATED,
 * so exactly one completion of a run wins it; false means an earlier
 * completion of this run already pinged everyone.
 */
async function claimDraftTeamsPing(key: string): Promise<boolean> {
  try {
    await prisma.setting.create({
      data: { key, value: new Date().toISOString() },
    });
    return true;
  } catch (e) {
    if (isUniqueViolation(e)) return false;
    throw e;
  }
}

/**
 * The draft-complete posts, after the commit: the teams (every drafted player
 * who linked Discord mentioned once), then the draft-night recap. Best-effort
 * like every send: a failed read or send never touches the finished draft.
 *
 * Undo can reopen a finished auction, and the run then completes a second
 * time. Only its first completion pings: the repeat posts the updated teams
 * with every name in plain text and skips the recap, instead of buzzing the
 * phones of ~30 players for a roster that changed by one. The marker is
 * released when nothing was queued (no webhook, a failed read), because then
 * nobody was pinged.
 *
 * This runs on the live draft's hot path (the tick, bid and nominate routes
 * resolve expired clocks), so both posts are queued now and delivered after
 * the response: the captain whose request closed the last lot never waits on
 * Discord. The queue keeps them in order, and the minute worker delivers them
 * if the after-response attempt is lost.
 */
async function announceDraftComplete(
  seasonId: string,
  season: CompletedDraft,
): Promise<void> {
  const pingKey = draftTeamsPingKey(seasonId, season.runId);
  let unqueuedClaim = false;
  // The auction is done: unsold players are free agents now, who hold the
  // Discord Standin role (standin-role.ts). After the response; never throws.
  void refreshLeagueRoles();
  // The draft is over: live-draft posts still waiting (a webhook outage) are
  // stale, and must not land after the teams post as if the auction were on.
  await expireLeagueAnnouncementGroup(
    draftLiveAnnouncementGroup(seasonId),
  ).catch(() => 0);
  try {
    const first = await claimDraftTeamsPing(pingKey);
    unqueuedClaim = first;
    const teams = await prisma.team.findMany({
      where: { seasonId },
      orderBy: [{ draftOrder: "asc" }, { createdAt: "asc" }, { id: "asc" }],
      select: {
        name: true,
        captain: { select: { name: true } },
        _count: { select: { members: true } },
        members: {
          where: { isCaptain: false },
          orderBy: [{ price: "desc" }, { createdAt: "asc" }, { id: "asc" }],
          select: {
            price: true,
            user: { select: { name: true, discordId: true } },
          },
        },
      },
    });
    const announcement = draftCompleteAnnouncement({
      seasonName: season.name,
      teams: teams.map((team) => ({
        name: team.name,
        captainName: team.captain.name,
        players: team.members.map((member) => ({
          name: member.user.name,
          discordId: member.user.discordId,
          price: member.price,
        })),
        openSeats: Math.max(0, season.teamSize - team._count.members),
      })),
      again: !first,
    });
    const queued = await sendDiscordMessage(
      announcement.content,
      mentionsOf(announcement.mentionUserIds),
      { afterResponse: true },
    );
    if (queued) unqueuedClaim = false;
    if (first) await sendDraftRecap(seasonId);
  } catch {
    // The draft is already committed; a lost post is the only cost.
  } finally {
    if (unqueuedClaim) {
      await prisma.setting
        .deleteMany({ where: { key: pingKey } })
        .catch(() => undefined);
    }
  }
}

/**
 * Post-completion Discord recap (best-effort, like every send): the auction's
 * superlatives via the same tested draftRecap math the /teams card uses.
 */
async function sendDraftRecap(seasonId: string): Promise<void> {
  const draft = await prisma.draft.findUnique({ where: { seasonId }, include: { activeRun: true } });
  const players = draft?.activeRun?.provenance === "COMMAND"
    ? await readDraftSales(prisma, draft.activeRun.id)
    : (await prisma.team.findMany({
        where: { seasonId },
        include: { members: { include: { user: { select: { name: true } } } } },
      })).flatMap((team) => team.members.map((member) => ({
        name: member.user.name, teamName: team.name, teamId: team.id, price: member.price,
        isCaptain: member.isCaptain,
        // Existing rosters prove their observed price, not acquisition MMR.
        mmr: null,
      })));
  const recap = draftRecap(players);
  if (recap.totalSpent > 0) {
    await sendDiscordMessage(draftRecapMessage(recap), undefined, {
      afterResponse: true,
    });
  }
}

/**
 * If the team on the clock lets their nomination timer run out, auto-nominate
 * the top available player for them at the minimum bid — so a live draft never
 * stalls on an absent captain. Idempotent; safe to call on every poll.
 */
export async function resolveStalledNomination(
  seasonId: string,
): Promise<boolean> {
  let completed: CompletedDraft | null = null;
  const resolved = await prisma.$transaction(async (tx) => {
    const draft = await tx.draft.findUnique({ where: { seasonId } });
    if (
      !draft ||
      draft.status !== DRAFT_STATUS.IN_PROGRESS ||
      draft.nominatedUserId ||
      !draft.nominatorTeamId ||
      !draft.nominationEndsAt ||
      draft.nominationEndsAt.getTime() > Date.now()
    ) {
      return false;
    }

    const [season, nominator] = await Promise.all([
      tx.season.findUnique({ where: { id: seasonId } }),
      tx.team.findFirst({
        where: { id: draft.nominatorTeamId },
        include: { _count: { select: { members: true } } },
      }),
    ]);
    if (
      !season?.isActive ||
      season.status !== SEASON_STATUS.DRAFT ||
      !nominator
    )
      return false;
    // Full roster OR no money for even the minimum bid — both mean this team
    // cannot legally take the clock, so ADVANCE instead of no-opping forever (an
    // expired clock plus an ineligible nominator would otherwise freeze the
    // draft). The affordability half matters because this is the ONE nomination
    // path with no maxBid check: nominatePlayer and placeBid both refuse an
    // unaffordable amount, but this resolver used to open a lot at MIN_BID on the
    // team's behalf regardless, and resolveExpiredNomination then decremented the
    // budget unguarded — leaving it negative. nextNominatorIndex now skips broke
    // teams too, so advancing here cannot cycle.
    if (
      !canNominate(
        {
          id: nominator.id,
          budget: nominator.budget,
          rosterCount: nominator._count.members,
        },
        season.teamSize,
      )
    ) {
      const teams = await tx.team.findMany({
        where: { seasonId },
        orderBy: { draftOrder: "asc" },
        include: { _count: { select: { members: true } } },
      });
      const idx = teams.findIndex((t) => t.id === nominator.id);
      const nextIdx = nextNominatorIndex(
        teams.map((t) => ({
          id: t.id,
          budget: t.budget,
          rosterCount: t._count.members,
        })),
        season.teamSize,
        idx < 0 ? 0 : idx,
      );
      if (nextIdx === -1) {
        const done = await tx.draft.updateMany({
          where: {
            seasonId,
            status: DRAFT_STATUS.IN_PROGRESS,
            nominationEndsAt: draft.nominationEndsAt,
          },
          data: { nominationEndsAt: null, status: DRAFT_STATUS.COMPLETE },
        });
        if (done.count === 0) return false;
        completed = {
          name: season.name,
          teamSize: season.teamSize,
          runId: await setDraftRunStatus(tx, draft, "COMPLETE"),
        };
      } else {
        const adv = await tx.draft.updateMany({
          where: {
            seasonId,
            status: DRAFT_STATUS.IN_PROGRESS,
            nominationEndsAt: draft.nominationEndsAt,
          },
          data: {
            nominatorTeamId: teams[nextIdx].id,
            nominationIndex: nextIdx,
            nominationEndsAt: nominationDeadline(draftClocks(season), Date.now()),
          },
        });
        if (adv.count === 0) return false;
      }
      return true;
    }

    const [regs, members, pool] = await Promise.all([
      tx.registration.findMany({
        where: { seasonId, status: "ACTIVE", type: "PLAYER" },
        // The user id breaks MMR ties, so two pollers pick the same player.
        orderBy: [{ mmr: "desc" }, { userId: "asc" }],
      }),
      tx.teamMember.findMany({ where: { seasonId }, select: { userId: true } }),
      draftablePoolOf(tx, draft),
    ]);
    const drafted = new Set(members.map((m) => m.userId));
    const pick = regs.find(
      (r) => !drafted.has(r.userId) && inDraftablePool(pool, r.userId),
    );
    if (!pick) {
      // Pool is dry — nothing left to nominate, so the draft is over even
      // though this team is short (they'll play with standins). Claimed, so
      // two concurrent pollers can't both COMPLETE and double-announce.
      const done = await tx.draft.updateMany({
        where: {
          seasonId,
          status: DRAFT_STATUS.IN_PROGRESS,
          nominationEndsAt: draft.nominationEndsAt,
        },
        data: {
          nominatedUserId: null,
          currentBid: 0,
          currentBidTeamId: null,
          bidEndsAt: null,
          nominationEndsAt: null,
          status: DRAFT_STATUS.COMPLETE,
        },
      });
      if (done.count === 0) return false;
      completed = {
        name: season.name,
        teamSize: season.teamSize,
        runId: await setDraftRunStatus(tx, draft, "COMPLETE"),
      };
      return true;
    }

    const amount = DEFAULTS.MIN_BID;
    const bidEndsAt = await bidDeadline(tx, {
      seasonId,
      teamSize: season.teamSize,
      clocks: draftClocks(season),
      price: amount,
      highBidderTeamId: nominator.id,
    });
    // Claim the auto-nomination: only fire if nothing else nominated (or a
    // rival resolver already fired) since our read — two concurrent pollers
    // must open ONE auction with ONE opening Bid row. The turn's clock in the
    // WHERE is also what vouches for bidEndsAt: a sale or an undo, the only
    // writes that move a team's budget or roster, each move this clock too.
    const claim = await tx.draft.updateMany({
      where: {
        seasonId,
        status: DRAFT_STATUS.IN_PROGRESS,
        nominatedUserId: null,
        nominationEndsAt: draft.nominationEndsAt,
      },
      data: {
        nominatedUserId: pick.userId,
        currentBid: amount,
        currentBidTeamId: nominator.id,
        bidEndsAt,
        nominationEndsAt: null,
      },
    });
    if (claim.count === 0) return false;
    const lot = await openDraftLot(tx, draft, { userId: pick.userId, teamId: nominator.id, kind: "AUTOMATIC" });
    const bid = await tx.bid.create({
      data: {
        draftId: draft.id,
        seasonId,
        teamId: nominator.id,
        userId: pick.userId,
        amount,
      },
    });
    await appendAcceptedDraftBid(tx, lot, bid, nominator.name);
    return true;
  });
  // Rule P (draft-room-version.ts): announce the commit to the held ticks
  // before the completion posts, which can take seconds.
  if (resolved) await publishDraftRoomChange();
  if (completed) await announceDraftComplete(seasonId, completed);
  return resolved;
}

/**
 * Admin: pause the live auction (disputes, bio breaks). Clocks are parked —
 * the lazy resolvers only fire on IN_PROGRESS, so nothing can expire or sell
 * while paused. Resume restarts whichever clock was running, at full length.
 */
export async function pauseDraft(
  seasonId: string,
  viewer: SessionUser,
  noticeId: string = randomUUID(),
): Promise<DraftActionResult> {
  if (viewer.role !== "ADMIN") return { ok: false, error: "Admins only" };
  // A pause arriving just after zero must settle the expired clock, not grant
  // a fresh full clock on Resume. Both resolvers are idempotent and phase-
  // gated; after they run, the claim parks whichever clock is now current.
  await resolveExpiredNomination(seasonId);
  await resolveStalledNomination(seasonId);
  const result = await prisma.$transaction(async (tx) => {
    const season = await tx.season.findUnique({ where: { id: seasonId } });
    if (!season?.isActive || season.status !== SEASON_STATUS.DRAFT) {
      return { ok: false as const, error: "The auction is not in the Draft phase" };
    }
    const claim = await tx.draft.updateMany({
      where: { seasonId, status: DRAFT_STATUS.IN_PROGRESS },
      data: {
        status: DRAFT_STATUS.PAUSED,
        bidEndsAt: null,
        nominationEndsAt: null,
      },
    });
    if (claim.count === 0)
      return { ok: false as const, error: "The draft isn't live" };
    await recordClockChange(tx, seasonId, noticeId);
    return { ok: true as const };
  });
  if (result.ok) await publishDraftRoomChange();
  return result;
}

/**
 * Admin: resume a paused auction with a fresh clock for the live lot (the
 * short one when no other team can top its price, as when a lot opens).
 */
export async function resumeDraft(
  seasonId: string,
  viewer: SessionUser,
  noticeId: string = randomUUID(),
): Promise<DraftActionResult> {
  if (viewer.role !== "ADMIN") return { ok: false, error: "Admins only" };
  const result = await prisma.$transaction(async (tx) => {
    const [season, draft] = await Promise.all([
      tx.season.findUnique({ where: { id: seasonId } }),
      tx.draft.findUnique({ where: { seasonId } }),
    ]);
    if (!season?.isActive || season.status !== SEASON_STATUS.DRAFT) {
      return { ok: false as const, error: "The auction is not in the Draft phase" };
    }
    if (!draft || draft.status !== DRAFT_STATUS.PAUSED) {
      return { ok: false as const, error: "The draft isn't paused" };
    }
    const clock = draft.nominatedUserId
      ? {
          bidEndsAt: await bidDeadline(tx, {
            seasonId,
            teamSize: season.teamSize,
            clocks: draftClocks(season),
            price: draft.currentBid,
            highBidderTeamId: draft.currentBidTeamId,
          }),
        }
      : {
          nominationEndsAt: nominationDeadline(draftClocks(season), Date.now()),
        };
    // Cancellation deliberately touches even an already-PAUSED draft. A
    // Resume that authorized itself just before that lifecycle write must lose
    // this updatedAt claim instead of rearming clocks on an archived season.
    // The same updatedAt vouches for the lot's price and high bidder behind
    // the bid clock above; a paused lot's teams cannot change (Undo refuses
    // while a lot is on the block, and Void clears the lot, moving updatedAt).
    await raceHook("draft.resume.beforeClaim");
    const claim = await tx.draft.updateMany({
      where: {
        seasonId,
        status: DRAFT_STATUS.PAUSED,
        updatedAt: draft.updatedAt,
      },
      data: { status: DRAFT_STATUS.IN_PROGRESS, ...clock },
    });
    if (claim.count === 0)
      return { ok: false as const, error: "The draft just changed — reload" };
    await recordClockChange(tx, seasonId, noticeId);
    return { ok: true as const };
  });
  if (result.ok) await publishDraftRoomChange();
  return result;
}

export type VoidLotSummary = {
  ok: true;
  player: string;
  nominator: string;
};

/**
 * Cancel a mistaken/disputed live lot while the auction is paused.
 *
 * Undo repairs a completed sale; it deliberately cannot touch a live lot.
 * Without this companion operation, pausing a wrong nomination created a
 * dead end: the lot could neither settle while paused nor be corrected. The
 * same nominator keeps the turn and Resume gives them a fresh nomination
 * clock. All bids for the void lot are removed from the visible audit trail.
 */
export async function voidCurrentLot(
  seasonId: string,
  viewer: SessionUser,
  expected?: { version: string; lotId: string; playerId: string },
): Promise<VoidLotSummary | { ok: false; error: string }> {
  if (viewer.role !== "ADMIN") return { ok: false, error: "Admins only" };
  const result = await prisma.$transaction(
    async (tx) => {
      const [season, draft] = await Promise.all([
        tx.season.findUnique({ where: { id: seasonId } }),
        tx.draft.findUnique({ where: { seasonId } }),
      ]);
      if (!season?.isActive || season.status !== SEASON_STATUS.DRAFT) {
        return { ok: false as const, error: "The auction is not in the Draft phase" };
      }
      if (!draft || draft.status !== DRAFT_STATUS.PAUSED) {
        return {
          ok: false as const,
          error: "Pause the auction before voiding a live lot",
        };
      }
      if (!draft.nominatedUserId) {
        return { ok: false as const, error: "There is no live lot to void" };
      }
      if (
        expected &&
        (expected.version !== String(draft.updatedAt.getTime()) ||
          expected.lotId !== (draft.currentLotId ?? "") ||
          expected.playerId !== draft.nominatedUserId)
      ) {
        return {
          ok: false as const,
          error: "The paused lot changed. Reload and review the current player before voiding.",
        };
      }
      const [player, nominator] = await Promise.all([
        tx.user.findUnique({
          where: { id: draft.nominatedUserId },
          select: { name: true },
        }),
        tx.team.findUnique({
          where: { id: draft.nominatorTeamId ?? "" },
          select: { name: true },
        }),
      ]);
      const claim = await tx.draft.updateMany({
        where: {
          seasonId,
          status: DRAFT_STATUS.PAUSED,
          nominatedUserId: draft.nominatedUserId,
          currentBid: draft.currentBid,
          currentBidTeamId: draft.currentBidTeamId,
          updatedAt: draft.updatedAt,
          currentLotId: draft.currentLotId,
        },
        data: {
          nominatedUserId: null,
          currentBid: 0,
          currentBidTeamId: null,
          bidEndsAt: null,
          nominationEndsAt: null,
        },
      });
      if (claim.count === 0) {
        return { ok: false as const, error: "The lot just changed — reload" };
      }
      await voidDraftLot(tx, draft, "ADMIN_VOID", viewer.id);
      await tx.bid.deleteMany({
        where: { draftId: draft.id, userId: draft.nominatedUserId },
      });
      return {
        ok: true as const,
        player: player?.name ?? "The nominated player",
        nominator: nominator?.name ?? "The team on the clock",
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
  );
  if (result.ok) await publishDraftRoomChange();
  return result;
}

/** Which purchase an undo actually reverted, so the toast can name it. */
export type UndoSaleSummary = {
  ok: true;
  player: string;
  team: string;
  price: number;
  /** The auction was PAUSED and has been left that way — say so in the toast. */
  paused: boolean;
};

/**
 * Admin: revert the most recent sale — the recovery path for a mis-click or a
 * disputed lot (previously nothing short of SQL could fix one) — and only
 * when it is the sale the admin's confirm named (`expectedMembershipId`). The player
 * returns to the pool, the buyer gets their money back and the next
 * nomination (they have the open seat); works from COMPLETE too, re-opening
 * the draft. Refused while a lot is live — undoing under an active clock
 * would shift budgets mid-auction.
 */
/**
 * Thrown once undoLastSale has already deleted the roster row and credited the
 * budget but can no longer safely re-open the auction. It must be a throw: a
 * `return` resolves the Prisma interactive transaction, which COMMITS it, so
 * the refund would stand with the sale never actually undone.
 */
class UndoRaceError extends Error {}

export async function undoLastSale(
  seasonId: string,
  viewer: SessionUser,
  /**
   * The roster row of the sale the admin's confirm named (`UndoTarget`,
   * draft-admin.ts). Undo reverts only that sale, and only while it is still
   * the newest auction purchase: a newer sale, or one this page never saw,
   * is refused, never reverted in its place. Empty refuses too (a form
   * rendered before this field existed).
   */
  expectedMembershipId: string,
): Promise<UndoSaleSummary | { ok: false; error: string }> {
  if (viewer.role !== "ADMIN") return { ok: false, error: "Admins only" };
  try {
    const result = await prisma.$transaction(async (tx) => {
    const [season, draft] = await Promise.all([
      tx.season.findUnique({ where: { id: seasonId } }),
      tx.draft.findUnique({ where: { seasonId } }),
    ]);
    // Action-level phase checks are useful copy, but the service owns the
    // invariant. Reading Season in this SERIALIZABLE transaction pairs with
    // setSeasonPhase's Draft read, so phase-advance-vs-Undo cannot commit a
    // REGULAR_SEASON with an IN_PROGRESS auction.
    if (!season?.isActive || season.status !== SEASON_STATUS.DRAFT) {
      return {
        ok: false as const,
        error:
          "The season has moved on — use Release / Sign free agent for roster corrections.",
      };
    }
    if (!draft) return { ok: false as const, error: "No draft" };
    if (
      draft.status !== DRAFT_STATUS.IN_PROGRESS &&
      draft.status !== DRAFT_STATUS.PAUSED &&
      draft.status !== DRAFT_STATUS.COMPLETE
    ) {
      return { ok: false as const, error: "The draft hasn't started" };
    }
    if (draft.nominatedUserId) {
      return {
        ok: false as const,
        error: "A lot is live — wait for it to settle before undoing.",
      };
    }
    // PROVENANCE: only ever target an actual auction purchase. `price > 0` is an
    // exact discriminator, not a heuristic — non-captain roster rows are created
    // in exactly two places: resolveExpiredNomination at `draft.currentBid`
    // (which nominatePlayer floors at DEFAULTS.MIN_BID = 1) and signFreeAgent at
    // a hard-coded 0. Without this filter "the newest non-captain row" was
    // whatever happened last: a pool-dry draft leaves the season in DRAFT, where
    // Sign free agent is legal, so undoing a disputed lot silently deleted the
    // $0 free-agent signing instead — refunding nothing, leaving the disputed
    // sale in place, and still re-opening the auction.
    const last = await tx.teamMember.findFirst({
      where: { seasonId, isCaptain: false, price: { gt: 0 } },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      include: { user: { select: { name: true } }, team: { select: { name: true } } },
    });
    if (!last) {
      // Say WHICH nothing: "no sales at all" and "only signings" need different
      // actions from the admin.
      const signings = await tx.teamMember.count({
        where: { seasonId, isCaptain: false },
      });
      return {
        ok: false as const,
        error: signings
          ? "No auction sale to undo — the players on these rosters were free-agent signings. Use Release to remove one."
          : "No sale to undo",
      };
    }
    // The sale the confirm NAMED, not whatever is newest at click time. /admin
    // doesn't poll during the auction and the room's confirm is a poll old, so
    // "Undo the most recent sale (A → Team 1, $5)" used to revert a sale the
    // admin never saw. Compared here, inside the Serializable transaction and
    // before the first write, so a refusal writes nothing. A sale needs a live
    // lot, which the check above refused, and any sale that commits after this
    // snapshot also rewrites the Draft row the claim below updates, so Postgres
    // aborts this transaction (P2034) instead of reverting the older sale.
    if (last.id !== expectedMembershipId) {
      const named = expectedMembershipId
        ? await tx.teamMember.findUnique({
            where: { id: expectedMembershipId },
            select: { seasonId: true, isCaptain: true, price: true },
          })
        : null;
      const newest = `${last.user.name} to ${last.team.name} ($${last.price})`;
      return {
        ok: false as const,
        error: !expectedMembershipId
          ? "This Undo last sale button is from an older page — reload, then undo again."
          : named &&
              named.seasonId === seasonId &&
              !named.isCaptain &&
              named.price > 0
            ? `A newer sale landed since this page loaded: ${newest}. Reload, then undo again if that's the one.`
            : `The sale this page named can no longer be undone (it was undone or released, or its player is now a captain). The last sale is now ${newest}. Reload, then undo again if that's the one.`,
      };
    }

    // deleteMany, not delete: two Undo clicks racing (or Undo racing an
    // abort's teardown) leave the loser deleting a row the winner already
    // removed — delete-by-unique raises P2025 there, which blew the losing
    // admin's panel to the error page mid-dispute. This is the FIRST write in
    // the transaction, so a zero count can safely return a typed refusal:
    // nothing has been written yet.
    const gone = await tx.teamMember.deleteMany({ where: { id: last.id } });
    if (gone.count === 0) {
      return {
        ok: false as const,
        error: "That sale was already undone — nothing changed.",
      };
    }
    await undoDraftSaleHistory(tx, draft, last, viewer);
    await closeRosterTenure(tx, last, "DRAFT_UNDO", viewer.id);
    // Clear only the operational trail; immutable lot receipts survive. The Bid rows are keyed by
    // (draftId, userId) with no per-nomination id, so leaving them meant the
    // re-run auction's "Bid trail" replayed the VOIDED sale's prices — every
    // captain saw the price apparently falling from $57 to $1.
    await tx.bid.deleteMany({
      where: { draftId: draft.id, userId: last.userId },
    });
    await tx.team.update({
      where: { id: last.teamId },
      data: { budget: { increment: last.price } },
    });
    const order = await tx.team.findMany({
      where: { seasonId },
      orderBy: { draftOrder: "asc" },
      select: { id: true },
    });
    const nomIdx = order.findIndex((t) => t.id === last.teamId);
    // Re-assert the no-live-lot precondition AT THE WRITE, not just at the read
    // above. This was a blind update-by-seasonId, and the gap between the two is
    // wide (a roster delete, a Bid sweep, a budget credit and a team scan). The
    // realistic sequence: a disputed sale, a minute of captains arguing, the
    // nomination clock expires, a poller's resolveStalledNomination opens a
    // fresh lot — and then Undo lands, writing status + nominatorTeamId +
    // nominationEndsAt over the top while leaving nominatedUserId / currentBid /
    // bidEndsAt from that lot intact. The draft then held a LIVE AUCTION and a
    // running NOMINATION CLOCK simultaneously, which the state machine treats as
    // mutually exclusive: resolveExpiredNomination would go on to sell that
    // player to a team that never nominated them, and advance the rotation from
    // the nominator Undo had just repointed. Reproduced 11 times in 12 on
    // Postgres before this claim.
    //
    // A PAUSED draft stays PAUSED. Pause → Undo is the single most likely
    // draft-night sequence there is (a lot sells, the captains dispute it, the
    // admin parks the clocks to settle it), and flattening the status to
    // IN_PROGRESS here silently resumed the auction with a fresh 90-second
    // nomination clock running — while the room still showed nothing but the
    // Pause button having swapped to Resume, and the toast said only that the
    // sale was reverted. The admin's own "Resume auction" already grants a full
    // clock to whatever `nominatorTeamId` holds (resumeDraft's no-lot branch),
    // so parking it here costs nothing and keeps the pause meaning what it says.
    const wasPaused = draft.status === DRAFT_STATUS.PAUSED;
    const reopened = await tx.draft.updateMany({
      where: { seasonId, status: draft.status, nominatedUserId: null },
      data: {
        status: wasPaused ? DRAFT_STATUS.PAUSED : DRAFT_STATUS.IN_PROGRESS,
        nominatorTeamId: last.teamId,
        nominationIndex: nomIdx < 0 ? draft.nominationIndex : nomIdx,
        nominationEndsAt: wasPaused
          ? null
          : nominationDeadline(draftClocks(season), Date.now()),
      },
    });
    if (reopened.count === 0) {
      // THROW, never return: the refund and the roster delete above are already
      // written, and returning from a Prisma interactive transaction COMMITS
      // them — the player would be gone and the money back with the sale never
      // undone. Rolling back is the only correct outcome. (Same trap as the
      // inhouse draft's turn claim; caught outside the callback below.)
      throw new UndoRaceError(
        "A lot went live while you were undoing — let it settle and try again.",
      );
    }
    await setDraftRunStatus(tx, draft, "RUNNING");
    return {
      ok: true as const,
      player: last.user.name,
      team: last.team.name,
      price: last.price,
      paused: wasPaused,
    };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    if (result.ok) await publishDraftRoomChange();
    return result;
  } catch (e) {
    // Outside the callback on purpose — catching inside would resolve the
    // transaction and commit the very writes the throw exists to roll back.
    if (e instanceof UndoRaceError || e instanceof DraftHistoryRaceError) {
      return { ok: false as const, error: e.message };
    }
    if (isSerializationConflict(e)) {
      return {
        ok: false as const,
        error: "The phase, roster, or auction just changed — reload and try again.",
      };
    }
    throw e;
  }
}

/** What an abort actually threw away, so the caller can say so out loud. */
export type AbortDraftSummary = {
  ok: true;
  playersReturned: number;
  budgetRestored: number;
  teams: number;
  matchesRemoved: number;
  checkInsCleared: number;
  predictionsCleared: number;
  reschedulesCleared: number;
  fantasyRostersCleared: number;
  /** PENDING standin requests on the deleted fixtures, gone by cascade.
   *  Counted for the toast and the log only: nobody has to act on them. */
  standinRequestsCancelled: number;
  /** Standin bookings deleted with the rosters they covered — the ACTION
   *  sends one stand-down per row post-commit (the generateSchedule shape). */
  coverStandDowns: {
    standinName: string;
    discordId: string | null;
    teamName: string;
    homeName: string;
    awayName: string;
    week: number;
    isPlayoff: boolean;
    isTiebreaker?: boolean;
  }[];
};

class AbortRaceError extends Error {}

/**
 * Admin: ABORT the draft and put the season back to pre-draft.
 *
 * The escape hatch for the one genuinely unrecoverable mistake in the league:
 * `startDraft` is a one-way door. Nothing else ever writes `Draft.status` back
 * to NOT_STARTED, and every captain control (addCaptain / removeCaptain /
 * randomizeDraftOrder / setDraftSettings) refuses once the status has moved off
 * it — so hitting "Start draft" with 2 of 8 captains designated permanently
 * capped the season at two teams, and the only way out was creating a new
 * season, which archives every registration and makes all 40 players sign up
 * again. Playoffs already had "Reset playoffs"; this is the draft's equivalent.
 *
 * Refuses once any result exists: by then rosters are load-bearing for
 * standings, box scores and the bracket, and dissolving them is not a recovery.
 * Budgets are restored by crediting back exactly what each team spent, which
 * reverses the auction whatever the starting budget was (they are MMR-weighted
 * per captain, so there is no single figure to reset to).
 */
export async function abortDraft(
  seasonId: string,
  viewer: SessionUser,
): Promise<AbortDraftSummary | { ok: false; error: string }> {
  if (viewer.role !== "ADMIN") return { ok: false, error: "Admins only" };
  try {
    const result = await prisma.$transaction(
      async (tx) => {
        const [season, draft] = await Promise.all([
          tx.season.findUnique({ where: { id: seasonId } }),
          tx.draft.findUnique({ where: { seasonId } }),
        ]);
        if (!season?.isActive) {
          return { ok: false as const, error: "That is no longer the active season" };
        }
        if (!draft || draft.status === DRAFT_STATUS.NOT_STARTED) {
          return { ok: false as const, error: "The draft hasn't started" };
        }

        // Rosters become load-bearing the moment anything is played. Guard on
        // both recorded results AND imported games. The transaction is
        // SERIALIZABLE and importGameForMatch reads the same Season/Draft rows,
        // so an import racing this teardown cannot slip through the count.
        const [
          played,
          games,
          nonScheduled,
          matchesRemoved,
          checkInsCleared,
          predictionsCleared,
          reschedulesCleared,
          fantasyRostersCleared,
          standinRequestsCancelled,
        ] = await Promise.all([
          tx.match.count({ where: { seasonId, status: MATCH_STATUS.COMPLETED } }),
          tx.game.count({ where: { match: { seasonId } } }),
          tx.match.count({
            where: { seasonId, status: { not: MATCH_STATUS.SCHEDULED } },
          }),
          tx.match.count({ where: { seasonId } }),
          tx.matchAvailability.count({ where: { match: { seasonId } } }),
          tx.prediction.count({ where: { match: { seasonId } } }),
          tx.rescheduleRequest.count({ where: { match: { seasonId } } }),
          tx.fantasyRoster.count({ where: { seasonId } }),
          tx.standinRequest.count({
            where: {
              match: { seasonId },
              status: STANDIN_REQUEST_STATUS.PENDING,
            },
          }),
        ]);
        if (played > 0 || games > 0 || nonScheduled > 0) {
          return {
            ok: false as const,
            error:
              "A match has started or results are already recorded — the draft can't be aborted. Use Release / Sign free agent to fix a roster.",
          };
        }

        const claim = await tx.draft.updateMany({
          where: {
            seasonId,
            status: draft.status,
            updatedAt: draft.updatedAt,
          },
          data: {
            status: DRAFT_STATUS.NOT_STARTED,
            nominatedUserId: null,
            currentBid: 0,
            currentBidTeamId: null,
            bidEndsAt: null,
            nominationEndsAt: null,
            nominatorTeamId: null,
            nominationIndex: 0,
          },
        });
        if (claim.count === 0) throw new AbortRaceError();

        // Restore a captain-only setup using Team.captainId as the authority,
        // not the denormalized member flag. A bought player can legitimately be
        // promoted after completion; if the auction is then aborted they remain
        // the captain, but their auction price must become $0 and be refunded.
        // The former captain and every other non-authoritative roster row return
        // to the pool, including $0 free-agent signings made after completion.
        const [teamAuthorities, roster] = await Promise.all([
          tx.team.findMany({
            where: { seasonId },
            select: { id: true, captainId: true },
          }),
          tx.teamMember.findMany({
            where: { seasonId },
          }),
        ]);
        const captainByTeam = new Map(
          teamAuthorities.map((team) => [team.id, team.captainId]),
        );
        const retainedCaptains = roster.filter(
          (member) => captainByTeam.get(member.teamId) === member.userId,
        );
        if (retainedCaptains.length !== teamAuthorities.length) {
          throw new AbortRaceError();
        }
        const returned = roster.filter(
          (member) => captainByTeam.get(member.teamId) !== member.userId,
        );
        const spentByTeam = new Map<string, number>();
        for (const member of roster) {
          spentByTeam.set(
            member.teamId,
            (spentByTeam.get(member.teamId) ?? 0) + member.price,
          );
        }
        const historyAt = new Date();
        await abortDraftHistory(tx, draft, roster, viewer, historyAt);
        for (const member of retainedCaptains) await captureRosterTenure(tx, member, undefined, historyAt);
        for (const member of returned) await closeRosterTenure(tx, member, "DRAFT_ABORT", viewer.id, historyAt);
        if (returned.length > 0) {
          await tx.teamMember.deleteMany({
            where: { id: { in: returned.map((member) => member.id) } },
          });
        }
        await tx.teamMember.updateMany({
          where: { id: { in: retainedCaptains.map((member) => member.id) } },
          data: { isCaptain: true, price: 0 },
        });
        for (const [teamId, spent] of spentByTeam) {
          if (spent !== 0) {
            await tx.team.update({
              where: { id: teamId },
              data: { budget: { increment: spent } },
            });
          }
        }
        await tx.bid.deleteMany({ where: { draftId: draft.id } });

        // Every fixture-level artifact was composed against the rosters being
        // dissolved. Preserve none of that semantically stale schedule: Match
        // cascades clear check-ins, predictions, cover, standin requests and
        // reschedules; fantasy lineups are season-level and need an explicit
        // reset.
        const staleCover = await tx.standinAssignment.findMany({
          where: { match: { seasonId } },
          select: {
            teamId: true,
            standin: { select: { name: true, discordId: true } },
            match: {
              select: {
                week: true,
                phase: true,
                homeTeam: { select: { name: true } },
                awayTeam: { select: { name: true } },
              },
            },
          },
        });
        const teamNames = new Map(
          (
            await tx.team.findMany({
              where: { seasonId },
              select: { id: true, name: true },
            })
          ).map((team) => [team.id, team.name]),
        );
        await raceHook("draft.abortDraft.beforeFixtureDelete");
        const removedMatches = await tx.match.deleteMany({
          where: {
            seasonId,
            status: MATCH_STATUS.SCHEDULED,
            games: { none: {} },
          },
        });
        if (removedMatches.count !== matchesRemoved) throw new AbortRaceError();
        await tx.fantasyRoster.deleteMany({ where: { seasonId } });
        await tx.setting.deleteMany({
          where: { key: { startsWith: weekReminderPrefix(seasonId) } },
        });
        // The groups were drawn from the rosters this abort returns to the
        // pool. Left on the teams, the next generate would keep a draw made
        // from rosters that no longer exist whenever the sizes still fit.
        await tx.team.updateMany({ where: { seasonId }, data: { groupKey: null } });

        // The draft time/readiness acknowledgements are deliberately kept: an
        // abort normally means "fix captains and rerun tonight", so asking the
        // same people to reconfirm the unchanged time adds no integrity. Match
        // night, week and champion state belong to the deleted schedule.
        const resetSeason = await tx.season.updateMany({
          where: {
            id: seasonId,
            isActive: true,
            status: season.status,
          },
          data: {
            status: SEASON_STATUS.SIGNUPS,
            currentWeek: 0,
            championTeamId: null,
            fantasyLockedAt: null,
          },
        });
        if (resetSeason.count === 0) throw new AbortRaceError();

        const teams = await tx.team.count({ where: { seasonId } });
        return {
          ok: true as const,
          playersReturned: returned.length,
          budgetRestored: [...spentByTeam.values()].reduce((n, value) => n + value, 0),
          teams,
          matchesRemoved,
          checkInsCleared,
          predictionsCleared,
          reschedulesCleared,
          fantasyRostersCleared,
          standinRequestsCancelled,
          coverStandDowns: staleCover.map((assignment) => ({
            standinName: assignment.standin.name,
            discordId: assignment.standin.discordId,
            teamName: teamNames.get(assignment.teamId) ?? "their team",
            homeName: assignment.match.homeTeam.name,
            awayName: assignment.match.awayTeam.name,
            week: assignment.match.week,
            isPlayoff: isPlayoffPhase(assignment.match.phase),
            ...(assignment.match.phase === MATCH_PHASE.TIEBREAKER
              ? { isTiebreaker: true }
              : {}),
          })),
        };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
    if (result.ok) await publishDraftRoomChange();
    return result;
  } catch (error) {
    if (
      error instanceof AbortRaceError ||
      isSerializationConflict(error)
    ) {
      return {
        ok: false,
        error:
          "The auction, schedule, or results changed during the reset — nothing was aborted. Reload and review it.",
      };
    }
    throw error;
  }
}

/**
 * The draft room's viewer-independent rows: one repeatable snapshot of the
 * season, the auction, the rosters, the pool, the live lot and the sales,
 * plus the captains' last-seen times. A server instance reads them once per
 * change and builds every viewer's reply from the same copy
 * (buildDraftState, draft-room-state.ts), so they hold what the gating there
 * decides about: the nominee's contact and the list of active registrants
 * stay in server memory, never serialized, returned or logged as they are.
 * Null when the season doesn't exist.
 */
export async function loadDraftRoomRows(seasonId: string) {
  // One repeatable snapshot. The old Promise.all ran independent queries, so
  // a sale between them could return a new roster with an old budget, or a new
  // lot with the previous lot's Bid trail. SERIALIZABLE is the only isolation
  // level shared by this repository's SQLite dev/test DB and PostgreSQL.
  const rows = await prisma.$transaction(
    async (tx) => {
      const [season, draft, teams, playerRegs, activeRegistrations] =
        await Promise.all([
          tx.season.findUnique({ where: { id: seasonId } }),
          tx.draft.findUnique({
            where: { seasonId },
            // One PK join: whether the live lot was opened by the clock, so
            // the room can say "auto-picked" instead of passing it off as the
            // captain's own choice.
            include: {
              currentLot: {
                select: { openingKind: true, nominatedUserId: true },
              },
            },
          }),
          tx.team.findMany({
            where: { seasonId },
            orderBy: { draftOrder: "asc" },
            select: {
              id: true,
              name: true,
              logoUrl: true,
              budget: true,
              draftOrder: true,
              captainId: true,
              members: {
                orderBy: { price: "desc" },
                select: {
                  // Only for the admin's Undo target (undoSale below); the
                  // client's roster rows never carry it.
                  id: true,
                  userId: true,
                  price: true,
                  isCaptain: true,
                  createdAt: true,
                  user: {
                    select: {
                      name: true,
                      avatar: true,
                      rankTier: true,
                    },
                  },
                },
              },
            },
          }),
          // The pool's display fields only. The nominee's profile and
          // contact are read once, below: every poll used to read every
          // player's free text (up to 2,000 characters each) to use one.
          tx.registration.findMany({
            where: { seasonId, status: "ACTIVE", type: "PLAYER" },
            orderBy: { mmr: "desc" },
            select: {
              userId: true,
              mmr: true,
              roles: true,
              user: {
                select: {
                  name: true,
                  avatar: true,
                  rankTier: true,
                },
              },
            },
          }),
          // Who may see the nominee's Discord (canViewLeagueContact): every
          // active registrant, standins included. Ids only, so one copy
          // serves every viewer's reply instead of a read per viewer.
          tx.registration.findMany({
            where: { seasonId, status: "ACTIVE" },
            select: { userId: true },
          }),
        ]);
      if (!season) return null;

      const historyRunRow = draft?.activeRunId
        ? await tx.draftRun.findUniqueOrThrow({ where: { id: draft.activeRunId }, select: { id: true, provenance: true, poolSnapshot: true } }) : null;
      const historyRun = historyRunRow
        ? { id: historyRunRow.id, provenance: historyRunRow.provenance }
        : null;
      // Who the pool shows: before Start, the roll call's draft line as it
      // stands (readDraftLine; null while the roll call is closed); from
      // Start, the line the run froze. Null shows every signup, as before.
      const draftable = draftSetupOpen(season.status, draft?.status)
        ? ((await readDraftLine(tx, season))?.inDraft ?? null)
        : (() => {
            const frozen = readDraftablePool(historyRunRow?.poolSnapshot);
            return frozen ? [...frozen] : null;
          })();
      // A live room shows the last 8 sales; the finished room's recap reads
      // them all.
      const commandSales = historyRun?.provenance === "COMMAND"
        ? await readDraftSales(
            tx,
            historyRun.id,
            draft?.status === DRAFT_STATUS.COMPLETE ? undefined : 8,
          )
        : null;
      const nominatedRegistration = draft?.nominatedUserId
        ? (playerRegs.find(
            (registration) => registration.userId === draft.nominatedUserId,
          ) ?? null)
        : null;
      const [lotBidRows, nomineeProfile] = await Promise.all([
        draft?.nominatedUserId != null
          ? tx.bid.findMany({
              where: {
                draftId: draft.id,
                userId: draft.nominatedUserId,
              },
              orderBy: { createdAt: "desc" },
              take: 9,
              select: { teamId: true, amount: true, createdAt: true },
            })
          : [],
        // The nominee's scouting profile and contact, for the lot card.
        nominatedRegistration
          ? tx.registration.findUnique({
              where: {
                seasonId_userId: {
                  seasonId,
                  userId: nominatedRegistration.userId,
                },
              },
              select: {
                favoriteHeroes: true,
                statement: true,
                captainNote: true,
                user: {
                  select: {
                    dotaAccountIdV2: true,
                    legacyDotaAccountId: true,
                    steamId: true,
                    discordName: true,
                    discordId: true,
                  },
                },
              },
            })
          : null,
      ]);
      return {
        season,
        draft,
        teams,
        playerRegs,
        activeRegistrantIds: activeRegistrations.map((r) => r.userId),
        historyRun,
        draftable,
        commandSales,
        lotBidRows,
        nomineeProfile,
      };
    },
    { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
  );
  if (!rows) return null;
  // When each captain last had the room open (their own polls record it), in
  // the waiting room and while the auction runs. Read after the snapshot on
  // purpose: it is a label, not part of what must agree with the rosters and
  // the lot, and keeping the heartbeat rows out of the serializable read set
  // means a captain's poll can never cost anyone else's a retry. Kept as
  // times, so each reply judges "in the room" on its own clock.
  const captainLastSeen = draftPresenceTracked(
    rows.season.status,
    rows.draft?.status,
  )
    ? await readCaptainLastSeen(
        prisma,
        seasonId,
        rows.teams.map((team) => team.captainId),
      )
    : null;
  return { ...rows, captainLastSeen };
}

export type DraftRoomRows = NonNullable<
  Awaited<ReturnType<typeof loadDraftRoomRows>>
>;

/**
 * Everything the draft room client needs, tailored to the viewing user, from
 * the room's shared rows. Pure: no read, no write, no clock but `nowMs`,
 * which the reply carries as `now`. The only place the rows' gated fields
 * (the nominee's contact, the admin's Undo target) turn into a reply.
 */
export function buildDraftState(
  viewer: SessionUser | null,
  rows: DraftRoomRows,
  nowMs: number,
) {
  const { season, draft, teams, playerRegs, historyRun, commandSales } = rows;
  const members = teams.flatMap((team) => team.members);
  const draftedIds = new Set(members.map((member) => member.userId));
  const draftable = rows.draftable ? new Set(rows.draftable) : null;
  const available = playerRegs
    .filter(
      (registration) =>
        !draftedIds.has(registration.userId) &&
        (!draftable || draftable.has(registration.userId)),
    )
    .map((registration) => ({
      userId: registration.userId,
      name: registration.user.name,
      avatar: registration.user.avatar,
      mmr: registration.mmr,
      rankTier: registration.user.rankTier,
      roles: registration.roles,
    }));

  const displayBudgets = draftBudgetsForDisplay({
    seasonIsActive: season.isActive,
    seasonStatus: season.status,
    draftStatus: draft?.status,
    baseBudget: season.draftBudget,
    budgetMmrWeight: season.budgetMmrWeight,
    teamSize: season.teamSize,
    teams,
    captainMmrs: playerRegs,
  });
  // Members' self-declared roles, for the captain's "roles to cover"
  // hint. Already selected for the pool, so this costs no query.
  const rolesByUser = new Map(
    playerRegs.map((registration) => [
      registration.userId,
      registration.roles,
    ]),
  );
  // Which captains have the room open, judged on this reply's clock. Null
  // while presence isn't tracked (draftPresenceTracked).
  const lastSeen = rows.captainLastSeen;
  const teamViews = teams.map((team) => ({
    id: team.id,
    name: team.name,
    logoUrl: team.logoUrl,
    budget: displayBudgets.byTeam.get(team.id) ?? team.budget,
    draftOrder: team.draftOrder,
    captainId: team.captainId,
    captainInRoom:
      lastSeen === null ? null : captainInRoom(lastSeen[team.captainId], nowMs),
    need: teamNeed(season.teamSize, team.members.length),
    members: team.members.map((member) => ({
      userId: member.userId,
      name: member.user.name,
      avatar: member.user.avatar,
      price: member.price,
      isCaptain: member.isCaptain,
      rankTier: member.user.rankTier,
      roles: rolesByUser.get(member.userId) ?? "",
    })),
  }));

  const myTeam = viewer
    ? teams.find((team) => team.captainId === viewer.id)
    : undefined;
  const rosterTeam = viewer
    ? teams.find((team) =>
        team.members.some((member) => member.userId === viewer.id),
      )
    : undefined;
  const rosterSeat = rosterTeam?.members.find(
    (member) => member.userId === viewer?.id,
  );
  const now = nowMs;
  const bidOpen =
    season.status === SEASON_STATUS.DRAFT &&
    !!draft?.nominatedUserId &&
    !!draft.bidEndsAt &&
    draft.bidEndsAt.getTime() > now;
  const myBudget = myTeam
    ? (displayBudgets.byTeam.get(myTeam.id) ?? myTeam.budget)
    : 0;
  const myDraftTeam: DraftTeam | undefined = myTeam
    ? {
        id: myTeam.id,
        budget: myBudget,
        rosterCount: myTeam.members.length,
      }
    : undefined;

  const observedSales = teams
    .flatMap((team) =>
      team.members
        .filter((member) => !member.isCaptain && member.price > 0)
        .map((member) => ({
          name: member.user.name,
          teamName: team.name,
          price: member.price,
          at: member.createdAt.getTime(),
          // Legacy observation: how the lot opened was never recorded.
          auto: false,
        })),
    )
    .sort((a, b) => b.at - a.at)
    .slice(0, 8);
  const recentSales = commandSales ? commandSales.slice(0, 8) : observedSales;
  // What the admin bar's Undo last sale would revert, from the rosters
  // already read (no extra query): the newest auction purchase still on a
  // roster, by undoLastSale's own rule. Not `recentSales[0]`: a released
  // player's lot stays SOLD there, and the confirm named their sale while
  // Undo reverted the one before it. Admins only; the form posts its id.
  const undoRow =
    viewer?.role === "ADMIN"
      ? undoSaleTarget(
          teams.flatMap((team) =>
            team.members.map((member) => ({ ...member, teamName: team.name })),
          ),
        )
      : null;
  const undoSale: UndoTarget | null = undoRow
    ? {
        membershipId: undoRow.id,
        name: undoRow.user.name,
        teamName: undoRow.teamName,
        price: undoRow.price,
      }
    : null;
  // The finished room's recap: the same draftRecap math over the same
  // auction records as the /teams "Draft night" card and the Discord
  // recap. Only once the auction is over, and only from a recorded run
  // (a draft that predates auction records has no original prices or
  // MMR to recap; its rosters still show what each player cost).
  const recap =
    draft?.status === DRAFT_STATUS.COMPLETE && commandSales
      ? draftRecap(commandSales)
      : null;
  const nominatedPlayer = draft?.nominatedUserId
    ? (playerRegs.find(
        (registration) => registration.userId === draft.nominatedUserId,
      ) ?? null)
    : null;
  const canSeeNominatedContact = nominatedPlayer
    ? canViewLeagueContact(
        viewer,
        nominatedPlayer.userId,
        !!viewer && rows.activeRegistrantIds.includes(viewer.id),
      )
    : false;
  const nomineeProfile = rows.nomineeProfile;

  return {
    seasonId: season.id,
    seasonName: season.name,
    seasonStatus: season.status,
    draftAtMs: season.draftAt?.getTime() ?? null,
    draftRevision: season.draftRevision,
    draftVersion: draft?.updatedAt.getTime() ?? null,
    currentLotId: draft?.currentLotId ?? null,
    historyProvenance: historyRun?.provenance ?? "LEGACY_OBSERVATION",
    status: draft?.status ?? DRAFT_STATUS.NOT_STARTED,
    budgetsProjected: displayBudgets.isProjected,
    teamSize: season.teamSize,
    minBid: DEFAULTS.MIN_BID,
    // The clocks' lengths, for the room's rules; the running deadlines are
    // bidEndsAt and nominationEndsAt.
    clocks: draftClocks(season),
    now,
    bidEndsAt: draft?.bidEndsAt?.getTime() ?? null,
    nominationEndsAt: draft?.nominationEndsAt?.getTime() ?? null,
    nominatorTeamId: draft?.nominatorTeamId ?? null,
    nominatedUserId: draft?.nominatedUserId ?? null,
    currentBid: draft?.currentBid ?? 0,
    currentBidTeamId: draft?.currentBidTeamId ?? null,
    // The live lot was opened by resolveStalledNomination because the
    // nominator's clock ran out — not a player that captain chose.
    lotAutoNominated:
      !!draft?.nominatedUserId &&
      draft.currentLot?.openingKind === "AUTOMATIC" &&
      draft.currentLot.nominatedUserId === draft.nominatedUserId,
    lotBids: rows.lotBidRows.slice(0, 8).map((bid) => ({
      teamId: bid.teamId,
      amount: bid.amount,
      at: bid.createdAt.getTime(),
    })),
    lotBidsTruncated: rows.lotBidRows.length > 8,
    recentSales,
    undoSale,
    recap,
    nominatedPlayer: nominatedPlayer && nomineeProfile
      ? {
          userId: nominatedPlayer.userId,
          name: nominatedPlayer.user.name,
          avatar: nominatedPlayer.user.avatar,
          mmr: nominatedPlayer.mmr,
          rankTier: nominatedPlayer.user.rankTier,
          roles: nominatedPlayer.roles,
          favoriteHeroes: nomineeProfile.favoriteHeroes,
          statement: nomineeProfile.statement,
          captainNote: nomineeProfile.captainNote,
          accountId: effectiveDotaAccountId(nomineeProfile.user),
          discordName: canSeeNominatedContact
            ? nomineeProfile.user.discordName
            : "",
          discordVerified:
            canSeeNominatedContact && !!nomineeProfile.user.discordId,
          // Whether this viewer may see the nominee's contact at all, so the
          // lot card can say "no Discord" without a blanked handle reading
          // as missing.
          showContact: canSeeNominatedContact,
        }
      : null,
    teams: teamViews,
    available,
    me: {
      userId: viewer?.id ?? null,
      isAdmin: viewer?.role === "ADMIN",
      myTeamId: myTeam?.id ?? null,
      rosterTeamId: rosterTeam?.id ?? null,
      rosterTeamName: rosterTeam?.name ?? null,
      rosterPrice: rosterSeat?.price ?? null,
      rosterIsCaptain: rosterSeat?.isCaptain ?? false,
      isMyTurn: !!myTeam && draft?.nominatorTeamId === myTeam.id,
      canNominate:
        season.status === SEASON_STATUS.DRAFT &&
        draft?.status === DRAFT_STATUS.IN_PROGRESS &&
        !draft.nominatedUserId &&
        !!myDraftTeam &&
        draft.nominatorTeamId === myTeam?.id &&
        teamNeed(season.teamSize, myDraftTeam.rosterCount) > 0,
      canBid:
        bidOpen &&
        !!myDraftTeam &&
        draft?.currentBidTeamId !== myTeam?.id &&
        maxBid(myDraftTeam, season.teamSize) > (draft?.currentBid ?? 0),
      myMaxBid: myDraftTeam ? maxBid(myDraftTeam, season.teamSize) : 0,
      myBudget,
    },
  };
}

/**
 * Everything the draft room client needs, tailored to the viewing user, read
 * fresh: the action routes' reply, the throttle winner's settle, scripts and
 * tests. The room's polls read the same rows from their server instance's
 * shared copy instead (pollDraftRoomState, draft-room-state.ts).
 */
export async function getDraftState(
  seasonId: string,
  viewer: SessionUser | null,
  /** Anonymous spectators get a read-only snapshot. The leased worker and
   * authenticated room participants remain responsible for clock recovery. */
  { resolveDeadlines = true }: { resolveDeadlines?: boolean } = {},
) {
  if (resolveDeadlines) {
    await resolveExpiredNomination(seasonId);
    await resolveStalledNomination(seasonId);
  }
  const rows = await loadDraftRoomRows(seasonId);
  return rows ? buildDraftState(viewer, rows, Date.now()) : null;
}

export type DraftState = ReturnType<typeof buildDraftState>;

/** A captain (or admin, on their behalf) nominates a player with an opening bid. */
export async function nominatePlayer(
  seasonId: string,
  viewer: SessionUser,
  playerId: string,
  amount: number,
  expected?: DraftTurnExpectation,
): Promise<DraftActionResult> {
  await resolveExpiredNomination(seasonId);

  try {
    const result = await prisma.$transaction(async (tx) => {
    const [season, draft] = await Promise.all([
      tx.season.findUnique({ where: { id: seasonId } }),
      tx.draft.findUnique({ where: { seasonId } }),
    ]);
    if (!season || !draft) return { ok: false as const, error: "No draft" };
    if (!season.isActive || season.status !== SEASON_STATUS.DRAFT) {
      return { ok: false as const, error: "The auction is not in the Draft phase" };
    }
    if (
      expected &&
      (draft.updatedAt.getTime() !== expected.draftVersion ||
        draft.nominatorTeamId !== expected.nominatorTeamId ||
        draft.nominationEndsAt?.getTime() !== expected.nominationEndsAt)
    ) {
      return {
        ok: false as const,
        error: "The nomination turn changed — review the live room before acting.",
      };
    }
    if (draft.status !== DRAFT_STATUS.IN_PROGRESS)
      return { ok: false as const, error: "Draft is not live" };
    if (draft.nominatedUserId)
      return { ok: false as const, error: "A nomination is already in progress" };

    const nominator = await tx.team.findFirst({
      where: { id: draft.nominatorTeamId ?? "" },
      include: { _count: { select: { members: true } } },
    });
    if (!nominator) return { ok: false as const, error: "No team on the clock" };

    const isAdmin = viewer.role === "ADMIN";
    if (nominator.captainId !== viewer.id && !isAdmin)
      return { ok: false as const, error: "It's not your turn to nominate" };

    // Player must be signed up and not already drafted.
    const [reg, already] = await Promise.all([
      tx.registration.findUnique({
        where: { seasonId_userId: { seasonId, userId: playerId } },
      }),
      tx.teamMember.findUnique({
        where: { seasonId_userId: { seasonId, userId: playerId } },
      }),
    ]);
    if (!reg || reg.status !== "ACTIVE" || reg.type !== "PLAYER")
      return { ok: false as const, error: "Player is not available" };
    if (already) return { ok: false as const, error: "Player already drafted" };
    // The roll call's draft line, frozen at Start: a player who locked in
    // after the last seat, or never did, is a free agent, not a lot.
    if (!inDraftablePool(await draftablePoolOf(tx, draft), playerId)) {
      return {
        ok: false as const,
        error:
          "That player isn't in this draft: the roll call's spots went to the players who locked in first.",
      };
    }

    const team: DraftTeam = {
      id: nominator.id,
      budget: nominator.budget,
      rosterCount: nominator._count.members,
    };
    if (!Number.isInteger(amount) || amount < DEFAULTS.MIN_BID)
      return { ok: false as const, error: "Bid too low" };
    const openingCap = maxBid(team, season.teamSize);
    if (amount > openingCap)
      return {
        ok: false as const,
        // An admin nominating for the team on the clock needs that TEAM's cap.
        error:
          nominator.captainId === viewer.id
            ? "You can't afford that opening bid"
            : `${nominator.name} can open at $${openingCap} at most`,
      };

    const bidEndsAt = await bidDeadline(tx, {
      seasonId,
      teamSize: season.teamSize,
      clocks: draftClocks(season),
      price: amount,
      highBidderTeamId: nominator.id,
    });
    // Claim the nomination slot: if the auto-skip resolver (or an admin
    // nomination) landed between our read and this write, reject instead of
    // silently replacing a live auction.
    //
    // The claim also re-asserts the TURN the authorization above was judged
    // against — nominatorTeamId AND nominationEndsAt. `nominatedUserId: null`
    // alone misses the one rival that moves the turn while leaving the lot
    // empty: undoLastSale repoints nominatorTeamId to the refunded buyer with
    // a fresh clock. Without these, a captain's in-flight nomination composed
    // under the OLD turn landed after the undo — a lot opened out of turn,
    // and the buyer the undo promised the next nomination never got it. The
    // clock is included for the same reason the inhouse turn claim carries
    // pickEndsAt: the rotation can hand the SAME team a fresh turn, so team
    // id alone does not identify one.
    // Seam: the rival is undoLastSale repointing the rotation (nominatorTeamId
    // + a fresh clock, lot still empty) between this transaction's reads and
    // the claim. It only writes the Draft row, which this tx has READ but not
    // written — safe for a second connection (Postgres-only in tests; SQLite
    // pins one connection).
    await raceHook("draft.nominatePlayer.beforeClaim");
    const claim = await tx.draft.updateMany({
      where: {
        seasonId,
        status: DRAFT_STATUS.IN_PROGRESS,
        nominatedUserId: null,
        nominatorTeamId: draft.nominatorTeamId,
        nominationEndsAt: draft.nominationEndsAt,
        updatedAt: draft.updatedAt,
      },
      data: {
        nominatedUserId: playerId,
        currentBid: amount,
        currentBidTeamId: nominator.id,
        bidEndsAt,
        nominationEndsAt: null,
      },
    });
    if (claim.count === 0) {
      return {
        ok: false as const,
        error: "The draft just changed — check the clock and try again",
      };
    }
    const lot = await openDraftLot(tx, draft, {
      userId: playerId, teamId: nominator.id, kind: "MANUAL", actorId: viewer.id,
    });
    const bid = await tx.bid.create({
      data: {
        draftId: draft.id,
        seasonId,
        teamId: nominator.id,
        userId: playerId,
        amount,
      },
    });
    await appendAcceptedDraftBid(tx, lot, bid, nominator.name);
    return { ok: true as const };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
    if (result.ok) await publishDraftRoomChange();
    return result;
  } catch (error) {
    if (isSerializationConflict(error)) {
      return {
        ok: false,
        error: "The player pool or nomination turn just changed — review the room.",
      };
    }
    throw error;
  }
}

/** A captain raises the current high bid on the nominated player. */
export async function placeBid(
  seasonId: string,
  viewer: SessionUser,
  amount: number,
  expected?: DraftLotExpectation,
): Promise<DraftActionResult> {
  await resolveExpiredNomination(seasonId);

  const result = await prisma.$transaction(async (tx) => {
    const [season, draft] = await Promise.all([
      tx.season.findUnique({ where: { id: seasonId } }),
      tx.draft.findUnique({ where: { seasonId } }),
    ]);
    if (!season || !draft) return { ok: false as const, error: "No draft" };
    if (!season.isActive || season.status !== SEASON_STATUS.DRAFT) {
      return { ok: false as const, error: "The auction is not in the Draft phase" };
    }
    const historyRun = draft.activeRunId
      ? await tx.draftRun.findUniqueOrThrow({ where: { id: draft.activeRunId }, select: { id: true, provenance: true } }) : null;
    if (historyRun?.provenance === "COMMAND" &&
        (!draft.currentLotId || expected?.currentLotId !== draft.currentLotId)) {
      return { ok: false as const, error: "The auction lot changed — refresh the room before bidding." };
    }
    if (expected?.currentLotId != null && expected.currentLotId !== draft.currentLotId) {
      return { ok: false as const, error: "The auction lot changed — refresh the room before bidding." };
    }
    if (
      expected &&
      (draft.updatedAt.getTime() !== expected.draftVersion ||
        draft.nominatedUserId !== expected.nominatedUserId ||
        draft.currentBid !== expected.currentBid ||
        draft.currentBidTeamId !== expected.currentBidTeamId ||
        draft.bidEndsAt?.getTime() !== expected.bidEndsAt)
    ) {
      return {
        ok: false as const,
        error: "The auction lot changed — review the live price before bidding.",
      };
    }
    if (draft.status !== DRAFT_STATUS.IN_PROGRESS || !draft.nominatedUserId)
      return { ok: false as const, error: "Nothing is up for auction" };
    if (!draft.bidEndsAt || draft.bidEndsAt.getTime() <= Date.now())
      return { ok: false as const, error: "Bidding has closed" };

    const myTeam = await tx.team.findFirst({
      where: { seasonId, captainId: viewer.id },
      include: { _count: { select: { members: true } } },
    });
    if (!myTeam) return { ok: false as const, error: "Only captains can bid" };
    if (draft.currentBidTeamId === myTeam.id)
      return { ok: false as const, error: "You already hold the high bid" };

    const team: DraftTeam = {
      id: myTeam.id,
      budget: myTeam.budget,
      rosterCount: myTeam._count.members,
    };
    if (!canBid(team, season.teamSize, amount, draft.currentBid))
      return { ok: false as const, error: "Invalid bid amount" };

    // The short clock when this bid leaves no other team able to top it.
    const bidEndsAt = await bidDeadline(tx, {
      seasonId,
      teamSize: season.teamSize,
      clocks: draftClocks(season),
      price: amount,
      highBidderTeamId: myTeam.id,
    });
    // Optimistic lock: only apply the bid if the auction is still exactly as we
    // read it. If a concurrent bid landed first (possible under Postgres's
    // connection pool), the WHERE matches no rows and we reject — so two
    // simultaneous bids can never both "win", and the clock written here is
    // always the one computed for the price and bidder that actually stand.
    const applied = await tx.draft.updateMany({
      where: {
        seasonId,
        // The status belongs in the claim, not just the read above: an admin
        // pausing the auction between this transaction's read and its write
        // would otherwise have the bid land on a PAUSED draft AND re-arm
        // bidEndsAt, so the paused lot silently kept a running clock.
        status: DRAFT_STATUS.IN_PROGRESS,
        nominatedUserId: draft.nominatedUserId,
        currentBid: draft.currentBid,
        currentBidTeamId: draft.currentBidTeamId,
        bidEndsAt: draft.bidEndsAt,
        updatedAt: draft.updatedAt,
        currentLotId: draft.currentLotId,
      },
      data: {
        currentBid: amount,
        currentBidTeamId: myTeam.id,
        bidEndsAt,
      },
    });
    if (applied.count === 0) {
      return { ok: false as const, error: "Another bid just landed — try again" };
    }
    const lot = await ensureCurrentDraftLot(tx, draft);
    const bid = await tx.bid.create({
      data: {
        draftId: draft.id,
        seasonId,
        teamId: myTeam.id,
        userId: draft.nominatedUserId,
        amount,
      },
    });
    await appendAcceptedDraftBid(tx, lot, bid, myTeam.name);
    return { ok: true as const };
  });
  if (result.ok) await publishDraftRoomChange();
  return result;
}
