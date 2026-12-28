import { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { hasFinalImportDetails } from "./import-candidates";
import {
  INHOUSE,
  INHOUSE_ACTIVE_STATUSES,
  INHOUSE_PLAYING_STATUSES,
  INHOUSE_RESULT_STATUSES,
  INHOUSE_DUEL_STATUS,
  INHOUSE_STATUS,
  type InhouseStatus,
} from "./constants";
import {
  detectIntervalSeconds,
  freeGameSlot,
  inhouseDetectWindow,
  inhouseGameLabel,
  inhouseGameOverOpen,
  inhouseLobbyCode,
  inhouseResultCeilingSeconds,
  nextPickTeam,
  orderCaptains,
  playersNeeded,
  queuePresence,
  queuePresentCutoff,
  requeueLastSeenAt,
  showGameLabel,
  tallyMethod,
  tossCaptainSeats,
  type CaptainCandidate,
  type CaptainMethod,
} from "./inhouse";
import {
  inhouseEloDeltasFor,
  summarizeInhouse,
  toFinishedLobby,
} from "./inhouse-stats";
import {
  abandonedReason,
  adminCancelReason,
  declinedReason,
  noShowReason,
  resultVoidedReason,
} from "./inhouse-end-reason";
import { inhouseBoxStats, type InhouseBoxPlayer } from "./inhouse-box";
import { gradeInhouseResult } from "./inhouse-grade-service";
import {
  inhouseRegradeKey,
  inhouseRegradeValue,
  needsInhouseRegrade,
} from "./inhouse-regrade";
import {
  canStartOpenDotaFetch,
  fetchOpenDotaMatch,
  fetchRecentMatchIds,
  openDotaBudgetExpired,
  parseMatchId,
  type OpenDotaFetchOptions,
  type OpenDotaMatch,
} from "./dota";
import { effectiveDotaAccountId } from "./dota-account";
import {
  checkInhouseBotGame,
  inhouseBotGameStatus,
  createInhouseBotLobby,
  releaseInhouseBotAfterClose,
} from "./dota-lobby-service";
import {
  botGameOverRefusal,
  botReportedMatchId,
  gameOverAsksDota,
  gameOverCheckRefusal,
} from "./dota-lobby";
import { effectiveInhouseRoles, parseRoleKeys } from "./roles";
import { classifyGame } from "./match-import";
import {
  inhouseLobbyMessage,
  inhouseQueueMessage,
  inhouseResultVoidedMessage,
  sendInhouseDiscordMessage,
  getInhousePingRoleId,
} from "./discord";
import {
  deliverInhouseAnnouncements,
  inhouseResultAnnouncementContent,
  INHOUSE_ANNOUNCEMENT_KIND,
  INHOUSE_ANNOUNCEMENT_STATUS,
} from "./inhouse-announcement-outbox";
import {
  claimProviderCooldown,
  claimThrottle,
  stampResultChange,
  SETTING_KEYS,
} from "./settings";
import {
  boardBanView,
  lobbyView,
  syncInhouseBoard,
  type BoardSnapshotInput,
} from "./inhouse-board-service";
import { resolveSiteUrl } from "./site-url";
import { clampMmrToRank } from "./rank";
import {
  adminInhouseMmr,
  inhouseFixedMmr,
  inhouseJoinRefusal,
  type InhouseMmrSource,
} from "./inhouse-mmr-cap";
import {
  approvalCoversMedal,
  approvalStanding,
  approvedMedalMmr,
  MEDAL_APPROVAL_CHANGED_JOIN,
} from "./medal-approval";
import { smurfSignalsFromStored, type SmurfSignal } from "./smurf-check";
import { logAdminAction } from "./admin-log";
import { publishInhouseRoomChange } from "./inhouse-room-version";
import { buildDuelState } from "./inhouse-duel";
import { loadDuelRoomRows } from "./inhouse-duel-room";
import { runAfterResponse } from "./after-response";
import { sendMatchFound } from "./phone-alert-service";
import {
  resultCardGrades,
  resultCardMvp,
  resultCardTeams,
  type ResultCardGrades,
  type ResultCardTeam,
} from "./inhouse-result-card";
import { raceHook } from "./race-hook";
import {
  inhouseAllAccepted,
  inhouseAllVoted,
  inhouseClockDue,
  inhouseDraftPool,
} from "./inhouse-room-due";
import { waitBeforeSerializableRetry } from "./serializable-retry";
import type { SessionUser } from "./auth";
import { invalidateAutomationGateBestEffort } from "./automation-gate-invalidation";
import {
  bannedUserIds,
  inhouseBanRefusalFor,
  loadActiveInhouseBanRows,
} from "./inhouse-ban-service";
import { activeInhouseBans } from "./inhouse-ban";

export type InhouseActionResult =
  | { ok: true }
  | {
      ok: false;
      error: string;
      /**
       * "Game over" Dota has no result for yet: the room asks again while it
       * waits (gameOverWaitStep in inhouse.ts) instead of toasting `error`.
       */
      waitingForDota?: true;
    };

// The transaction-scoped Prisma client type (also satisfied by `prisma` itself).
type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

const pickDeadline = () => new Date(Date.now() + INHOUSE.PICK_SECONDS * 1000);
const voteDeadline = () => new Date(Date.now() + INHOUSE.VOTE_SECONDS * 1000);
const acceptDeadline = () =>
  new Date(Date.now() + INHOUSE.ACCEPT_SECONDS * 1000);
const QUEUE_WRITE_RETRY_ATTEMPTS = 8;

const queueIdleDeadline = (nowMs = Date.now()) =>
  new Date(nowMs + INHOUSE.QUEUE_IDLE_HOURS * 3_600_000);

const expiredQueuePredicates = (
  nowMs: number,
): Prisma.InhouseQueueEntryWhereInput[] => [
  { idleExpiresAt: { lt: new Date(nowMs) } },
  {
    // Rollback bridge for rows written by an older binary. The release
    // migration backfills this field, but old code can still insert null
    // during the deployment window.
    idleExpiresAt: null,
    joinedAt: {
      lt: new Date(nowMs - INHOUSE.QUEUE_IDLE_HOURS * 3_600_000),
    },
  },
];

/** Clear a roster whose four-hour window elapsed before a new change lands. */
async function expireStaticQueue(tx: Tx, nowMs = Date.now()) {
  const expired = await tx.inhouseQueueEntry.findFirst({
    where: { OR: expiredQueuePredicates(nowMs) },
    select: { id: true },
  });
  if (!expired) return { count: 0 };
  // Fail closed if rolling-deploy or contention ever leaves mixed deadlines:
  // one expired shared clock resets the WHOLE waiting roster, never a subset
  // that then receives another four-hour extension.
  return tx.inhouseQueueEntry.deleteMany();
}

/** Refresh every current waiter after a semantic queue-composition change. */
async function refreshQueueIdleDeadline(tx: Tx, nowMs = Date.now()) {
  await tx.inhouseQueueEntry.updateMany({
    data: { idleExpiresAt: queueIdleDeadline(nowMs) },
  });
}

type WinLoss = { wins: number; losses: number; winRate: number; games: number };

/** Inhouse win/loss records for a set of users, from their completed lobbies. */
async function loadRecords(
  db: Tx,
  userIds: string[],
): Promise<Map<string, WinLoss>> {
  if (userIds.length === 0) return new Map();
  const lobbies = await db.inhouseLobby.findMany({
    where: {
      status: INHOUSE_STATUS.COMPLETED,
      players: { some: { userId: { in: userIds } } },
    },
    // Formation is the one moment these snapshots are computed, so silently
    // truncating the history gives long-running players a different record
    // from the ladder. Fetch the full career, but only the fields the shared
    // stats mapper consumes (the former include loaded every User column).
    select: {
      id: true,
      winnerTeam: true,
      createdAt: true,
      players: {
        select: {
          userId: true,
          team: true,
          user: { select: { name: true, avatar: true } },
        },
      },
    },
  });
  const recs = summarizeInhouse(lobbies.map(toFinishedLobby));
  return new Map(
    recs.map((r) => [
      r.userId,
      { wins: r.wins, losses: r.losses, winRate: r.winRate, games: r.games },
    ]),
  );
}

/**
 * Form lobbies while players are waiting and a game slot is free: twenty
 * present players form two games in one call, and anyone past
 * INHOUSE.MAX_LIVE_GAMES games waits for a slot. Idempotent and safe under
 * concurrent leased maintenance calls (see formOneLobby). Each lobby opens in
 * the READY_CHECK phase — the Dota-style accept gate: all ten must press
 * ACCEPT before the captain vote starts (acceptMatch / resolveReadyCheck), so
 * an AFK player is dropped instead of drafted.
 *
 * Each game's "match found" ping goes out after the response
 * (`runAfterResponse`): the tenth joiner's POST, a "Game over" press and a
 * room poll that won maintenance never wait on Discord (its post can take
 * 5s, and the room holds the joiner's controls meanwhile). Outside a request
 * (scripts, tests) it is sent before this returns. The worker passes
 * `pingAfterResponse: false`: its own response comes only after a pass of up
 * to 45s, which would eat into the 90s accept window, and nobody waits on it.
 */
export async function maybeFormLobby({
  pingAfterResponse = true,
}: { pingAfterResponse?: boolean } = {}): Promise<boolean> {
  let formed = false;
  for (let game = 0; game < INHOUSE.MAX_LIVE_GAMES; game += 1) {
    if (!(await formOneLobby(pingAfterResponse))) break;
    formed = true;
  }
  return formed;
}

/**
 * Form one lobby in the lowest free game slot from the first LOBBY_SIZE
 * present players, or do nothing when no slot is free or too few are here.
 * Serializable: two formations reading the same queue rows conflict, and the
 * partial unique InhouseLobby_live_slot_idx is the final one-lobby-per-slot
 * barrier, so the loser stands down and the winner's next call fills the
 * next slot.
 */
async function formOneLobby(pingAfterResponse: boolean): Promise<boolean> {
  // Captured in-tx, sent post-commit (draft-sale pattern) — one formation,
  // one announcement.
  let lobbyPlayers: { id: string; name: string; discordId: string | null }[] = [];
  // The ready check's deadline, so the ping can say how long players have.
  let acceptEndsAt: Date | null = null;
  // "Game 2" when another game is already live, so the ping isn't a repeat.
  let gameLabel: string | null = null;
  let formed = false;
  // Rows the queue reset deleted. It commits even when no lobby forms (the
  // callback then returns false), and the room must be told either way.
  let expired = 0;
  try {
    formed = await prisma.$transaction(
      async (tx) => {
        const now = Date.now();
        // Only the shared four-hour activity clock clears the waiting queue.
        // Missing heartbeats can mean a suspended browser tab, not a leave.
        // SERIALIZABLE preserves the existing join-versus-reset ordering;
        // active lobby membership lives in a separate table and is untouched.
        expired = (await expireStaticQueue(tx, now)).count;

        const live = await tx.inhouseLobby.findMany({
          where: { status: { in: INHOUSE_ACTIVE_STATUSES } },
          select: { slot: true },
        });
        const slot = freeGameSlot(live.map((l) => l.slot));
        if (slot === null) return false;

        // Only players seen recently count toward the ten — an "away" entry keeps
        // its queue position but can't be pulled into a lobby it won't show up to.
        // A player in a live lobby is never queued (joinQueue refuses them and
        // formation deletes their entry), so a game takes only free players.
        const queue = await tx.inhouseQueueEntry.findMany({
          where: { lastSeenAt: { gte: queuePresentCutoff(now) } },
          orderBy: [{ joinedAt: "asc" }, { userId: "asc" }],
          take: INHOUSE.LOBBY_SIZE,
        });
        if (queue.length < INHOUSE.LOBBY_SIZE) return false;

        const lobby = await tx.inhouseLobby.create({
          data: {
            status: INHOUSE_STATUS.READY_CHECK,
            slot,
            acceptEndsAt: acceptDeadline(),
            radiantTeam: 1,
          },
        });
        acceptEndsAt = lobby.acceptEndsAt;
        gameLabel = showGameLabel(slot, live.length + 1)
          ? inhouseGameLabel(slot)
          : null;

        // Snapshot each player's inhouse record onto their lobby row — one history
        // scan per FORMATION instead of one per poll. Frozen is fine for what
        // it feeds (the vote's RECORD order and the record chips): the other
        // LIVE game's ten are none of these (nobody is in two live lobbies),
        // but a player's previous game can still be marked over and waiting on
        // OpenDota, and its result may land after this — one game behind.
        const records = await loadRecords(
          tx,
          queue.map((q) => q.userId),
        );

        // Everyone starts in the pool with no captain; the vote decides the two.
        await tx.inhouseLobbyPlayer.createMany({
          data: queue.map((q) => {
            const r = records.get(q.userId);
            return {
              lobbyId: lobby.id,
              userId: q.userId,
              mmr: q.mmr,
              queuedAt: q.joinedAt,
              wins: r?.wins ?? 0,
              losses: r?.losses ?? 0,
              games: r?.games ?? 0,
            };
          }),
        });

        await tx.inhouseQueueEntry.deleteMany({
          where: { userId: { in: queue.map((q) => q.userId) } },
        });
        await refreshQueueIdleDeadline(tx, now);

        // Player names for the Discord announcement, in queue order. discordId
        // comes along so the ten can be mentioned by id — the only escalation the
        // league has that reaches a phone. The site's chime and tab title can't.
        const users = await tx.user.findMany({
          where: { id: { in: queue.map((q) => q.userId) } },
          select: { id: true, name: true, discordId: true },
        });
        const byId = new Map(users.map((u) => [u.id, u]));
        lobbyPlayers = queue.map((q) => ({
          id: q.userId,
          name: byId.get(q.userId)?.name ?? "?",
          discordId: byId.get(q.userId)?.discordId ?? null,
        }));
        return true;
      },
      // SQLite serializes writers anyway; on Postgres this makes competing
      // formations conflict before the partial unique slot index provides the
      // final "one lobby per slot" barrier. Depending on the interleaving, the
      // loser is reported as a serialization conflict (P2034) or unique
      // conflict (P2002).
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );
  } catch (e) {
    // Someone else's poll formed the lobby first. The serializable transaction
    // and the database's partial unique index can report the same safe loser in
    // two different ways.
    const code = (e as { code?: string }).code;
    if (code === "P2034" || code === "P2002") return false;
    throw e;
  }
  // Rule P: committed (a new lobby, or a reset queue), so tell the room
  // before the ping, which can take seconds on Discord.
  if (formed || expired > 0) await publishInhouseRoomChange();
  if (formed && lobbyPlayers.length > 0) {
    const players = lobbyPlayers;
    const deadline = acceptEndsAt;
    const label = gameLabel;
    const ping = async () => {
      await sendInhouseDiscordMessage(
        inhouseLobbyMessage(players, deadline, label),
        {
          // Only these exact ids may ring anyone — a Steam persona in the
          // same message still can't ping (see MentionAllowlist). The ten
          // who must accept, never the ping role: the queue-filling ping is
          // the role's call to join.
          users: players
            .map((p) => p.discordId)
            .filter((id): id is string => !!id),
        },
      );
    };
    // Their phones too (phone-alert-service.ts), at the same time: neither
    // waits on the other, since the accept clock is already running.
    const tell = async () => {
      await Promise.allSettled([
        ping(),
        sendMatchFound(players.map((p) => p.id), deadline),
      ]);
    };
    // Best-effort either way (maybeFormLobby says when each runs): the lobby
    // is committed and published, and a lost ping loses no state.
    if (pingAfterResponse) await runAfterResponse(tell);
    else await tell();
  }
  return formed;
}

/**
 * Claim the READY_CHECK → CAPTAIN_VOTE flip (all ten accepted) and start the
 * vote clock. updateMany-guarded: two concurrent resolvers flip it once, and —
 * the case that actually bites — a check CANCELLED under the last accept is
 * never flipped back to life. The caller counted pending players on a snapshot
 * and this write lands after it, so "everyone accepted" can be several seconds
 * stale by the time we get here.
 */
async function startCaptainVote(tx: Tx, lobbyId: string): Promise<boolean> {
  // Seam: the decline/cancel that lands in exactly that gap. Racing can't
  // steer it — the rival has to commit between the pending count and this
  // write, a window measured in milliseconds.
  await raceHook("inhouse.startCaptainVote.beforeFlip");
  const flip = await tx.inhouseLobby.updateMany({
    where: { id: lobbyId, status: INHOUSE_STATUS.READY_CHECK },
    data: {
      status: INHOUSE_STATUS.CAPTAIN_VOTE,
      acceptEndsAt: null,
      voteEndsAt: voteDeadline(),
    },
  });
  return flip.count > 0;
}

/**
 * Fail the ready check: cancel the lobby and re-queue ONLY the players who
 * deserve their spot back. Accepters proved they're present — they re-queue
 * with a live heartbeat AND keep priority (their exact original queue slot was
 * snapshotted at formation, so it outranks anyone who joined during the check).
 * `pendingBackdated` players (a decline aborted the check before their clock
 * ran out) re-queue with a BACKDATED heartbeat — their own next poll
 * re-confirms them within seconds if they're really there (the cancelLobby
 * pattern). Everyone else (the decliner, or no-shows whose clock expired) is
 * dropped and must rejoin.
 *
 * The requeue set is decided from a re-read of `acceptedAt` taken AFTER the
 * CANCELLED claim wins — never from the caller's pre-claim snapshot. On
 * Postgres read-committed an accept can commit between the caller's read and
 * this claim (the claim locks only the lobby row, not the player rows); that
 * player holds a committed accept + an ok response, so they MUST be treated as
 * an accepter, not a dropped no-show.
 *
 * `endReason` rides the CANCELLED claim itself, so the lobby can never be
 * cancelled without saying why. It is built from the caller's pre-claim
 * snapshot, which is the one thing that can be a few milliseconds stale: an
 * accept committing in that gap is requeued as an accepter above, yet may
 * still be named as a no-show in the admin-only reason. That is a display
 * nuance on a record, never a membership decision.
 */
async function failReadyCheck(
  tx: Tx,
  lobbyId: string,
  opts: { pendingBackdated: boolean; dropUserId?: string; endReason: string },
): Promise<boolean> {
  const claim = await tx.inhouseLobby.updateMany({
    where: { id: lobbyId, status: INHOUSE_STATUS.READY_CHECK },
    data: {
      status: INHOUSE_STATUS.CANCELLED,
      acceptEndsAt: null,
      endReason: opts.endReason,
    },
  });
  if (claim.count === 0) return false;
  const lobby = await tx.inhouseLobby.findUniqueOrThrow({
    where: { id: lobbyId },
    select: {
      players: {
        select: {
          userId: true,
          mmr: true,
          acceptedAt: true,
          queuedAt: true,
          user: { select: { inhouseMmr: true } },
        },
      },
    },
  });
  // A player an admin banned meanwhile goes nowhere. Read after the claim:
  // banInhousePlayer writes this lobby's row, so a ban committing alongside
  // this one either lands before the claim (and this read sees it) or
  // aborts on the claimed row and retries against the requeued queue.
  const banned = await bannedUserIds(
    tx,
    lobby.players.map((p) => p.userId),
  );
  const requeue = lobby.players
    .filter((p) => {
      if (p.userId === opts.dropUserId) return false;
      if (banned.has(p.userId)) return false;
      return p.acceptedAt != null || opts.pendingBackdated;
    })
    .sort(
      (a, b) =>
        a.queuedAt.getTime() - b.queuedAt.getTime() ||
        a.userId.localeCompare(b.userId),
    );
  const now = Date.now();
  const expired = await expireStaticQueue(tx, now);
  const idleExpiresAt = queueIdleDeadline(now);
  if (expired.count > 0 || requeue.length > 0) {
    // Lock/update the existing queue before inserting individual requeue rows.
    // Every queue mutation uses this order so concurrent joins cannot deadlock
    // by each holding its own row while waiting on the other's.
    await refreshQueueIdleDeadline(tx, now);
  }
  for (const p of requeue) {
    const lastSeenAt =
      p.acceptedAt != null ? new Date() : requeueLastSeenAt(now);
    // Restore the exact immutable queue position captured at formation. Using
    // `lobby.createdAt + index` only approximates it: an overflow player who was
    // already waiting (or joined in those first few milliseconds) could slip in
    // front of accepters who were promised their spots back.
    const joinedAt = p.queuedAt;
    await tx.inhouseQueueEntry.upsert({
      where: { userId: p.userId },
      create: {
        userId: p.userId,
        // An admin's inhouse MMR saved since the game formed beats the game's
        // snapshot, as it would at a join.
        mmr: adminInhouseMmr(p.user.inhouseMmr) ?? p.mmr,
        joinedAt,
        lastSeenAt,
        idleExpiresAt,
      },
      update: { joinedAt, lastSeenAt, idleExpiresAt },
    });
  }
  return true;
}

/** The refusal when an action names no game and two are in its phase. */
const WHICH_GAME =
  "Two games are live. Reload the page and use that game's own controls.";

/**
 * Which lobby an action means. The room sends the lobby it showed, and that
 * lobby is the one judged: each caller re-reads it with its own phase filter
 * and refuses when it has moved on, so a stale click never lands on another
 * game. Without one (a page from before two games could run, or an API
 * caller), the caller's own lobby in that phase. A player is in at most one
 * LIVE lobby, but a result action also reaches games marked over, so a player
 * can have two (their game marked over and the one they're playing now): that
 * is ambiguous too, never a guess. Failing that (an admin who isn't playing),
 * the one lobby in that phase, and none when two games are in it, rather than
 * an arbitrary one.
 */
async function chooseActionLobby(
  db: Tx,
  viewer: SessionUser,
  statuses: readonly InhouseStatus[],
  lobbyId: string | null | undefined,
): Promise<{ id: string } | { id: null; ambiguous: boolean }> {
  if (lobbyId) return { id: lobbyId };
  const mine = await db.inhouseLobby.findMany({
    where: {
      status: { in: [...statuses] },
      players: { some: { userId: viewer.id } },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { id: true },
    take: 2,
  });
  // Two of the viewer's own (a game marked over and a live one) fall through
  // to the phase count below, which is ambiguous by then too.
  if (mine.length === 1) return mine[0];
  const inPhase = await db.inhouseLobby.findMany({
    where: { status: { in: [...statuses] } },
    select: { id: true },
    take: 2,
  });
  return inPhase.length === 1
    ? inPhase[0]
    : { id: null, ambiguous: inPhase.length > 1 };
}

/** Press ACCEPT on the ready check. Idempotent — a double-click is one accept. */
export async function acceptMatch(
  viewer: SessionUser,
  lobbyId?: string | null,
): Promise<InhouseActionResult> {
  return prisma.$transaction(async (tx) => {
    const choice = await chooseActionLobby(
      tx,
      viewer,
      [INHOUSE_STATUS.READY_CHECK],
      lobbyId,
    );
    if (choice.id === null) {
      return {
        ok: false as const,
        error: choice.ambiguous ? WHICH_GAME : "No match to accept",
      };
    }
    const lobby = await tx.inhouseLobby.findFirst({
      where: { id: choice.id, status: INHOUSE_STATUS.READY_CHECK },
      include: { players: true },
    });
    if (!lobby) return { ok: false as const, error: "No match to accept" };
    // Seam: a decline/expiry CANCELLING the lobby between this read and the
    // accept claim below — the one interleaving the relation filter exists
    // for, and the one no amount of racing reliably produces.
    await raceHook("inhouse.acceptMatch.beforeClaim");
    const mine = lobby.players.find((p) => p.userId === viewer.id);
    if (!mine) {
      return { ok: false as const, error: "You're not in this lobby" };
    }
    // Claim the accept (null → now) AND re-assert the lobby is still in the
    // ready check, atomically — on Postgres a concurrent decline/expiry could
    // have CANCELLED it between the read above and here; without the relation
    // filter this would stamp acceptedAt on a dead lobby and falsely report
    // success. Zero rows = either already accepted (quiet success) or the
    // lobby is gone (tell them).
    const claimed = await tx.inhouseLobbyPlayer.updateMany({
      where: {
        id: mine.id,
        acceptedAt: null,
        lobby: { status: INHOUSE_STATUS.READY_CHECK },
      },
      data: { acceptedAt: new Date() },
    });
    if (claimed.count === 0) {
      const stillOpen = await tx.inhouseLobby.count({
        where: { id: lobby.id, status: INHOUSE_STATUS.READY_CHECK },
      });
      if (stillOpen === 0) {
        return { ok: false as const, error: "The match was cancelled" };
      }
      // else: they'd already accepted — fall through as a quiet success.
    }
    const pending = await tx.inhouseLobbyPlayer.count({
      where: { lobbyId: lobby.id, acceptedAt: null },
    });
    if (pending === 0) await startCaptainVote(tx, lobby.id);
    return { ok: true as const };
  });
}

/**
 * Decline the ready check: the match fails NOW (no point running out the
 * clock), the decliner is dropped from the queue, accepters re-queue with
 * priority, and still-pending players re-queue with a backdated heartbeat —
 * they did nothing wrong, but must re-confirm presence via their own poll.
 */
export async function declineMatch(
  viewer: SessionUser,
  lobbyId?: string | null,
): Promise<InhouseActionResult> {
  return prisma.$transaction(async (tx) => {
    const choice = await chooseActionLobby(
      tx,
      viewer,
      [INHOUSE_STATUS.READY_CHECK],
      lobbyId,
    );
    if (choice.id === null) {
      return {
        ok: false as const,
        error: choice.ambiguous ? WHICH_GAME : "No match to decline",
      };
    }
    const lobby = await tx.inhouseLobby.findFirst({
      where: { id: choice.id, status: INHOUSE_STATUS.READY_CHECK },
      include: { players: { include: { user: { select: { name: true } } } } },
    });
    if (!lobby) return { ok: false as const, error: "No match to decline" };
    const mine = lobby.players.find((p) => p.userId === viewer.id);
    if (!mine) {
      return { ok: false as const, error: "You're not in this lobby" };
    }
    const failed = await failReadyCheck(tx, lobby.id, {
      pendingBackdated: true,
      dropUserId: viewer.id,
      endReason: declinedReason(mine.user.name),
    });
    if (!failed) {
      // Lost the claim: the check already resolved (everyone accepted, a
      // faster decline, an expiry, or an admin cancel) — not necessarily
      // "started".
      return { ok: false as const, error: "The match is no longer waiting" };
    }
    return { ok: true as const };
  });
}

/**
 * The live lobbies in one phase, in game order. Each resolver walks every
 * lobby it could move, so one game waiting on its clock never holds up the
 * other's.
 */
async function lobbyIdsIn(
  status: InhouseStatus,
  where: Prisma.InhouseLobbyWhereInput = {},
): Promise<string[]> {
  const rows = await prisma.inhouseLobby.findMany({
    where: { ...where, status },
    orderBy: [{ slot: "asc" }, { id: "asc" }],
    select: { id: true },
  });
  return rows.map((r) => r.id);
}

/**
 * Resolve each expired ready check: everyone accepted → captain vote (the
 * last accept may race the clock — completeness wins); otherwise cancel and
 * drop the no-shows, re-queuing only the players who accepted. Idempotent and
 * safe under concurrent maintenance calls.
 */
export async function resolveReadyCheck(): Promise<boolean> {
  let resolved = false;
  for (const lobbyId of await lobbyIdsIn(INHOUSE_STATUS.READY_CHECK)) {
    const moved = await prisma.$transaction(async (tx) => {
      const lobby = await tx.inhouseLobby.findFirst({
        where: { id: lobbyId, status: INHOUSE_STATUS.READY_CHECK },
        include: {
          players: { include: { user: { select: { name: true } } } },
        },
      });
      if (!lobby) return false;
      // The room poll's due check (inhouse-room-due.ts) asks these same two
      // predicates; change them there, never here alone.
      if (inhouseAllAccepted(lobby.players)) {
        return startCaptainVote(tx, lobby.id);
      }
      const expired = inhouseClockDue(lobby.acceptEndsAt, Date.now());
      if (!expired) return false;
      // Timed out with pending players: they ignored the Discord ping, the
      // chime and the tab flash for the whole accept window — proven AFK,
      // dropped. Accepters go back to the front of the queue.
      const noShows = lobby.players
        .filter((p) => !p.acceptedAt)
        .sort(
          (a, b) =>
            a.queuedAt.getTime() - b.queuedAt.getTime() ||
            a.userId.localeCompare(b.userId),
        )
        .map((p) => p.user.name);
      return failReadyCheck(tx, lobby.id, {
        pendingBackdated: false,
        endReason: noShowReason(noShows),
      });
    });
    if (moved) resolved = true;
  }
  return resolved;
}

/**
 * Scrap each lobby that was abandoned in READY or IN_PROGRESS. These are the
 * only two phases with NO clock — READY_CHECK, CAPTAIN_VOTE and DRAFTING all
 * expire into a resolver — so before this they could hold a game slot
 * forever: `maybeFormLobby` forms nothing while every slot is held, and the
 * abandoned lobby's own ten players were refused the queue by joinQueue's
 * inActiveLobby guard. The whole feature was down for everyone until an admin
 * happened to visit /inhouse and press Cancel.
 *
 * Both floors (ABANDON_*_HOURS) are deliberately far past any legitimate use.
 * A READY lobby counts as being played (Start is optional), so it is scanned
 * for its result and gets the same window as a started game, measured from
 * FORMATION — not `updatedAt`, which each scan's detectedAt claim bumps, so an
 * updatedAt floor would never fire while the scan keeps looking. The manual
 * result paths have no time gate inside the window. Idempotent and safe under
 * concurrent maintenance calls.
 *
 * A game marked over (AWAITING_RESULT) holds no slot, but its result scan
 * would run on (decaying) forever, so it is given up on
 * ABANDON_AWAITING_RESULT_HOURS after its "Game over" press, by the same
 * exact-status claim.
 *
 * Unlike cancelLobby this does NOT re-queue anyone: an admin cancels a LIVE
 * lobby whose players are present and want the next game, whereas by
 * definition nobody has touched this one for hours. Re-queueing ten ghosts
 * would just park them on the pinned Discord board until the next prune (and
 * a game marked over has already let its ten go).
 */
export async function resolveAbandonedLobby(): Promise<boolean> {
  const now = Date.now();
  const staleLobbies = await prisma.inhouseLobby.findMany({
    where: {
      OR: [
        {
          status: INHOUSE_STATUS.READY,
          createdAt: {
            lt: new Date(now - INHOUSE.ABANDON_READY_HOURS * 3_600_000),
          },
        },
        {
          status: INHOUSE_STATUS.IN_PROGRESS,
          startedAt: {
            lt: new Date(now - INHOUSE.ABANDON_IN_PROGRESS_HOURS * 3_600_000),
          },
        },
        {
          status: INHOUSE_STATUS.AWAITING_RESULT,
          finishedAt: {
            lt: new Date(
              now - INHOUSE.ABANDON_AWAITING_RESULT_HOURS * 3_600_000,
            ),
          },
        },
      ],
    },
    orderBy: [{ slot: "asc" }, { id: "asc" }],
    select: { id: true, status: true },
  });
  let scrapped = false;
  for (const stale of staleLobbies) {
    // Guarded claim on the status we read: a Start / result landing between
    // the read and here must win, and two concurrent pollers must tear down
    // once.
    const claim = await prisma.inhouseLobby.updateMany({
      where: { id: stale.id, status: stale.status },
      data: {
        status: INHOUSE_STATUS.CANCELLED,
        pickTeam: null,
        pickEndsAt: null,
        endReason: abandonedReason(stale.status),
      },
    });
    if (claim.count > 0) scrapped = true;
  }
  return scrapped;
}

/**
 * Resolve each captain-selection vote once everyone has voted or the timer
 * runs out: tally the winning method, rank candidates, install the top two as
 * captains, and drop into the draft. Idempotent and safe under concurrent
 * maintenance calls.
 */
export async function resolveCaptainVote(): Promise<boolean> {
  let resolved = false;
  for (const lobbyId of await lobbyIdsIn(INHOUSE_STATUS.CAPTAIN_VOTE)) {
    const drafting = await prisma.$transaction(async (tx) => {
      const lobby = await tx.inhouseLobby.findFirst({
        where: { id: lobbyId, status: INHOUSE_STATUS.CAPTAIN_VOTE },
        include: { players: true },
      });
      if (!lobby) return false;

      // Shared with the room poll's due check (inhouse-room-due.ts).
      const allVoted = inhouseAllVoted(lobby.players);
      const expired = inhouseClockDue(lobby.voteEndsAt, Date.now());
      if (!allVoted && !expired) return false;

      const method = tallyMethod(
        lobby.players
          .map((p) => p.votedMethod)
          .filter((m): m is CaptainMethod => !!m),
      );

      const nominations = new Map<string, number>();
      for (const p of lobby.players) {
        if (p.votedNomineeId) {
          nominations.set(
            p.votedNomineeId,
            (nominations.get(p.votedNomineeId) ?? 0) + 1,
          );
        }
      }

      // Record snapshots were frozen onto the player rows at formation.
      const candidates: CaptainCandidate[] = lobby.players.map((p) => ({
        userId: p.userId,
        mmr: p.mmr,
        joinedAt: p.queuedAt,
        nominations: nominations.get(p.userId) ?? 0,
        wins: p.wins,
        winRate: p.games > 0 ? p.wins / p.games : 0,
        games: p.games,
      }));

      // The vote decides WHO captains; a coin toss decides which of the two
      // takes team 1 (Radiant, second pick) and team 2 (Dire, first pick).
      const ordered = orderCaptains(method, candidates);
      const [team1, team2] = tossCaptainSeats(
        ordered[0]?.userId,
        ordered[1]?.userId,
      );

      // Claim the transition FIRST: two concurrent resolvers both passing the
      // checks above must install captains (and start the pick clock) once.
      const transition = await tx.inhouseLobby.updateMany({
        where: { id: lobby.id, status: INHOUSE_STATUS.CAPTAIN_VOTE },
        data: {
          status: INHOUSE_STATUS.DRAFTING,
          voteEndsAt: null,
          pickTeam: INHOUSE.FIRST_PICK_TEAM,
          pickEndsAt: pickDeadline(),
        },
      });
      if (transition.count === 0) return false;

      for (const p of lobby.players) {
        const team = p.userId === team1 ? 1 : p.userId === team2 ? 2 : null;
        if (team) {
          await tx.inhouseLobbyPlayer.update({
            where: { id: p.id },
            data: { team, isCaptain: true },
          });
        }
      }
      return true;
    });
    if (drafting) resolved = true;
  }
  return resolved;
}

/** Cast (or change) your captain-selection ballot during the CAPTAIN_VOTE phase. */
export async function castVote(
  viewer: SessionUser,
  method: string,
  nomineeId?: string,
  lobbyId?: string | null,
): Promise<InhouseActionResult> {
  const m = method as CaptainMethod;
  if (m !== "MMR" && m !== "RECORD" && m !== "VOTE") {
    return { ok: false, error: "Invalid vote" };
  }
  const res = await prisma.$transaction(async (tx) => {
    const choice = await chooseActionLobby(
      tx,
      viewer,
      [INHOUSE_STATUS.CAPTAIN_VOTE],
      lobbyId,
    );
    if (choice.id === null) {
      return {
        ok: false as const,
        error: choice.ambiguous ? WHICH_GAME : "Voting isn't open",
      };
    }
    const lobby = await tx.inhouseLobby.findFirst({
      where: { id: choice.id, status: INHOUSE_STATUS.CAPTAIN_VOTE },
      include: { players: true },
    });
    if (!lobby) return { ok: false as const, error: "Voting isn't open" };
    if (!lobby.voteEndsAt || lobby.voteEndsAt.getTime() <= Date.now()) {
      return { ok: false as const, error: "Voting has closed" };
    }
    const mine = lobby.players.find((p) => p.userId === viewer.id);
    if (!mine) {
      return {
        ok: false as const,
        error: "Only players in the lobby can vote",
      };
    }
    let nominee: string | null = null;
    if (m === "VOTE") {
      if (!nomineeId)
        return { ok: false as const, error: "Pick a player to captain" };
      if (!lobby.players.some((p) => p.userId === nomineeId)) {
        return { ok: false as const, error: "That player isn't in this lobby" };
      }
      nominee = nomineeId;
    }

    // Seam: the vote clock expires (or a resolver advances the lobby) after
    // this caller validated its ballot but before the player-row write. The
    // write below must re-assert both facts on the related lobby, atomically.
    await raceHook("inhouse.castVote.beforeClaim");
    const claimed = await tx.inhouseLobbyPlayer.updateMany({
      where: {
        id: mine.id,
        lobby: {
          status: INHOUSE_STATUS.CAPTAIN_VOTE,
          voteEndsAt: { gt: new Date() },
        },
      },
      data: { votedMethod: m, votedNomineeId: nominee },
    });
    if (claimed.count === 0) {
      return { ok: false as const, error: "Voting just closed" };
    }
    return { ok: true as const };
  });
  if (res.ok) await resolveCaptainVote(); // resolve early if that was the last vote
  return res;
}

/**
 * Thrown by applyPick once it has NULLED `pickTeam` (its turn claim) but can't
 * finish the pick. It must be a throw, never a `return`: a returned value
 * RESOLVES the Prisma interactive transaction, which COMMITS it — leaving the
 * lobby DRAFTING with `pickTeam = null`, a state no resolver can move
 * (resolveStalledPick filters `pickTeam: { not: null }`, makePick bails on
 * `!lobby.pickTeam`), so the draft freezes for all ten with an expired clock
 * and only an admin cancel recovers. Throwing rolls the claim back, which is
 * what the turn-claim comment below has always promised.
 */
class PickRaceError extends Error {}

/** Assign a pool player to the team currently on the clock and advance the draft. */
async function applyPick(
  tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0],
  lobbyId: string,
  targetUserId: string,
  /** The team the CALLER authorized against, when it authorized against one. */
  expectTeam?: number | null,
  /**
   * The deadline of the turn the CALLER judged, when it judged one: the
   * auto-pick saw THAT clock run out, so it may take that turn and no other.
   */
  expectEndsAt?: Date,
): Promise<ApplyPickResult> {
  const lobby = await tx.inhouseLobby.findUnique({
    where: { id: lobbyId },
    include: { players: true },
  });
  if (!lobby || lobby.status !== INHOUSE_STATUS.DRAFTING || !lobby.pickTeam) {
    return { ok: false, error: "The draft isn't running" };
  }
  const target = lobby.players.find((p) => p.userId === targetUserId);
  if (!target) return { ok: false, error: "That player isn't in this lobby" };
  if (target.team !== null)
    return { ok: false, error: "Player already drafted" };

  const team = lobby.pickTeam;
  // makePick authorized the caller against the pickTeam ITS OWN read saw.
  // Postgres takes a fresh snapshot per statement even inside one interactive
  // transaction, so the re-read above can legitimately show a DIFFERENT team
  // (a poller's resolveStalledPick advanced the turn in between) — and the
  // guarded claim below would then happily succeed, drafting the caller's
  // choice onto the OPPOSING captain's roster. Refuse instead; the room
  // toasts it and the next ~250ms poll shows whose turn it really is.
  if (expectTeam != null && team !== expectTeam) {
    return { ok: false, error: "That pick was already made" };
  }
  const picksMade = lobby.players.filter(
    (p) => p.team !== null && !p.isCaptain,
  ).length;

  // Seam: everything above is a READ, so a rival on another connection can
  // commit here without blocking. The interleaving that matters — the turn
  // moved on with a fresh deadline while this caller was deciding — cannot be
  // produced by racing real calls (see src/lib/race-hook.ts).
  await raceHook("inhouse.applyPick.beforeTurnClaim");

  // Claim the TURN first. The per-player claim below only stops the same
  // player being taken twice; two DIFFERENT players (a captain clicking X
  // while resolveStalledPick auto-picks Y) both succeeded, so one turn
  // assigned two players and the lobby finished 6v4. Nulling pickTeam is the
  // claim: a concurrent caller's `pickTeam: team` predicate then fails, and a
  // rollback restores it. The real next turn is written at the end.
  //
  // `pickEndsAt` is in the predicate because `pickTeam` ALONE is not unique to
  // a turn: the snake pattern (2,1,1,2,2,1,1,2) repeats a team across
  // consecutive picks, so at a pair boundary a loser that blocked on the
  // winner's row lock re-evaluates after the commit, sees the SAME pickTeam
  // the winner just re-wrote, and claims a turn that was never its own. The
  // winner always stamps a fresh pickDeadline() when it advances, so the
  // deadline is what actually identifies the turn.
  //
  // Whose deadline: the caller's, when it judged one. resolveStalledPick
  // judged the clock expired on ITS OWN read, and the re-read above is a fresh
  // snapshot, so a captain's pick landing in between shows the NEXT turn here
  // (the other team's, or the same team's pair pick) with a full clock.
  // Claiming the re-read's deadline would auto-pick for a captain whose clock
  // never ran out. makePick judged a team, not a clock, so it takes the turn
  // the re-read shows (the team check above keeps that turn the caller's).
  const turnEndsAt = expectEndsAt ?? lobby.pickEndsAt;
  const turn = await tx.inhouseLobby.updateMany({
    where: {
      id: lobbyId,
      status: INHOUSE_STATUS.DRAFTING,
      pickTeam: team,
      pickEndsAt: turnEndsAt,
    },
    data: { pickTeam: null },
  });
  if (turn.count === 0) {
    return { ok: false, error: "That pick was already made" };
  }

  // Claim the pick atomically — a captain's double-click or an admin racing
  // them must consume ONE turn, not two (a plain read-then-write pair loses
  // that race silently under Postgres read-committed).
  // Seam: a rival drafting THIS target between the read and the claim. Safe —
  // the only row this transaction has written is the lobby, and the rival
  // touches a player row.
  await raceHook("inhouse.applyPick.beforePlayerClaim");
  const claim = await tx.inhouseLobbyPlayer.updateMany({
    where: { id: target.id, team: null },
    data: { team, pickIndex: picksMade },
  });
  // Past the turn claim: THROW so the nulled pickTeam rolls back (see
  // PickRaceError) — a return here would commit the frozen draft.
  if (claim.count === 0) throw new PickRaceError("Player already drafted");

  let team1Picks =
    lobby.players.filter((p) => p.team === 1 && !p.isCaptain).length +
    (team === 1 ? 1 : 0);
  let team2Picks =
    lobby.players.filter((p) => p.team === 2 && !p.isCaptain).length +
    (team === 2 ? 1 : 0);
  let next = nextPickTeam(team1Picks, team2Picks);

  // Last-pick auto-assign: with one pool player left there's nothing to
  // decide — assign them instantly instead of running a 60s clock for a
  // foregone conclusion.
  const remaining = lobby.players.filter(
    (p) => p.team === null && p.id !== target.id,
  );
  if (next !== null && remaining.length === 1) {
    // Seam: the last pool player taken by a rival between the read and here.
    await raceHook("inhouse.applyPick.beforeLastAssign");
    const lastClaim = await tx.inhouseLobbyPlayer.updateMany({
      where: { id: remaining[0].id, team: null },
      data: { team: next, pickIndex: picksMade + 1 },
    });
    if (lastClaim.count > 0) {
      if (next === 1) team1Picks += 1;
      else team2Picks += 1;
      next = nextPickTeam(team1Picks, team2Picks);
    }
  }

  // Re-assert DRAFTING on the way out. Unlike every other claim in this file
  // this one CANNOT currently be falsified, and the reason is worth writing
  // down rather than rediscovering: the turn claim above UPDATEd this same row,
  // so the transaction holds its row lock until commit and an admin cancel
  // landing "mid-pick" does not land at all — it blocks, then re-evaluates its
  // own guard against the committed result. That makes deleting this predicate
  // an EQUIVALENT MUTANT (mutation-guard.mjs lists it as one, with no test able
  // to kill it) rather than an untested gap. It stays because it is the
  // property we want enforced at the write if the turn claim is ever moved,
  // narrowed or removed — and the lock itself is pinned by
  // "the DRAFTING re-assert cannot be falsified" in inhouse.itest.ts, which
  // fails the moment that stops being true.
  await raceHook("inhouse.applyPick.beforeAdvance");
  const advanced = await tx.inhouseLobby.updateMany({
    where: { id: lobby.id, status: INHOUSE_STATUS.DRAFTING },
    data:
      next === null
        ? // Draft complete: teams lock and the lobby waits for Start. The
          // other writer of this transition is restoreLostPickTurn.
          { status: INHOUSE_STATUS.READY, pickTeam: null, pickEndsAt: null }
        : { pickTeam: next, pickEndsAt: pickDeadline() },
  });
  if (advanced.count === 0) {
    // Also past the turn claim — throw, don't return (see PickRaceError).
    throw new PickRaceError("That lobby is no longer drafting");
  }
  return { ok: true, locked: next === null };
}

/**
 * applyPick's answer: a pick that landed also says whether it was the draft's
 * last (`locked`: the lobby is READY once the transaction commits), so its
 * caller can ask the lobby bot for the game's lobby after the commit.
 */
type ApplyPickResult =
  | { ok: true; locked: boolean }
  | { ok: false; error: string };

/**
 * A draft just locked its teams (the commit is in): ask the lobby bot for the
 * game's Dota lobby, after the response, so nobody waits on a captain's
 * "Create Dota lobby" (createInhouseBotLobby says what it will and won't do).
 * Best-effort: the button is still on the card. A no-op with no bot
 * configured, before any read.
 */
async function requestBotLobbyAfterLock(lobbyId: string): Promise<void> {
  await runAfterResponse(() => createInhouseBotLobby(lobbyId));
}

/**
 * Belt-and-braces: put a DRAFTING lobby that somehow lost its `pickTeam` back
 * on the clock. `pickTeam` is nulled for a few statements as applyPick's turn
 * claim, so any path that commits between the claim and the advance strands
 * the draft in a state NOTHING can move — resolveStalledPick filters
 * `pickTeam: { not: null }` and makePick bails on `!lobby.pickTeam`, so all
 * ten watch a dead clock until an admin cancels. applyPick now throws (see
 * PickRaceError) so the claim rolls back instead, but the recovery is cheap
 * and the failure mode is severe enough to be worth making unreachable rather
 * than merely fixed: `nextPickTeam` is pure and the rosters are the source of
 * truth, so the correct turn can always be recomputed. Idempotent.
 */
async function restoreLostPickTurn(): Promise<boolean> {
  const lostTurns = await prisma.inhouseLobby.findMany({
    where: { status: INHOUSE_STATUS.DRAFTING, pickTeam: null },
    orderBy: [{ slot: "asc" }, { id: "asc" }],
    include: { players: true },
  });
  let restored = false;
  for (const lobby of lostTurns) {
    // Seam: another poller restoring the same lost turn first. Not inside a
    // transaction, so nothing is locked.
    await raceHook("inhouse.restoreLostPickTurn.beforeClaim");
    const next = nextPickTeam(
      lobby.players.filter((p) => p.team === 1 && !p.isCaptain).length,
      lobby.players.filter((p) => p.team === 2 && !p.isCaptain).length,
    );
    const claim = await prisma.inhouseLobby.updateMany({
      // Guarded on the null we read, so a real in-flight turn claim (which
      // holds the null for only a few statements) can never be overwritten.
      where: { id: lobby.id, status: INHOUSE_STATUS.DRAFTING, pickTeam: null },
      data:
        next === null
          ? // Every seat is filled, so the draft is over: the same DRAFTING →
            // READY transition applyPick's advance writes. `pickTeam` is
            // already null (the WHERE asserts it).
            { status: INHOUSE_STATUS.READY, pickEndsAt: null }
          : { pickTeam: next, pickEndsAt: pickDeadline() },
    });
    if (claim.count > 0) {
      restored = true;
      // The recovery finished the draft: the same lock applyPick's advance
      // writes, so the same request for the game's lobby.
      if (next === null) await requestBotLobbyAfterLock(lobby.id);
    }
  }
  return restored;
}

/**
 * If a captain lets their pick clock run out, auto-draft the top remaining
 * player for them so the lobby never stalls — in every draft whose clock ran
 * out. Idempotent and safe under concurrent maintenance calls.
 */
export async function resolveStalledPick(): Promise<boolean> {
  await restoreLostPickTurn();
  let picked = false;
  const drafts = await lobbyIdsIn(INHOUSE_STATUS.DRAFTING, {
    pickTeam: { not: null },
  });
  for (const lobbyId of drafts) {
    try {
      const ok = await prisma.$transaction(async (tx) => {
        const lobby = await tx.inhouseLobby.findFirst({
          where: {
            id: lobbyId,
            status: INHOUSE_STATUS.DRAFTING,
            pickTeam: { not: null },
          },
          include: { players: true },
        });
        // Shared with the room poll's due check (inhouse-room-due.ts).
        if (
          !lobby ||
          !lobby.pickEndsAt ||
          !inhouseClockDue(lobby.pickEndsAt, Date.now())
        ) {
          return false;
        }
        const pool = inhouseDraftPool(lobby.players).sort(
          (a, b) =>
            b.mmr - a.mmr ||
            a.queuedAt.getTime() - b.queuedAt.getTime() ||
            a.userId.localeCompare(b.userId),
        );
        if (pool.length === 0) return false;
        // Seam: the clock was judged expired on the read above and nothing is
        // written yet, so a rival on another connection commits here without
        // blocking. The rival that matters is the captain's own pick landing
        // as the clock runs out: it hands the next turn a fresh clock.
        await raceHook("inhouse.resolveStalledPick.beforeApply");
        // Pass the turn judged expired, its team AND its deadline: applyPick
        // re-reads the lobby, and that read may already show the next turn.
        const r = await applyPick(
          tx,
          lobby.id,
          pool[0].userId,
          lobby.pickTeam,
          lobby.pickEndsAt,
        );
        return r.ok ? r : false;
      });
      if (ok) {
        picked = true;
        // The auto-pick was the draft's last: after its commit, ask the bot
        // for the game's lobby.
        if (ok.locked) await requestBotLobbyAfterLock(lobbyId);
      }
    } catch (e) {
      // The catch MUST be outside the transaction callback so the throw
      // actually rolls the turn claim back. Losing the race is the normal
      // outcome when ten pollers hit an expired clock at once — the winner's
      // pick stands.
      if (!(e instanceof PickRaceError)) throw e;
    }
  }
  return picked;
}

/** A captain (or admin, on their behalf) drafts a player from the pool. */
export async function makePick(
  viewer: SessionUser,
  targetUserId: string,
  lobbyId?: string | null,
): Promise<InhouseActionResult> {
  await resolveStalledPick();
  try {
    // The game whose teams this pick locked, if it was the draft's last.
    let lockedLobbyId: string | null = null;
    const result = await prisma.$transaction(async (tx) => {
      const choice = await chooseActionLobby(
        tx,
        viewer,
        [INHOUSE_STATUS.DRAFTING],
        lobbyId,
      );
      if (choice.id === null) {
        return {
          ok: false as const,
          error: choice.ambiguous ? WHICH_GAME : "The draft isn't running",
        };
      }
      const lobby = await tx.inhouseLobby.findFirst({
        where: { id: choice.id, status: INHOUSE_STATUS.DRAFTING },
        include: { players: true },
      });
      if (!lobby || !lobby.pickTeam) {
        return { ok: false as const, error: "The draft isn't running" };
      }
      const isAdmin = viewer.role === "ADMIN";
      const captainOnClock = lobby.players.find(
        (p) => p.team === lobby.pickTeam && p.isCaptain,
      );
      if (!isAdmin && captainOnClock?.userId !== viewer.id) {
        return { ok: false as const, error: "It's not your turn to pick" };
      }
      // Pass the team we just authorized against: applyPick re-reads the lobby
      // and must refuse if the turn moved on underneath us.
      const picked = await applyPick(
        tx,
        lobby.id,
        targetUserId,
        lobby.pickTeam,
      );
      if (!picked.ok) return picked;
      if (picked.locked) lockedLobbyId = lobby.id;
      return { ok: true as const };
    });
    // After the commit, never inside it: the teams are locked, so the bot
    // is asked for the game's lobby once the response is on its way.
    if (lockedLobbyId) await requestBotLobbyAfterLock(lockedLobbyId);
    return result;
  } catch (e) {
    // Outside the callback on purpose (see resolveStalledPick).
    if (e instanceof PickRaceError) {
      return { ok: false as const, error: e.message };
    }
    throw e;
  }
}

/**
 * What a queue join knows about a player's MMR before anything is typed: the
 * inhouse MMR an admin set (null = none), the newest league signup's MMR
 * (0 = none) and the medal. joinQueue resolves its number from these, and
 * /inhouse reads the same three to decide whether to offer Join at all
 * (inhouseJoinRefusalBeforeTyping) and whether to ask for an MMR, so the page
 * never offers a join the server refuses. The smurf check's facts ride along
 * (smurf-check.ts): its findings from the stored snapshot, and, only when
 * it finds something, whether they have finished an inhouse yet.
 */
export async function loadInhouseJoinFacts(userId: string): Promise<{
  adminMmr: number | null;
  /** The MMR an admin approved them at (either reason), or null. */
  approvedMmr: number | null;
  /** That approval lets a medal over the line in (approvalCoversMedal). */
  coversMedal: boolean;
  signupMmr: number;
  rankTier: number | null;
  smurfSignals: SmurfSignal[];
  playedInhouse: boolean;
}> {
  // MMR drives captain selection, auto-pick order, and the balance meter — so
  // prefer the trusted numbers over the free-typed client value: an admin's
  // inhouse MMR for the player, then their registration (which admins see and
  // the season cap gates). The typed value only seeds players with neither; a
  // blank re-join ("Run it back") falls back to their last lobby's snapshot
  // instead of silently resetting them to unknown.
  const [reg, user] = await Promise.all([
    prisma.registration.findFirst({
      where: { userId, mmr: { gt: 0 } },
      orderBy: { createdAt: "desc" },
      select: { mmr: true },
    }),
    prisma.user.findUnique({
      where: { id: userId },
      select: {
        rankTier: true,
        inhouseMmr: true,
        pubStats: true,
        medalApproval: { select: { status: true, mmr: true, reason: true } },
      },
    }),
  ]);
  const smurfSignals = smurfSignalsFromStored(user?.pubStats, user?.rankTier);
  // Asked only when the check finds something (rarely), so an ordinary
  // join or page view pays nothing for it.
  const playedInhouse =
    smurfSignals.length === 0 || (await hasFinishedInhouse(userId));
  return {
    adminMmr: adminInhouseMmr(user?.inhouseMmr),
    approvedMmr: approvedMedalMmr(user?.medalApproval),
    coversMedal: approvalCoversMedal(user?.medalApproval),
    signupMmr: reg?.mmr ?? 0,
    rankTier: user?.rankTier ?? null,
    smurfSignals,
    playedInhouse,
  };
}

/** They have finished an inhouse game, 5v5 or 1v1: the smurf check is for
 *  a player's first one (smurfRefusesInhouse). */
export async function hasFinishedInhouse(userId: string): Promise<boolean> {
  const [lobby, duel] = await Promise.all([
    prisma.inhouseLobbyPlayer.findFirst({
      where: { userId, lobby: { status: INHOUSE_STATUS.COMPLETED } },
      select: { id: true },
    }),
    prisma.inhouseDuel.findFirst({
      where: {
        status: INHOUSE_DUEL_STATUS.COMPLETED,
        OR: [{ radiantUserId: userId }, { direUserId: userId }],
      },
      select: { id: true },
    }),
  ]);
  return !!lobby || !!duel;
}

/** Add the current user to the inhouse queue (or refresh their seed MMR). */
export async function joinQueue(
  viewer: SessionUser,
  mmr: number,
  /**
   * The positions picked beside the Join button, saved before the join so it
   * never loses them (a refused join saves nothing). Omitted (auto-join, "Run
   * it back", an API caller): the stored choice stands.
   */
  roles?: unknown,
): Promise<InhouseActionResult> {
  // An admin's inhouse ban comes first: refused before anything is written,
  // the positions too. The transaction below judges it again, at the write.
  const banned = await inhouseBanRefusalFor(prisma, viewer.id);
  if (banned) return { ok: false, error: banned };
  const {
    adminMmr,
    approvedMmr,
    coversMedal,
    signupMmr,
    rankTier,
    smurfSignals,
    playedInhouse,
  } = await loadInhouseJoinFacts(viewer.id);
  // A fixed MMR is used as it stands (inhouseFixedMmr): an admin's inhouse
  // MMR for the player (their call, the escape hatch for a smurf or a stale
  // medal), else the registration MMR, which is league-approved as-is —
  // clamped against the medal at its own save, or deliberately set by an
  // admin override, which this path must not silently undo. Only
  // SELF-reported numbers get the medal check: the free-typed value and the
  // old lobby snapshot (which may predate medal validation). A blank-but-
  // medaled player seeds at the medal floor instead of unknown.
  // An admin's approval over the medal limit (medal-approval.ts) is a fixed
  // number too, and lets the player past the cap below; the transaction
  // re-reads it.
  const fixed = inhouseFixedMmr({ adminMmr, approvedMmr, signupMmr });
  let claimed: number;
  let source: InhouseMmrSource;
  if (fixed) {
    claimed = fixed.mmr;
    source = fixed.source;
  } else {
    claimed = Number.isFinite(mmr) ? Math.max(0, Math.floor(mmr)) : 0;
    source = "typed";
    if (claimed === 0) {
      const last = await prisma.inhouseLobbyPlayer.findFirst({
        where: { userId: viewer.id, mmr: { gt: 0 } },
        orderBy: { createdAt: "desc" },
        select: { mmr: true },
      });
      if (last) {
        claimed = last.mmr;
        source = "last-game";
      }
    }
  }
  // The MMR cap (Tim, 2026-10-11): no Divine 3+ medal and nothing over the
  // league's ceiling, judged on the number as it came, before the clamp
  // below can only lower it. Refused before anything is written.
  // Then the smurf check, for a player's first inhouse (smurf-check.ts).
  const refusal = inhouseJoinRefusal({
    mmr: claimed,
    source,
    rankTier,
    approved: coversMedal,
    smurf: {
      signals: smurfSignals,
      playedInhouse,
      approved: approvedMmr !== null,
      adminMmr,
    },
  });
  if (refusal) return { ok: false, error: refusal };
  const safeMmr = fixed ? claimed : clampMmrToRank(claimed, rankTier).mmr;
  if (roles !== undefined) {
    const saved = await setInhouseRoles(viewer, roles);
    if (!saved.ok) return saved;
  }

  // Counted BEFORE the join so the Discord milestone check below sees the
  // crossing (this join is the one that may push the count over the line).
  const presentBefore = await prisma.inhouseQueueEntry.count({
    where: { lastSeenAt: { gte: queuePresentCutoff(Date.now()) } },
  });

  // Guard + upsert at SERIALIZABLE, matching maybeFormLobby. A plain
  // transaction reads at read-committed on Postgres, so the findFirst below
  // locks nothing: a concurrent poll forming a lobby could insert this
  // player's InhouseLobbyPlayer row between the check and the upsert, leaving
  // them rostered in the live lobby AND queued for the next one. Serializable
  // makes the two conflict, and the loser aborts with P2034.
  await raceHook("inhouse.joinQueue.beforeWrite");
  let joined: boolean | null = null;
  // Set when the transaction found a ban the read above missed, or a medal
  // approval that changed since it.
  let refusedAtWrite = null as string | null;
  for (let attempt = 0; attempt < QUEUE_WRITE_RETRY_ATTEMPTS; attempt += 1) {
    try {
      joined = await prisma.$transaction(
        async (tx) => {
          // A ban made since the read above. banInhousePlayer runs
          // Serializable and reads this queue, so a ban and a join that
          // cross abort one, and the retry reads the other's commit.
          // Nothing is written yet, so the refusal may return.
          refusedAtWrite = await inhouseBanRefusalFor(tx, viewer.id);
          if (refusedAtWrite) return false;
          // The medal approval the join judged, still the one standing: one
          // an admin removed since would queue a player over the cap nobody
          // let in. Nothing is written yet, so the refusal may return.
          const approval = await tx.medalApproval.findUnique({
            where: { userId: viewer.id },
            select: { status: true, mmr: true, reason: true },
          });
          const standing = approvalStanding(approval);
          if (standing.mmr !== approvedMmr || standing.coversMedal !== coversMedal) {
            refusedAtWrite = MEDAL_APPROVAL_CHANGED_JOIN;
            return false;
          }
          // An admin's inhouse MMR as it stands now, so one saved since the
          // read above still lands (saveInhouseRating). That save also
          // rewrites a queued row's MMR, but finds no row for a first join
          // that is still on its way in. Both run Serializable and each
          // reads what the other writes, so a crossing pair aborts one and
          // the retry sees the other's commit. Cleared since the read: the
          // number judged above stands, as for a join just before the clear.
          const current = await tx.user.findUnique({
            where: { id: viewer.id },
            select: { inhouseMmr: true },
          });
          const queueMmr = adminInhouseMmr(current?.inhouseMmr) ?? safeMmr;
          const inActiveLobby = await tx.inhouseLobbyPlayer.findFirst({
            where: {
              userId: viewer.id,
              lobby: { status: { in: INHOUSE_ACTIVE_STATUSES } },
            },
            select: { id: true },
          });
          if (inActiveLobby) return false;
          const now = Date.now();
          const expired = await expireStaticQueue(tx, now);
          const queued = await tx.inhouseQueueEntry.findUnique({
            where: { userId: viewer.id },
            select: { id: true },
          });
          const idleExpiresAt = queueIdleDeadline(now);
          if (expired.count > 0 || !queued) {
            // Shared rows first, then this user's row: concurrent distinct
            // joins take locks in the same order instead of cross-locking.
            await refreshQueueIdleDeadline(tx, now);
          }
          await tx.inhouseQueueEntry.upsert({
            where: { userId: viewer.id },
            create: { userId: viewer.id, mmr: queueMmr, idleExpiresAt },
            // A duplicate request is presence, not a composition change. Keep
            // both the original queue position and shared idle deadline.
            update: { mmr: queueMmr, lastSeenAt: new Date(now) },
          });
          return true;
        },
        { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
      );
      break;
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (
        (code === "P2034" || code === "P2002") &&
        attempt + 1 < QUEUE_WRITE_RETRY_ATTEMPTS
      ) {
        // Queue-wide deadline writes intentionally serialize semantic changes.
        // A jittered backoff lets the winner commit before this request
        // re-reads the active-lobby guard and current queue composition, and
        // spreads the losers out: a fixed delay retried them in step, one
        // winner per round, so a ninth simultaneous join ran out of tries.
        await waitBeforeSerializableRetry(attempt + 1);
        continue;
      }
      if (code !== "P2034" && code !== "P2002") throw error;
    }
  }
  if (joined === null) {
    // A final fresh read distinguishes the original formation race from
    // ordinary queue contention instead of falsely calling both a live game.
    const [inActiveLobby, inQueue] = await Promise.all([
      prisma.inhouseLobbyPlayer.findFirst({
        where: {
          userId: viewer.id,
          lobby: { status: { in: INHOUSE_ACTIVE_STATUSES } },
        },
        select: { id: true },
      }),
      prisma.inhouseQueueEntry.findUnique({
        where: { userId: viewer.id },
        select: { id: true },
      }),
    ]);
    if (inActiveLobby) {
      return { ok: false, error: "You're already in a live inhouse" };
    }
    if (!inQueue) {
      return { ok: false, error: "The queue changed — please try joining again" };
    }
    joined = true;
  }
  if (!joined && refusedAtWrite) return { ok: false, error: refusedAtWrite };
  if (!joined) {
    return { ok: false, error: "You're already in a live inhouse" };
  }
  // Rule P: the join committed. Publish before forming (which publishes its
  // own lobby) and before the milestone ping below.
  await publishInhouseRoomChange();
  const formed = await maybeFormLobby();

  // "Almost there" Discord ping: only when THIS join crosses the milestone
  // upward (so hovering at the threshold stays quiet), never on the join that
  // formed a lobby (that gets its own announcement), and at most once per
  // throttle window so leave/rejoin churn can't spam the channel. The claim
  // decides here; the post goes after the response, like the match-found
  // ping (maybeFormLobby), so the joiner's controls never wait on Discord.
  if (!formed) {
    const milestone = INHOUSE.QUEUE_PING_AT;
    const presentAfter = await prisma.inhouseQueueEntry.count({
      where: { lastSeenAt: { gte: queuePresentCutoff(Date.now()) } },
    });
    if (
      presentBefore < milestone &&
      presentAfter >= milestone &&
      (await claimQueuePingThrottle(Date.now()))
    ) {
      await runAfterResponse(async () => {
        const roleId = await getInhousePingRoleId();
        await sendInhouseDiscordMessage(
          inhouseQueueMessage(presentAfter, INHOUSE.LOBBY_SIZE, roleId),
          { roles: roleId ? [roleId] : [] },
        );
      });
    }
  }
  return { ok: true };
}

/**
 * Atomic spam throttle for the queue ping. Delegates to settings.claimThrottle
 * — this function was a byte-for-byte semantic copy of it (same
 * update-where-stale → findUnique → create-catch-P2002 sequence, same
 * staleness math; the canonical ordering rationale lives on claimThrottle).
 * Exactly one of two concurrent milestone-crossing joins wins.
 */
async function claimQueuePingThrottle(nowMs: number): Promise<boolean> {
  return claimThrottle(
    SETTING_KEYS.INHOUSE_QUEUE_PING_AT,
    INHOUSE.QUEUE_PING_MIN_MINUTES * 60,
    nowMs,
  );
}

/**
 * Refresh availability without renewing the shared idle deadline or requiring
 * a browser tab to stay foregrounded. The conditional update only writes
 * once per QUEUE_HEARTBEAT_SECONDS, so pollers don't hammer the DB. Returns
 * how many rows it wrote (0 or 1): the WHERE is the only enforcement point.
 */
export async function touchQueueHeartbeat(viewerId: string): Promise<number> {
  const staleBefore = new Date(
    Date.now() - INHOUSE.QUEUE_HEARTBEAT_SECONDS * 1000,
  );
  const touched = await prisma.inhouseQueueEntry.updateMany({
    where: { userId: viewerId, lastSeenAt: { lt: staleBefore } },
    data: { lastSeenAt: new Date() },
  });
  return touched.count;
}

/** Remove the current user from the queue. No-op if they're not queued. */
export async function leaveQueue(
  viewer: SessionUser,
): Promise<InhouseActionResult> {
  await prisma.$transaction(async (tx) => {
    const now = Date.now();
    const expired = await expireStaticQueue(tx, now);
    const queued = await tx.inhouseQueueEntry.findUnique({
      where: { userId: viewer.id },
      select: { id: true },
    });
    if (expired.count > 0 || queued) {
      // Take the shared queue locks before deleting the caller's row. Two
      // simultaneous leaves then serialize instead of cross-locking A and B.
      await refreshQueueIdleDeadline(tx, now);
    }
    await tx.inhouseQueueEntry.deleteMany({
      where: { userId: viewer.id },
    });
  });
  return { ok: true };
}

/**
 * Take one player's row out of the 5v5 queue inside the caller's
 * transaction, as a leave does: the shared locks and idle deadline first,
 * then `deleteMany` and its count, so a rival that took the row first (their
 * own leave, a formation) makes this a quiet false, never a crash. The
 * admin's removal and an inhouse ban (banInhousePlayer) both use it.
 */
export async function dropFromQueue(tx: Tx, userId: string): Promise<boolean> {
  const now = Date.now();
  const expired = await expireStaticQueue(tx, now);
  const queued = await tx.inhouseQueueEntry.findUnique({
    where: { userId },
    select: { id: true },
  });
  if (expired.count > 0 || queued) {
    // A composition change, like any leave: the shared rows first. Should
    // a rival take the row before the delete, the deadline it refreshed is
    // the one that rival's own change sets anyway.
    await refreshQueueIdleDeadline(tx, now);
  }
  const deleted = await tx.inhouseQueueEntry.deleteMany({ where: { userId } });
  return deleted.count > 0;
}

/**
 * Admin: take one player out of the queue (Tim, 2026-10-12): someone over
 * the MMR cap who queued before it, a no-show holding a spot, a smurf with no
 * medal. It is the leave the player could make, made for them: the same
 * shared locks first and the same `deleteMany`, so it loses quietly to their
 * own leave or to the formation that took them into a game, never crashing
 * on a row a rival removed. Not a ban: they can join again, under the cap.
 * Logged only when it removed someone.
 */
export async function removeFromQueue(
  viewer: SessionUser,
  userId: string,
): Promise<InhouseActionResult> {
  if (viewer.role !== "ADMIN") return { ok: false, error: "Admins only" };
  if (!userId) return { ok: false, error: "Choose a player to remove" };
  const removed = await prisma.$transaction(async (tx) => {
    const queued = await tx.inhouseQueueEntry.findUnique({
      where: { userId },
      select: { user: { select: { name: true } } },
    });
    return (await dropFromQueue(tx, userId))
      ? (queued?.user.name ?? "A player")
      : null;
  });
  if (removed === null) {
    return {
      ok: false,
      error: "They're not in the queue any more: they left, or a game took them.",
    };
  }
  await logAdminAction({
    action: "removeFromQueue",
    summary: `Removed ${removed} from the inhouse queue`,
  });
  return { ok: true };
}

/**
 * OPTIONAL: mark the game as started once teams are set. It starts the room's
 * game clock and shows the game as live on the Discord board; nothing depends
 * on it any more — the result scan and "Record by match ID" run from READY
 * too, so a group that goes straight into Dota is recorded all the same.
 */
export async function startGame(
  viewer: SessionUser,
  lobbyId?: string | null,
): Promise<InhouseActionResult> {
  return prisma.$transaction(async (tx) => {
    const choice = await chooseActionLobby(
      tx,
      viewer,
      [INHOUSE_STATUS.READY],
      lobbyId,
    );
    if (choice.id === null) {
      return {
        ok: false as const,
        error: choice.ambiguous ? WHICH_GAME : "No lobby is ready to start",
      };
    }
    const lobby = await tx.inhouseLobby.findFirst({
      where: { id: choice.id, status: INHOUSE_STATUS.READY },
      include: { players: true },
    });
    if (!lobby)
      return { ok: false as const, error: "No lobby is ready to start" };
    const isMember = lobby.players.some((p) => p.userId === viewer.id);
    if (!isMember && viewer.role !== "ADMIN") {
      return {
        ok: false as const,
        error: "Only players in the lobby can start it",
      };
    }
    // Guarded claim, not a write-by-id: an admin cancel committing between the
    // read above and this write would be silently reverted, putting ten
    // players in a live lobby AND back in the queue (cancelLobby re-queues
    // them).
    const started = await tx.inhouseLobby.updateMany({
      where: { id: lobby.id, status: INHOUSE_STATUS.READY },
      data: {
        status: INHOUSE_STATUS.IN_PROGRESS,
        startedById: viewer.id,
        startedAt: new Date(),
      },
    });
    if (started.count === 0) {
      // A READY lobby can now also close on its result, so the rival that won
      // is not necessarily a cancel.
      return {
        ok: false as const,
        error: "That game just finished or was cancelled",
      };
    }
    return { ok: true as const };
  });
}

const NO_GAME_TO_FINISH = "There's no game being played to mark over";

/**
 * "Game over": the game is over in Dota, so its ten can queue again now
 * instead of waiting the 10 to 30 minutes OpenDota takes to publish it. Moves
 * a game being played (READY or IN_PROGRESS) to AWAITING_RESULT, which holds
 * no game slot and no players: joinQueue, formation and the slot index all
 * treat it as over, so ten queued players start the next game at once. The
 * result scan keeps looking (INHOUSE_RESULT_STATUSES), held to matches that
 * started before its players' next game formed (nextGameCeilingSeconds), and
 * gives up after ABANDON_AWAITING_RESULT_HOURS.
 *
 * Any of the ten or an admin may press it, and only once the result scan's
 * window has opened (inhouseGameOverOpen, the room's own rule): before that
 * the game can't be over, and a press would hand its slot, voice channels and
 * hand-hosted lobby name to the next game mid-setup. Refused while the lobby
 * bot holds this game's Dota lobby unlaunched: it answers BUSY to every other
 * game until it is started or released, and once the game leaves the room
 * nobody but an admin could release it.
 *
 * `requeue` queues the presser in the same press, with their own join after
 * the claim (their stored MMR and roles), which also forms the next game when
 * ten are waiting. Without it, the freed slot is offered to the queue here.
 */
export async function finishGame(
  viewer: SessionUser,
  lobbyId?: string | null,
  { requeue = false }: { requeue?: boolean } = {},
): Promise<InhouseActionResult> {
  const choice = await chooseActionLobby(
    prisma,
    viewer,
    INHOUSE_PLAYING_STATUSES,
    lobbyId,
  );
  if (choice.id === null) {
    return {
      ok: false,
      error: choice.ambiguous ? WHICH_GAME : NO_GAME_TO_FINISH,
    };
  }
  const lobby = await prisma.inhouseLobby.findFirst({
    where: { id: choice.id, status: { in: INHOUSE_PLAYING_STATUSES } },
    include: { players: { include: { user: true } } },
  });
  if (!lobby) {
    // The game the room showed is already over: someone else pressed first
    // (or its result landed). Same answer as losing the claim below: the game
    // is over either way, so a player who asked to queue again still does.
    const over =
      lobbyId &&
      (await prisma.inhouseLobby.findFirst({
        where: {
          id: lobbyId,
          status: {
            in: [
              INHOUSE_STATUS.AWAITING_RESULT,
              INHOUSE_STATUS.COMPLETED,
              INHOUSE_STATUS.CANCELLED,
            ],
          },
          players: { some: { userId: viewer.id } },
        },
        select: { status: true },
      }));
    if (!over) return { ok: false, error: NO_GAME_TO_FINISH };
    if (requeue) return joinQueue(viewer, 0);
    return over.status === INHOUSE_STATUS.CANCELLED
      ? { ok: false, error: "That game was cancelled" }
      : { ok: true };
  }
  const isMember = lobby.players.some((p) => p.userId === viewer.id);
  if (!isMember && viewer.role !== "ADMIN") {
    return { ok: false, error: "Only players in the game can mark it over" };
  }
  const now = Date.now();
  const opensAtMs =
    inhouseDetectWindow({
      status: lobby.status,
      createdAtMs: lobby.createdAt.getTime(),
      startedAtMs: lobby.startedAt?.getTime() ?? null,
    })?.opensAtMs ?? null;
  if (!inhouseGameOverOpen(lobby.status, opensAtMs, now)) {
    const minutes =
      opensAtMs == null
        ? null
        : Math.max(1, Math.ceil((opensAtMs - now) / 60_000));
    return {
      ok: false,
      error: minutes
        ? `Too early to mark this game over: try again in ${minutes} min.`
        : NO_GAME_TO_FINISH,
    };
  }
  const botStatus = await inhouseBotGameStatus(lobby);
  const botRefusal = botGameOverRefusal(botStatus);
  if (botRefusal) return { ok: false, error: botRefusal };
  // A player's press on a game the bot launched asks Dota first (Tim's call,
  // 2026-11-01): presses made mid-game freed the ten while they still played.
  // A winner or a not-scored end goes ahead; no result yet refuses, and the
  // room asks again while it waits (gameOverWaitStep), so a press made as the
  // game ended lands once Dota posts the result. An admin outside the game
  // marks it over as before, and an unknown answer never blocks.
  if (isMember && gameOverAsksDota(botStatus)) {
    const refusal = gameOverCheckRefusal(
      await checkInhouseBotGame(lobby),
      inhouseLobbyCode(lobby.id),
    );
    if (refusal) return { ok: false, error: refusal, waitingForDota: true };
  }
  // Seam: a result, an admin cancel or the abandon sweep landing between the
  // read above and the claim — the claim must lose to each of them.
  await raceHook("inhouse.finishGame.beforeClaim");
  // Hoisted so the claim's data stays a flat literal (scripts/mutation-guard).
  const finishedAt = new Date(now);
  const finished = await prisma.inhouseLobby.updateMany({
    where: { id: lobby.id, status: { in: INHOUSE_PLAYING_STATUSES } },
    data: { status: INHOUSE_STATUS.AWAITING_RESULT, finishedAt },
  });
  if (finished.count === 0) {
    // A rival moved it first: a result, another "Game over", an admin cancel
    // (which requeued all ten) or the abandon sweep (which requeued nobody).
    // The game is over either way, so a player who asked to queue again does
    // (a repeat join keeps their place); without that, say it was cancelled.
    const current = await prisma.inhouseLobby.findUnique({
      where: { id: lobby.id },
      select: { status: true },
    });
    if (current?.status === INHOUSE_STATUS.CANCELLED && !(requeue && isMember)) {
      return { ok: false, error: "That game was cancelled" };
    }
  } else {
    // The bot may still be attached to this game's Dota lobby (a started
    // job waits for Dota's postgame): let it go, without waiting on it.
    releaseInhouseBotAfterClose(lobby.id);
  }
  if (requeue && isMember) return joinQueue(viewer, 0);
  await maybeFormLobby();
  return { ok: true };
}

/**
 * The lobby bot saw this game running ("started"): a READY game becomes
 * IN_PROGRESS, stamping `startedAt`, as if someone pressed Start. Called by
 * the bot panel's read (/api/dota-lobby) and by the result scan's own bot
 * read, so a bot game is marked started without a visible tab. Guarded on
 * READY: a game cancelled, finished or already started meanwhile is left
 * alone, so a late reply never resurrects it. Publishes the room and wakes
 * the automation gate (the abandon floor now runs from `startedAt`) only when
 * it moved the game. Returns whether it did.
 */
export async function markInhouseGameStartedFromBot(
  lobbyId: string,
): Promise<boolean> {
  const started = await prisma.inhouseLobby.updateMany({
    where: { id: lobbyId, status: INHOUSE_STATUS.READY },
    data: { status: INHOUSE_STATUS.IN_PROGRESS, startedAt: new Date() },
  });
  if (started.count === 0) return false;
  // Rule P: the room shows the game started.
  await publishInhouseRoomChange();
  invalidateAutomationGateBestEffort();
  return true;
}

/**
 * The lobby bot saw Dota's postgame for this game, played and scored (its
 * `over` flag; Tim's call 2026-10-18): the site marks it over as if "Game
 * over" were pressed, requeuing nobody. Its ten and its game slot are free at
 * once, the bot is released, and the result still records itself from
 * OpenDota (AWAITING_RESULT). "Game over — queue again" stays as the
 * fallback, and still requeues its presser.
 *
 * The claim is finishGame's: a game being played (READY or IN_PROGRESS)
 * moves to AWAITING_RESULT with `finishedAt`, so it loses cleanly to a
 * result, an admin cancel, the abandon sweep or a "Game over" press that
 * landed first, and then changes nothing. Called by the bot panel's read
 * (/api/dota-lobby, the fast path) and the result scan's bot read (the
 * backstop). Then the follow-ups finishGame's press gets: publish the room
 * (its next signed-in poll repaints the Discord board), wake the automation
 * gate (the game's clocks moved) and offer the freed slot to the queue.
 * Returns whether this call marked it over.
 */
export async function endInhouseGameFromBot(lobbyId: string): Promise<boolean> {
  // Seam: a result, a cancel, the abandon sweep or a "Game over" press
  // landing after the caller read the game as playing — the claim must lose
  // to each of them.
  await raceHook("inhouse.endInhouseGameFromBot.beforeClaim");
  // Hoisted so the claim's data stays a flat literal (scripts/mutation-guard).
  const finishedAt = new Date();
  const ended = await prisma.inhouseLobby.updateMany({
    where: { id: lobbyId, status: { in: INHOUSE_PLAYING_STATUSES } },
    data: { status: INHOUSE_STATUS.AWAITING_RESULT, finishedAt },
  });
  if (ended.count === 0) return false;
  // Rule P: the room drops the game before anything slower runs.
  await publishInhouseRoomChange();
  invalidateAutomationGateBestEffort();
  releaseInhouseBotAfterClose(lobbyId);
  // The freed slot may form the next game, whose accept clock is new
  // automated work; formOneLobby publishes it but doesn't wake the gate, and
  // this path's callers (the panel's read, the result scan) have no trailing
  // expiry of their own.
  if (await maybeFormLobby()) invalidateAutomationGateBestEffort();
  return true;
}

/**
 * Save the viewer's inhouse positions. Any time: queued, in a game, or not at
 * all, and live everywhere the room shows them (read from the user row each
 * poll), so a player who sets them mid-draft is seen at once. An empty choice
 * is stored as "" (deliberately none), which is not the same as never having
 * chosen (null, where the league signup's roles stand in).
 */
export async function setInhouseRoles(
  viewer: SessionUser,
  input: unknown,
): Promise<InhouseActionResult> {
  const roles = parseRoleKeys(input);
  if (roles === null) {
    return { ok: false, error: "Choose your positions from 1 to 5." };
  }
  await prisma.user.updateMany({
    where: { id: viewer.id },
    data: { inhouseRoles: roles },
  });
  return { ok: true };
}

// ---- Result recording (OpenDota only — no manual winner) ------------------

type LobbyPlayerFull = {
  userId: string;
  team: number | null;
  user: {
    name: string;
    dotaAccountIdV2: number | null;
    legacyDotaAccountId: number | null;
    steamId: string;
  };
};

// One per-player line of the stored box score (mirrors the league Game blob).
// Aliased to the readers' type so the writer/reader contract for
// InhouseLobby.boxScore is compiler-enforced, not comment-enforced.
type BoxScorePlayer = InhouseBoxPlayer;

type BuiltResult = {
  winnerTeam: number;
  radiantTeam: number;
  dotaMatchId: string;
  durationSecs: number;
  radiantScore: number;
  direScore: number;
  boxScore: BoxScorePlayer[];
  startTime: number;
  /**
   * Players whose PLAYED side didn't match the team they were drafted onto —
   * see the reconciliation note in buildResult. `team` is the side they
   * actually played; applyResult writes it back before rating the game.
   */
  teamFixes: { userId: string; team: number }[];
};

/**
 * Validate a fetched OpenDota match against the lobby's two rosters and, if it's
 * genuinely this game, build the full result + per-player box score. Returns
 * null when the match isn't between these teams. Reuses the unit-tested
 * classifyGame (rosters on opposite sides → winner + which side was Radiant).
 */
function buildResult(
  od: OpenDotaMatch,
  players: LobbyPlayerFull[],
  minPerSide = 3,
): BuiltResult | null {
  const accountMap = new Map<
    number,
    { userId: string; name: string; team: number }
  >();
  const team1 = new Set<number>();
  const team2 = new Set<number>();
  for (const p of players) {
    const acc = effectiveDotaAccountId(p.user);
    if (acc == null || p.team == null) continue;
    accountMap.set(acc, { userId: p.userId, name: p.user.name, team: p.team });
    (p.team === 1 ? team1 : team2).add(acc);
  }
  if (team1.size === 0 || team2.size === 0) return null;

  // A zero-length "game" can't be a played inhouse (same convention as the
  // league records page: unreported ≠ data) — refuse to close the lobby on one.
  if (!od.duration || od.duration <= 0) return null;

  const cls = classifyGame(
    od,
    { teamId: "1", accountIds: team1 },
    { teamId: "2", accountIds: team2 },
    minPerSide,
  );
  if (!cls.ok || !cls.winnerTeamId) return null;

  const radiantTeam = cls.radiantTeamId === "1" ? 1 : 2;
  const direTeam = radiantTeam === 1 ? 2 : 1;

  // Reconcile the DRAFT against what was actually played. Nothing enforces
  // sides in the manually hosted Dota lobby — players click their own slots —
  // and classifyGame's side assignment is a tolerant MAJORITY vote (it exists
  // for league games, where a standin may be unknown to us). So a 1-for-1 slot
  // mix-up still classifies fine, and the two players who swapped end up
  // credited with the opposite of what they did: a win and a positive Elo
  // swing for the player who actually lost, and vice versa — while the result
  // card lists them in the other side's column, because it groups by the
  // game's real `isRadiant`. The PLAYED game is the truth, so we move them
  // rather than reject the match (rejecting would strand the lobby in play
  // and hold its game slot until an admin cancelled).
  // isCaptain is deliberately left alone — who captained the draft is a fact
  // about the draft, not about which side they ended up on.
  const teamFixes: { userId: string; team: number }[] = [];

  const boxScore: BoxScorePlayer[] = od.players.map((pl) => {
    const isRadiant = pl.isRadiant ?? pl.player_slot < 128;
    const m = pl.account_id != null ? accountMap.get(pl.account_id) : undefined;
    const playedTeam = isRadiant ? radiantTeam : direTeam;
    if (m && m.team !== playedTeam) {
      teamFixes.push({ userId: m.userId, team: playedTeam });
    }
    return {
      userId: m?.userId ?? null,
      name: m?.name ?? pl.personaname ?? null,
      // The side they played, not the side they were drafted onto — so the
      // stored box score can't disagree with the roster it's rendered beside.
      team: m ? playedTeam : null,
      isRadiant,
      heroId: pl.hero_id,
      kills: pl.kills,
      deaths: pl.deaths,
      assists: pl.assists,
      netWorth: pl.net_worth ?? null,
      gpm: pl.gold_per_min ?? null,
      lastHits: pl.last_hits ?? null,
      // Damage, healing, wards, stuns and the rest the grade reads
      // (gradeInhouseResult stamps the grade itself in applyResult).
      ...inhouseBoxStats(pl),
    };
  });

  return {
    winnerTeam: cls.winnerTeamId === "1" ? 1 : 2,
    radiantTeam,
    dotaMatchId: String(od.match_id),
    durationSecs: od.duration,
    radiantScore: od.radiant_score ?? 0,
    direScore: od.dire_score ?? 0,
    boxScore,
    startTime: od.start_time,
    teamFixes,
  };
}

/**
 * What happened to a result: written, refused because the lobby had already
 * closed (a rival result, a cancel, a void), or refused because that Dota
 * match is already the result of another lobby.
 */
type ApplyOutcome = "recorded" | "closed" | "duplicate";

/** A match is already some other lobby's result (InhouseLobby.dotaMatchId). */
function isDuplicateMatchError(e: unknown): boolean {
  const err = e as { code?: string; meta?: { target?: unknown } };
  return (
    err.code === "P2002" &&
    JSON.stringify(err.meta?.target ?? "").includes("dotaMatchId")
  );
}

const MATCH_ALREADY_RECORDED =
  "That Dota match is already recorded for the other inhouse game.";
const LOBBY_CLOSED_WHILE_FETCHING =
  "The lobby closed while we fetched — the result is already in (or an admin cancelled it).";

/**
 * Write a built result onto the lobby and close it out. Guarded: only a lobby
 * whose result can still land (READY or IN_PROGRESS — Start is optional — or
 * marked over and AWAITING_RESULT) can complete, and only one caller wins the
 * claim — an admin cancel (or a rival record with a
 * different match id) racing the slow OpenDota fetch must never be
 * overwritten, and a CANCELLED lobby must never resurrect as COMPLETED. One
 * Dota match is one lobby's result: the unique dotaMatchId refuses it for a
 * second lobby (two games live, and a game played by a mix of both). The
 * claim winner stamps per-player Elo deltas and transactionally queues the
 * Discord announcement. A claimed outbox worker sends it after commit and
 * retries through the site heartbeat.
 */
async function applyResult(
  lobbyId: string,
  built: BuiltResult,
): Promise<ApplyOutcome> {
  // Every player's post-game grade, the MVP and the game's highlights,
  // stamped on the box score before the transaction opens (a database read
  // for the MMR comparison, no network). Best-effort: it returns the box
  // ungraded rather than fail the result.
  const r: BuiltResult = {
    ...built,
    boxScore: await gradeInhouseResult(lobbyId, built),
  };
  // The claim AND the teamFixes loop commit together, as one transaction.
  //
  // The claim on its own would commit a COMPLETED lobby still carrying the
  // DRAFT roster, and a reader in that gap rates it wrong: the result
  // reconciler (reconcileMissingInhouseResultAnnouncements, run by the
  // automation worker) stamps Elo off `InhouseLobbyPlayer.team`, so a slot swap
  // would credit the win to a player who actually lost. If the request dies
  // before the loop lands, everything rolls back and a retry is byte-identical
  // to the happy path.
  //
  // The Elo scan deliberately stays OUTSIDE — it is a full-history read that
  // has no business holding a write transaction open.
  // Computed OUT HERE, not inline in the claim's `data` below — and that is not
  // a style choice. scripts/mutation-guard.mjs parses these writes to find the
  // claims it ratchets, and an inline ternary in `data` made it stop seeing this
  // one entirely: the claim went [GONE] against a baseline that still listed it,
  // which is the ratchet's "a guard was removed or weakened" alarm. It fired on
  // CI while a local --discover had been green, because the discover ran BEFORE
  // the inline version was written. Keep `data` a flat object literal; hoist any
  // expression that needs a conditional.
  //
  // `matchStartTime` is Valve's own start_time for the played game, persisted
  // so the archive, the player profile and the board can date a game by when
  // it was actually played (`matchStartTime ?? startedAt ?? createdAt`). Both
  // result paths already floor start_time at the lobby createdAt (recordMatch
  // refuses below it; findInhouseGame skips below it), so a 0 or missing value
  // cannot arrive today; the guard stays so a future third result path can
  // never date a game to 1970. Null falls back to the next date in that chain.
  const matchStart =
    Number.isFinite(r.startTime) && r.startTime > 0
      ? new Date(r.startTime * 1000)
      : null;
  // Stable result recency, never `updatedAt`. Hoisted to keep the guarded
  // claim's data block flat for the mutation ratchet (same rule as matchStart
  // immediately above).
  const completedAt = new Date();
  // The durable announcement commits with COMPLETED, so a process death after
  // this transaction can no longer erase the result itself.
  const resultContent = inhouseResultAnnouncementContent({ ...r, lobbyId });
  // Graded before OpenDota parsed the replay: book the re-grade
  // (inhouse-regrade.ts), durable with the result. Hoisted like the two above.
  const regrade = needsInhouseRegrade(r.boxScore)
    ? {
        key: inhouseRegradeKey(lobbyId),
        value: inhouseRegradeValue({
          lobbyId,
          dotaMatchId: r.dotaMatchId,
          resultAtMs: completedAt.getTime(),
          tries: 0,
          messageId: null,
        }),
      }
    : null;

  let claimed: boolean;
  try {
    claimed = await prisma.$transaction(async (tx) => {
      const claim = await tx.inhouseLobby.updateMany({
        where: { id: lobbyId, status: { in: INHOUSE_RESULT_STATUSES } },
        data: {
          status: INHOUSE_STATUS.COMPLETED,
          completedAt,
          winnerTeam: r.winnerTeam,
          radiantTeam: r.radiantTeam,
          dotaMatchId: r.dotaMatchId,
          durationSecs: r.durationSecs,
          radiantScore: r.radiantScore,
          direScore: r.direScore,
          boxScore: JSON.stringify(r.boxScore),
          matchStartTime: matchStart, // see the note above the claim
        },
      });
      // THE LAST LEGAL RETURN in this callback — nothing has been written.
      if (claim.count === 0) return false;

      // Seam: the claim is written but NOT committed. This is the window the
      // transaction exists to close — no reader may see a COMPLETED lobby
      // carrying the DRAFT roster. A test yields here and kills this request;
      // racing cannot steer an interleaving this narrow.
      await raceHook("inhouse.applyResult.beforeTeamFixes");

      // Move anyone who played the opposite side onto the side they actually
      // played (see buildResult). Inside the claim's transaction so no reader
      // can ever see a COMPLETED lobby carrying the draft's roster —
      // summarizeInhouse rates off InhouseLobbyPlayer.team, so a visible
      // half-state would mis-rate the game.
      for (const fix of r.teamFixes) {
        await tx.inhouseLobbyPlayer.updateMany({
          where: { lobbyId, userId: fix.userId },
          data: { team: fix.team },
        });
      }
      await tx.inhouseAnnouncement.create({
        data: {
          lobbyId,
          kind: INHOUSE_ANNOUNCEMENT_KIND.RESULT,
          sequence: 1,
          content: resultContent,
          resultMatchId: r.dotaMatchId,
        },
      });
      if (regrade) {
        await tx.setting.upsert({
          where: { key: regrade.key },
          create: regrade,
          update: { value: regrade.value },
        });
      }
      await stampResultChange(tx);
      return true;
    });
  } catch (e) {
    // The unique index refused it: the match is already another lobby's
    // result. The whole transaction rolled back, so this lobby is untouched.
    if (isDuplicateMatchError(e)) return "duplicate";
    throw e;
  }
  if (!claimed) return "closed";
  // The re-grade's first check is new automated work: wake the worker for it.
  if (regrade) invalidateAutomationGateBestEffort();

  // Exact process-death seam: everything above is committed, while the Elo
  // stamp has not started. The heartbeat reconciler must be able to finish
  // from columns alone after this point.
  await raceHook("inhouse.applyResult.afterPrimaryCommit");

  // Stamp each participant's Elo swing from THIS game, rated through this
  // game only (inhouseEloDeltasFor). Its ten can have a later-formed game that
  // finished first: a game marked over waits on OpenDota while they play the
  // next one, and the global ladder's lastChange would then be THAT game's
  // swing. (The later game keeps the stamp it got without this one, the same
  // accepted drift as a void; the career ladder is always re-derived.) One
  // history scan per completion — the room's post-game banner reads the
  // stored map instead of re-deriving the ladder every poll.
  const history = await prisma.inhouseLobby.findMany({
    where: { status: INHOUSE_STATUS.COMPLETED },
    select: {
      id: true,
      winnerTeam: true,
      createdAt: true,
      players: {
        select: {
          userId: true,
          team: true,
          user: { select: { name: true, avatar: true } },
        },
      },
    },
  });
  const deltas =
    inhouseEloDeltasFor(history.map(toFinishedLobby), lobbyId) ?? {};

  // A completed result is still voidable while the history is being scanned.
  // The old update-by-id below could therefore restore eloDeltas on a
  // CANCELLED lobby, then publish a stale result after the void correction.
  // Yield while everything is still read-only so the exact interleaving can be
  // tested without deadlocking a rival on this row.
  await raceHook("inhouse.applyResult.beforeFinalizationClaim");

  // Finalize only if this exact result is still current. COMPLETED already
  // committed with its outbox row; this transaction stamps Elo. No network
  // call runs while this transaction is open. voidLastResult serializes
  // publication through the same outbox:
  //
  //   * either way, the void cancels a still-unsent result or queues its
  //     correction behind an already-leased/sent one;
  //   * if the void wins first, this claim also loses, so no Elo is stamped.
  const finalized = await prisma.$transaction(async (tx) => {
    const claim = await tx.inhouseLobby.updateMany({
      where: {
        id: lobbyId,
        status: INHOUSE_STATUS.COMPLETED,
        dotaMatchId: r.dotaMatchId,
      },
      data: { eloDeltas: JSON.stringify(deltas) },
    });
    if (claim.count === 0) return false;
    await stampResultChange(tx);
    return true;
  });
  // Rule P: COMPLETED (and, when finalized, its Elo swing, which the room's
  // post-game banner shows) is committed; the delivery below is Discord.
  await publishInhouseRoomChange();
  // The game is closed: a bot still attached to its Dota lobby lets go.
  releaseInhouseBotAfterClose(lobbyId);
  if (!finalized) return "closed";

  // Preserve the immediate announcement when Discord is healthy, but only
  // AFTER the result + outbox transaction commits. A false/throw leaves the
  // row PENDING for the sitewide sync heartbeat instead of burning the event.
  try {
    await deliverInhouseAnnouncements({ lobbyId });
  } catch {
    console.error(
      "[inhouse-announcement] immediate delivery failed (DELIVERY_FAILED)",
    );
  }
  return "recorded";
}

/**
 * Find this inhouse game on OpenDota: scan the 10 players' recent matches (in
 * parallel), take the one they share, validate it, and return the most recent
 * match that started after the lobby formed — so a prior game with the same
 * players can't be mistaken for this one — and, for a game marked over, before
 * its players' next game formed (`ceilingSeconds`), so the NEXT game the same
 * ten are already playing can't be either. `unreachable` = every recent-list fetch
 * failed (OpenDota down / rate-limited), which the caller must not present as
 * "your match data is private".
 */
async function findInhouseGame(
  players: LobbyPlayerFull[],
  window: { floorSeconds: number; ceilingSeconds: number | null },
  options: OpenDotaFetchOptions = {},
): Promise<{
  result: BuiltResult | null;
  unreachable: boolean;
  deadlineReached?: boolean;
}> {
  const accounts = players
    .map((p) => effectiveDotaAccountId(p.user))
    .filter((a): a is number => a != null);
  if (accounts.length === 0) return { result: null, unreachable: false };
  if (!canStartOpenDotaFetch(options)) {
    return { result: null, unreachable: false, deadlineReached: true };
  }

  const lists = await Promise.all(
    accounts.map((acc) => fetchRecentMatchIds(acc, 10, options)),
  );
  if (!canStartOpenDotaFetch(options) || openDotaBudgetExpired(options)) {
    return { result: null, unreachable: false, deadlineReached: true };
  }
  // A game shared by fewer than this many of our players isn't a candidate.
  const MIN_SHARED = 4;
  const reachable = lists.filter((l) => l !== null).length;
  // "OpenDota was the problem" is not just the all-failed case. Every list is
  // a vote, and a candidate needs MIN_SHARED of them — so once enough fetches
  // 429 that the survivors CAN'T reach the threshold, detection is
  // structurally impossible no matter how public everyone's data is. Reporting
  // that as "turn on Expose Public Match Data" sends ten players hunting
  // through Dota settings for a problem they don't have. Both clauses matter:
  // the second requires a fetch to have actually failed, so a lobby that
  // simply has too few resolvable accounts isn't blamed on OpenDota either.
  const unreachable =
    reachable === 0 || (reachable < accounts.length && reachable < MIN_SHARED);
  const counts = new Map<number, number>();
  for (const ids of lists) {
    for (const id of ids ?? []) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  // A game shared by several of our players is a candidate; buildResult does the
  // real validation. Cap the full-match fetches to keep API usage sane.
  const candidateIds = [...counts.entries()]
    .filter(([, c]) => c >= MIN_SHARED)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([id]) => id);
  if (candidateIds.length === 0) return { result: null, unreachable };

  if (!canStartOpenDotaFetch(options)) {
    return { result: null, unreachable, deadlineReached: true };
  }

  const matches = await Promise.all(
    candidateIds.map((id) => fetchOpenDotaMatch(String(id), options)),
  );
  if (!canStartOpenDotaFetch(options) || openDotaBudgetExpired(options)) {
    return { result: null, unreachable, deadlineReached: true };
  }
  let best: BuiltResult | null = null;
  for (const [index, od] of matches.entries()) {
    if (!od || !hasFinalImportDetails(od, candidateIds[index])) continue;
    if (od.start_time < window.floorSeconds) continue;
    if (window.ceilingSeconds != null && od.start_time > window.ceilingSeconds)
      continue;
    const r = buildResult(od, players);
    if (r && (!best || r.startTime > best.startTime)) best = r;
  }
  return { result: best, unreachable };
}

/**
 * For a game marked over: when its players' next game formed, as the latest a
 * result for it may have started (inhouseResultCeilingSeconds), or null while
 * no next game has. "Next game" is the earliest later-formed lobby sharing a
 * player that got past its ready check (every player accepted): one that
 * failed its ready check never played, and a player in this game's Dota
 * lobby would not have accepted it. Every lobby after formation starts its
 * match after its own formation, so the next game's match can never pass.
 */
async function nextGameCeilingSeconds(
  lobby: { id: string; status: string; createdAt: Date },
  playerIds: string[],
): Promise<number | null> {
  if (lobby.status !== INHOUSE_STATUS.AWAITING_RESULT || playerIds.length === 0)
    return null;
  const next = await prisma.inhouseLobby.findFirst({
    where: {
      id: { not: lobby.id },
      createdAt: { gt: lobby.createdAt },
      players: { some: { userId: { in: playerIds } } },
      NOT: { players: { some: { acceptedAt: null } } },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    select: { createdAt: true },
  });
  return inhouseResultCeilingSeconds({
    status: lobby.status,
    nextGameFormedAtMs: next ? next.createdAt.getTime() : null,
  });
}

/**
 * One result lookup for a lobby being played, shared by the scheduled scan
 * and the manual "Check now" so the two can never look in different places.
 *
 * When the lobby bot launched the game, the bot's match id comes first: one
 * OpenDota match lookup instead of ten recent-match lists, validated exactly
 * like a pasted id (checkMatchForLobby). The history scan stays the fallback —
 * for games hosted without the bot, a bot id that isn't this lobby's game, and
 * a bot game OpenDota still lacks DETECT_BOT_MATCH_WAIT_MINUTES after the
 * detect clock (`clockMs`) started. Before that, a bot game OpenDota hasn't
 * published is `botGamePending`: the history scan can't find an unpublished
 * game either, so it isn't spent.
 */
async function lookUpLobbyGame(
  lobby: {
    id: string;
    radiantTeam: number;
    createdAt: Date;
    status: string;
    finishedAt: Date | null;
  },
  players: (LobbyPlayerFull & { isCaptain: boolean })[],
  clockMs: number,
  nowMs: number,
  options: OpenDotaFetchOptions = {},
): Promise<{
  found: BuiltResult | null;
  deadlineReached: boolean;
  /** The history scan couldn't reach enough of OpenDota to decide. */
  unreachable: boolean;
  botGamePending: boolean;
}> {
  let found: BuiltResult | null = null;
  let scanHistories = true;
  let botGamePending = false;
  const ceilingSeconds = await nextGameCeilingSeconds(
    lobby,
    players.map((p) => p.userId),
  );
  // The bot read never throws: no bot, an unreachable one, or a game it didn't
  // host all come back without a match id, and the history scan runs as ever.
  const botStatus = await inhouseBotGameStatus(
    { id: lobby.id, radiantTeam: lobby.radiantTeam, players },
    options,
  );
  // What the bot saw needs no open tab: a game Dota showed over is marked
  // over (the bot panel's read does the same, sooner), and a READY game it
  // saw running is marked started. Both are guarded claims that publish
  // their own commit before the OpenDota lookup below. A failure in either
  // (the claim, or the formation and ping after it) only delays what the
  // next pass or panel read does again: it never costs this game's lookup or
  // the rest of the pass.
  if ((INHOUSE_PLAYING_STATUSES as readonly string[]).includes(lobby.status)) {
    try {
      if (botStatus?.over) await endInhouseGameFromBot(lobby.id);
      else if (
        botStatus?.state === "started" &&
        lobby.status === INHOUSE_STATUS.READY
      )
        await markInhouseGameStartedFromBot(lobby.id);
    } catch {
      console.error("[inhouse] bot-driven game update failed");
    }
  }
  const botMatchId = botReportedMatchId(botStatus);
  if (botMatchId) {
    const od = await fetchOpenDotaMatch(botMatchId, options);
    if (!canStartOpenDotaFetch(options) || openDotaBudgetExpired(options)) {
      return {
        found: null,
        deadlineReached: true,
        unreachable: false,
        botGamePending: false,
      };
    }
    // A full game still has to match the lobby's time and teams. When the
    // provider identifies a different game, try histories immediately.
    const checked = od ? checkMatchForLobby(
      od, Number(botMatchId), { createdAt: lobby.createdAt, ceilingSeconds }, players,
    ) : null;
    if (checked?.ok) found = checked.result;
    else if (!checked || checked.reason === "incomplete") {
      // While OpenDota is publishing the game, spend only the bot lookup.
      // After the usual grace period, a complete history match can still land.
      scanHistories =
        nowMs - clockMs >= INHOUSE.DETECT_BOT_MATCH_WAIT_MINUTES * 60_000;
      botGamePending = !scanHistories;
    }
  }
  if (found || !scanHistories) {
    return { found, deadlineReached: false, unreachable: false, botGamePending };
  }
  const scanned = await findInhouseGame(
    players,
    {
      floorSeconds: Math.floor(lobby.createdAt.getTime() / 1000),
      ceilingSeconds,
    },
    options,
  );
  return {
    found: scanned.result,
    deadlineReached: scanned.deadlineReached === true,
    unreachable: scanned.unreachable,
    botGamePending: false,
  };
}

// Both manual result paths run from READY as well as IN_PROGRESS — a lobby is
// being played from the moment teams lock, whether or not anyone pressed Start
// — and on a game marked over while its result is on the way.
const NO_GAME_TO_RECORD = "There's no game to record right now";

/**
 * On-demand "Check now": the same lookup as the scheduled scan
 * (lookUpLobbyGame) — the lobby bot's match id when the bot launched the
 * game, otherwise the players' recent games, which needs public match data.
 */
export async function autoDetectResult(
  viewer: SessionUser,
  lobbyId?: string | null,
): Promise<InhouseActionResult> {
  const choice = await chooseActionLobby(
    prisma,
    viewer,
    INHOUSE_RESULT_STATUSES,
    lobbyId,
  );
  if (choice.id === null) {
    return {
      ok: false,
      error: choice.ambiguous ? WHICH_GAME : NO_GAME_TO_RECORD,
    };
  }
  const lobby = await prisma.inhouseLobby.findFirst({
    where: { id: choice.id, status: { in: INHOUSE_RESULT_STATUSES } },
    include: { players: { include: { user: true } } },
  });
  if (!lobby) return { ok: false, error: NO_GAME_TO_RECORD };
  if (
    !lobby.players.some((p) => p.userId === viewer.id) &&
    viewer.role !== "ADMIN"
  ) {
    return { ok: false, error: "Only players in the game can do that" };
  }
  // Throttled claim, not a blind stamp. Each press is ~16 OpenDota calls, and
  // ten impatient players hammering the button after a game burned hundreds —
  // enough to exhaust the free daily budget and take LEAGUE result sync down
  // with it. The background scanner already claims this way; the manual button
  // bypassed it entirely.
  const claim = await prisma.inhouseLobby.updateMany({
    where: {
      id: lobby.id,
      status: { in: INHOUSE_RESULT_STATUSES },
      OR: [
        { detectedAt: null },
        {
          detectedAt: {
            lt: new Date(Date.now() - INHOUSE.DETECT_MANUAL_GAP_SECONDS * 1000),
          },
        },
      ],
    },
    data: { detectedAt: new Date() },
  });
  if (claim.count === 0) {
    return {
      ok: false,
      error: "Just checked — give it a few seconds and try again",
    };
  }
  // Rule P: the claim's detectedAt is committed; the lookup is OpenDota.
  await publishInhouseRoomChange();
  // The press's claim stamps detectedAt, which holds the scheduled scan off
  // for an interval, so the press does the scan's whole job — bot id first.
  const now = Date.now();
  const clockMs =
    inhouseDetectWindow({
      status: lobby.status,
      createdAtMs: lobby.createdAt.getTime(),
      startedAtMs: lobby.startedAt?.getTime() ?? null,
      finishedAtMs: lobby.finishedAt?.getTime() ?? null,
    })?.clockMs ?? lobby.createdAt.getTime();
  const { found, unreachable, botGamePending } = await lookUpLobbyGame(
    lobby,
    lobby.players,
    clockMs,
    now,
  );
  if (!found) {
    // Don't blame players' privacy settings when OpenDota itself was the
    // problem, or when the bot hosted the game and knows its id — the fixes
    // are completely different.
    return {
      ok: false,
      error: botGamePending
        ? "The bot's game isn't on OpenDota yet. It usually shows up a few minutes after the game ends, and the result records itself then."
        : unreachable
          ? "OpenDota didn't respond (down or rate-limited) — try again in a minute, or paste the match ID."
          : `Couldn't find the game on OpenDota yet — make sure it's finished, the ${INHOUSE.LOBBY_TICKET} ticket was used, and players have 'Expose Public Match Data' on. You can also paste the match ID.`,
    };
  }
  const outcome = await applyResult(lobby.id, found);
  if (outcome !== "recorded") {
    return {
      ok: false,
      error:
        outcome === "duplicate"
          ? MATCH_ALREADY_RECORDED
          : LOBBY_CLOSED_WHILE_FETCHING,
    };
  }
  return { ok: true };
}

const MATCH_REFUSALS = {
  "different-id": "OpenDota returned a different match ID. Try again in a minute.",
  incomplete: "OpenDota hasn’t published the final details for that match yet. Try again in a minute.",
  "before-lobby": "That match started before this lobby formed — wrong game?",
  "after-next-game": "That match started after these players' next game formed — is it that game?",
  "not-these-teams": "Couldn't match that game to these teams — at least two linked players per side need public match data (check the ID too).",
};

/**
 * The record-by-match-ID check, shared by a pasted id and the lobby bot's id.
 * A given id is trusted this far and no further:
 *   - the game must have started after this lobby formed — the floor
 *     findInhouseGame enforces too, so a PRIOR game between the same ten
 *     (yesterday's inhouse, a rematch id typo) can never close this one;
 *   - for a game marked over, it must have started before its players' next
 *     game formed (nextGameCeilingSeconds): they may already be playing it,
 *     and that id must not close this one;
 *   - the classifyGame roster check must find at least two linked players per
 *     side. That is thinner than the background scan's three: someone vouched
 *     for this specific id (a player pasting it, or the bot that hosted it),
 *     and it is the escape hatch for lobbies where most players have
 *     "Expose Public Match Data" off.
 */
function checkMatchForLobby(
  od: OpenDotaMatch,
  expectedMatchId: number,
  lobby: { createdAt: Date; ceilingSeconds: number | null },
  players: LobbyPlayerFull[],
):
  | { ok: true; result: BuiltResult }
  | { ok: false; reason: keyof typeof MATCH_REFUSALS } {
  if (od.match_id != null && od.match_id !== expectedMatchId)
    return { ok: false, reason: "different-id" };
  if (!hasFinalImportDetails(od, expectedMatchId))
    return { ok: false, reason: "incomplete" };
  if (od.start_time < Math.floor(lobby.createdAt.getTime() / 1000))
    return { ok: false, reason: "before-lobby" };
  if (lobby.ceilingSeconds != null && od.start_time > lobby.ceilingSeconds)
    return { ok: false, reason: "after-next-game" };
  const result = buildResult(od, players, 2);
  return result
    ? { ok: true, result }
    : { ok: false, reason: "not-these-teams" };
}

/** Record the result from a specific Dota match id/URL (fetched via OpenDota). */
export async function recordMatch(
  viewer: SessionUser,
  input: string,
  lobbyId?: string | null,
): Promise<InhouseActionResult> {
  const matchId = parseMatchId(input);
  if (!matchId)
    return { ok: false, error: "Enter a valid Dota match ID or link" };

  const choice = await chooseActionLobby(
    prisma,
    viewer,
    INHOUSE_RESULT_STATUSES,
    lobbyId,
  );
  if (choice.id === null) {
    return {
      ok: false,
      error: choice.ambiguous ? WHICH_GAME : NO_GAME_TO_RECORD,
    };
  }
  const lobby = await prisma.inhouseLobby.findFirst({
    where: { id: choice.id, status: { in: INHOUSE_RESULT_STATUSES } },
    include: { players: { include: { user: true } } },
  });
  if (!lobby) return { ok: false, error: NO_GAME_TO_RECORD };
  if (
    !lobby.players.some((p) => p.userId === viewer.id) &&
    viewer.role !== "ADMIN"
  ) {
    return { ok: false, error: "Only players in the game can do that" };
  }

  const providerClaim = await claimProviderCooldown(
    "open-dota-match-import",
    viewer.id,
    `inhouse:${lobby.id}`,
  );
  if (providerClaim === "cooldown") {
    return {
      ok: false,
      error:
        "A Dota match ID was checked for this lobby recently — wait about a minute before trying another ID",
    };
  }
  if (providerClaim === "unavailable") {
    return {
      ok: false,
      error:
        "Couldn't safely start the OpenDota lookup — wait a minute and try again",
    };
  }

  const od = await fetchOpenDotaMatch(matchId);
  if (!od) {
    return {
      ok: false,
      error:
        "Couldn't fetch that match from OpenDota (is the ID right and public?)",
    };
  }
  const checked = checkMatchForLobby(
    od,
    Number(matchId),
    {
      createdAt: lobby.createdAt,
      ceilingSeconds: await nextGameCeilingSeconds(
        lobby,
        lobby.players.map((p) => p.userId),
      ),
    },
    lobby.players,
  );
  if (!checked.ok) return { ok: false, error: MATCH_REFUSALS[checked.reason] };
  const outcome = await applyResult(lobby.id, checked.result);
  if (outcome !== "recorded") {
    return {
      ok: false,
      error:
        outcome === "duplicate"
          ? MATCH_ALREADY_RECORDED
          : LOBBY_CLOSED_WHILE_FETCHING,
    };
  }
  return { ok: true };
}

/**
 * Automatic, throttled result detection run during maintenance: once a game
 * has been going long enough, quietly try OpenDota at most once per interval
 * and close the lobby out if we find it. It claims each attempt atomically so
 * concurrent worker/room recovery calls do not all scan. Idempotent.
 *
 * Runs for every lobby whose result can land — READY, IN_PROGRESS or marked
 * over (AWAITING_RESULT) — each on the clock inhouseDetectWindow picks, so ten
 * players who go straight into Dota without pressing the optional Start are
 * still recorded, and a game marked over keeps being looked for while its ten
 * play the next one. The game scanned longest ago goes first, so a pass that
 * runs out of time on one game leaves the others first in line for the next
 * pass.
 *
 * The lookup itself (the lobby bot's match id first, then the players'
 * histories) is lookUpLobbyGame, shared with the manual "Check now".
 */
export function maybeAutoDetectResult(): Promise<boolean>;
export function maybeAutoDetectResult(
  options: OpenDotaFetchOptions,
): Promise<{ recorded: boolean; deadlineReached: boolean }>;
export async function maybeAutoDetectResult(
  options?: OpenDotaFetchOptions,
): Promise<boolean | { recorded: boolean; deadlineReached: boolean }> {
  const detailed = options !== undefined;
  let recorded = false;
  const finish = (deadlineReached = false) =>
    detailed ? { recorded, deadlineReached } : recorded;
  const fetchOptions = options ?? {};
  if (!canStartOpenDotaFetch(fetchOptions)) return finish(true);

  const now = Date.now();
  const playing = await prisma.inhouseLobby.findMany({
    where: { status: { in: INHOUSE_RESULT_STATUSES } },
    // Most maintenance passes find a fresh game or an existing cooldown. Read
    // only its clocks first; neither case needs the ten player/user records or
    // any of the lobby's stored result JSON.
    select: {
      id: true,
      slot: true,
      status: true,
      createdAt: true,
      startedAt: true,
      finishedAt: true,
      detectedAt: true,
      radiantTeam: true,
    },
  });
  playing.sort(
    (a, b) =>
      (a.detectedAt?.getTime() ?? 0) - (b.detectedAt?.getTime() ?? 0) ||
      a.slot - b.slot ||
      (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  for (const lobby of playing) {
    if (!canStartOpenDotaFetch(fetchOptions)) return finish(true);
    const detectWindow = inhouseDetectWindow({
      status: lobby.status,
      createdAtMs: lobby.createdAt.getTime(),
      startedAtMs: lobby.startedAt?.getTime() ?? null,
      finishedAtMs: lobby.finishedAt?.getTime() ?? null,
    });
    if (!detectWindow || now < detectWindow.opensAtMs) {
      continue; // too early — the game can't be over yet
    }

    // Claim this attempt so only one concurrent poll actually hits OpenDota.
    // The interval stretches with the game's age (pure detectIntervalSeconds):
    // a normal game scans every DETECT_INTERVAL_SECONDS, an abandoned lobby
    // nobody cancels decays to one scan per DETECT_INTERVAL_MAX_SECONDS. A game
    // marked over restarts that from its "Game over" press (intervalFromMs).
    const interval = detectIntervalSeconds(now - detectWindow.intervalFromMs);
    const cutoff = new Date(now - interval * 1000);
    if (lobby.detectedAt && lobby.detectedAt >= cutoff) continue;
    // Any result status may hold the claim: a Start (or the bot's launch)
    // landing mid-scan moves READY to IN_PROGRESS, and "Game over" moves
    // either to AWAITING_RESULT, without the result landing.
    const claim = await prisma.inhouseLobby.updateMany({
      where: {
        id: lobby.id,
        status: { in: INHOUSE_RESULT_STATUSES },
        OR: [{ detectedAt: null }, { detectedAt: { lt: cutoff } }],
      },
      data: { detectedAt: new Date(now) },
    });
    if (claim.count === 0) continue;
    // Rule P: the claim is committed; the lookup below is OpenDota.
    await publishInhouseRoomChange();

    // Only the claim winner needs a roster. Re-check the exact live claim
    // while loading it so a cancellation or successor scan that already
    // committed cannot spend provider requests. Keep both Dota identity
    // columns for the rollback-safe override chain, plus the Steam fallback
    // and display name.
    const players = await prisma.inhouseLobbyPlayer.findMany({
      where: {
        lobbyId: lobby.id,
        lobby: {
          status: { in: INHOUSE_RESULT_STATUSES },
          detectedAt: new Date(now),
        },
      },
      select: {
        userId: true,
        team: true,
        isCaptain: true,
        user: {
          select: {
            name: true,
            dotaAccountIdV2: true,
            legacyDotaAccountId: true,
            steamId: true,
          },
        },
      },
    });
    // An empty roster means a rival moved the lobby or the claim on first.
    if (players.length === 0) continue;

    const { found, deadlineReached } = await lookUpLobbyGame(
      lobby,
      players,
      detectWindow.clockMs,
      now,
      fetchOptions,
    );
    if (deadlineReached) {
      // The attempt did not finish, so it must not buy a full backoff
      // interval. Restore only the exact claim this invocation stamped; a
      // newer poll or an admin result can never be overwritten by a timed-out
      // worker.
      await raceHook("inhouse.autoDetect.beforeDeadlineRollback");
      await prisma.inhouseLobby.updateMany({
        where: {
          id: lobby.id,
          status: { in: INHOUSE_RESULT_STATUSES },
          detectedAt: new Date(now),
        },
        data: { detectedAt: lobby.detectedAt },
      });
      await publishInhouseRoomChange();
      return finish(true);
    }
    if (found && (await applyResult(lobby.id, found)) === "recorded") {
      recorded = true;
    }
  }
  return finish();
}

/**
 * Void the most recently completed inhouse result (admin).
 *
 * Results are recorded from OpenDota, so the wrong game can be picked up — ten
 * players running back-to-back games in one custom lobby will have several
 * candidates, and the scan takes the shared one that started after formation.
 * Before this there was no way back: no re-record, no delete, and the Elo
 * swing was already stamped. Flipping the lobby to CANCELLED drops it from the
 * ladder and history queries (both filter on COMPLETED), and because
 * summarizeInhouse accumulates Elo over the surviving lobbies, every player's
 * rating recomputes correctly on the next read.
 */
export async function voidLastResult(
  viewer: SessionUser,
  lobbyId?: string | null,
): Promise<InhouseActionResult> {
  if (viewer.role !== "ADMIN") return { ok: false, error: "Admins only" };
  // With an explicit lobbyId, void THAT game — the /inhouse/history admin
  // control names its target, so a result completing between the admin's look
  // and their click can never redirect the void (the old newest-by-updatedAt
  // lookup voided whatever finished most recently at click time). The bare
  // form stays for the room's post-game banner, whose gate already pins the
  // viewer to the game it shows.
  const last = lobbyId
    ? await prisma.inhouseLobby.findFirst({
        where: { id: lobbyId, status: INHOUSE_STATUS.COMPLETED },
      })
    : ((await prisma.inhouseLobby.findFirst({
        // PostgreSQL sorts NULLS FIRST for DESC while SQLite sorts them last.
        // Excluding null here makes the stamped-result order provider-stable;
        // the second query keeps pre-completedAt history voidable after deploy.
        where: {
          status: INHOUSE_STATUS.COMPLETED,
          completedAt: { not: null },
        },
        orderBy: [{ completedAt: "desc" }, { id: "desc" }],
      })) ??
      (await prisma.inhouseLobby.findFirst({
        where: {
          status: INHOUSE_STATUS.COMPLETED,
          completedAt: null,
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      })));
  if (!last) {
    return {
      ok: false,
      error: lobbyId
        ? "That game isn't a completed result — it may already be voided"
        : "No completed game to void",
    };
  }

  const voidContent = inhouseResultVoidedMessage({
    dotaMatchId: last.dotaMatchId,
  });

  // Guarded claim + durable correction. If the result has not started sending,
  // cancel it in the same transaction so Discord never receives a result that
  // was already void by commit time. A SENDING result is left alone because the
  // webhook may already have accepted it; sequence 2 then waits behind it and
  // publishes the correction afterwards.
  const voided = await prisma.$transaction(async (tx) => {
    const claim = await tx.inhouseLobby.updateMany({
      where: { id: last.id, status: INHOUSE_STATUS.COMPLETED },
      data: {
        status: INHOUSE_STATUS.CANCELLED,
        // The claim nulls the match id below; the reason keeps it on record.
        endReason: resultVoidedReason(viewer.name, last.dotaMatchId),
        winnerTeam: null,
        dotaMatchId: null,
        durationSecs: null,
        radiantScore: null,
        direScore: null,
        boxScore: "[]",
        eloDeltas: "{}",
      },
    });
    if (claim.count === 0) return false;
    await tx.inhouseAnnouncement.updateMany({
      where: {
        lobbyId: last.id,
        kind: INHOUSE_ANNOUNCEMENT_KIND.RESULT,
        status: INHOUSE_ANNOUNCEMENT_STATUS.PENDING,
      },
      data: { status: INHOUSE_ANNOUNCEMENT_STATUS.CANCELLED },
    });
    await tx.inhouseAnnouncement.create({
      data: {
        lobbyId: last.id,
        kind: INHOUSE_ANNOUNCEMENT_KIND.RESULT_VOIDED,
        sequence: 2,
        content: voidContent,
        resultMatchId: last.dotaMatchId,
      },
    });
    return true;
  });
  if (!voided) {
    return { ok: false, error: "That result was already voided" };
  }
  // The lobby cancellation and correction outbox are durable at this point.
  // Signal before the cursor and audit follow-ups so neither best-effort step
  // can hide the correction from a sleeping worker.
  invalidateAutomationGateBestEffort();
  await stampResultChange();
  // Rule P: the room drops the voided banner before Discord hears of it.
  // After the cursor stamp: a board check that sees the new version must
  // also see the moved cursor, or it settles on the pre-void stats.
  await publishInhouseRoomChange();
  // A voided game is closed: a bot still attached to its lobby lets go.
  releaseInhouseBotAfterClose(last.id);

  // Post-claim, so only the winner of a concurrent void writes the record —
  // the cancelLobby ordering. The lobby reads CANCELLED like any abandoned
  // game, the Elo swing simply recomputes away, and the claim has nulled the
  // match id that would identify the game. The AdminAction row IS the whole
  // record, which is why the id goes in the summary rather than being left to
  // a join that has nothing to join against.
  await logAdminAction({
    action: "voidLastResult",
    summary: `Voided the inhouse result${
      last.dotaMatchId ? ` (match ${last.dotaMatchId})` : ""
    }`,
  });

  // Every successful void corrects Discord: the published winner is now false.
  // The outbox event was committed with the state flip above, and this
  // post-commit attempt preserves the old immediate UX without making a
  // transport failure permanent. It rides the ALERT webhook, never the board's.
  try {
    await deliverInhouseAnnouncements({ lobbyId: last.id });
  } catch {
    console.error(
      "[inhouse-announcement] void delivery failed (DELIVERY_FAILED)",
    );
  }
  return { ok: true };
}

/** The refusal for a cancel that finds its game already marked over. */
const markedOverCancelRefusal = (lobbyId: string) =>
  `That game was just marked over, so its players are free already. To give up on its result, use "Admin: give up on #${inhouseLobbyCode(lobbyId)}'s result".`;

/**
 * Admin: scrap a live lobby (stuck draft, no-shows). Its ten requeue.
 *
 * Live games only. A game marked over meanwhile (its ten already let go) is
 * refused and pointed at the give-up, its own action (giveUpOnResult): a
 * confirm dialog left open across a "Game over" press must never turn a
 * "requeue everyone" cancel into an irreversible give-up on a result that is
 * about to land.
 */
export async function cancelLobby(
  viewer: SessionUser,
  lobbyId?: string | null,
): Promise<InhouseActionResult> {
  if (viewer.role !== "ADMIN") return { ok: false, error: "Admins only" };
  const choice = await chooseActionLobby(
    prisma,
    viewer,
    INHOUSE_ACTIVE_STATUSES,
    lobbyId,
  );
  if (choice.id === null) {
    return {
      ok: false,
      error: choice.ambiguous ? WHICH_GAME : "No active lobby",
    };
  }
  const lobby = await prisma.inhouseLobby.findFirst({
    where: { id: choice.id, status: { in: INHOUSE_ACTIVE_STATUSES } },
  });
  if (!lobby) {
    const markedOver = await prisma.inhouseLobby.count({
      where: { id: choice.id, status: INHOUSE_STATUS.AWAITING_RESULT },
    });
    return {
      ok: false,
      error: markedOver ? markedOverCancelRefusal(choice.id) : "No active lobby",
    };
  }
  const players = await prisma.inhouseLobbyPlayer.findMany({
    where: { lobbyId: lobby.id },
    select: {
      userId: true,
      mmr: true,
      queuedAt: true,
      user: { select: { inhouseMmr: true } },
    },
  });
  const requeuePlayers = [...players].sort(
    (a, b) =>
      a.queuedAt.getTime() - b.queuedAt.getTime() ||
      a.userId.localeCompare(b.userId),
  );
  const cancelled = await prisma.$transaction(async (tx) => {
    // Guarded transition: if the result landed between the admin's read and
    // this write (auto-detect closing the lobby mid-confirm-dialog), the
    // cancel must lose — a played game keeps its result and nobody re-queues.
    const claim = await tx.inhouseLobby.updateMany({
      where: {
        id: lobby.id,
        status: { in: INHOUSE_ACTIVE_STATUSES },
      },
      data: {
        status: INHOUSE_STATUS.CANCELLED,
        pickTeam: null,
        pickEndsAt: null,
        endReason: adminCancelReason(viewer.name, lobby.status),
      },
    });
    if (claim.count === 0) return false;
    // Put everyone back in the queue so a cancelled lobby (wrong captains,
    // someone AFK, …) re-forms with a fresh vote instead of stranding 10
    // players. The heartbeat is backdated: players still on the page
    // re-confirm on their next poll, while the ghosts that likely caused the
    // cancel never do — so the same lobby can't instantly re-form around them.
    // Everyone but a player an admin banned, read after the claim (see
    // failReadyCheck: the ban writes this lobby's row).
    const banned = await bannedUserIds(
      tx,
      requeuePlayers.map((p) => p.userId),
    );
    const requeueing = requeuePlayers.filter((p) => !banned.has(p.userId));
    const now = Date.now();
    const expired = await expireStaticQueue(tx, now);
    const idleExpiresAt = queueIdleDeadline(now);
    if (expired.count > 0 || requeueing.length > 0) {
      await refreshQueueIdleDeadline(tx, now);
    }
    for (const [i, p] of requeueing.entries()) {
      await tx.inhouseQueueEntry.upsert({
        where: { userId: p.userId },
        create: {
          userId: p.userId,
          // An admin's inhouse MMR saved since the game formed beats the
          // game's snapshot, as it would at a join.
          mmr: adminInhouseMmr(p.user.inhouseMmr) ?? p.mmr,
          // Stagger joins so queue order stays deterministic.
          joinedAt: new Date(now + i),
          lastSeenAt: requeueLastSeenAt(now),
          idleExpiresAt,
        },
        update: {
          lastSeenAt: requeueLastSeenAt(now),
          idleExpiresAt,
        },
      });
    }
    return true;
  });
  if (!cancelled) {
    // Lost to a rival: say which, since a game marked over meanwhile can still
    // be given up on, and a result can't be cancelled at all.
    const current = await prisma.inhouseLobby.findUnique({
      where: { id: lobby.id },
      select: { status: true },
    });
    return {
      ok: false,
      error:
        current?.status === INHOUSE_STATUS.AWAITING_RESULT
          ? markedOverCancelRefusal(lobby.id)
          : "The lobby just finished — its result is in, nothing to cancel.",
    };
  }
  // A cancelled game's bot lets go of its Dota lobby: a ready lobby that
  // players still sit in would otherwise hold the bot until its idle clock
  // ran out, answering BUSY to the next game.
  releaseInhouseBotAfterClose(lobby.id);
  // Every successful admin cancellation is destructive and therefore gets an
  // audit row. Written after the claim so a losing cancel logs nothing.
  await logAdminAction({
    action: "cancelLobby",
    // The room's "#1234" code names the game; two can be live.
    summary: `Cancelled inhouse #${inhouseLobbyCode(lobby.id)} (${lobby.status}) with ${players.length} player(s)`,
  });
  return { ok: true };
}

/**
 * Admin: give up on a game marked over whose result will never come (no
 * ticket, private match data). It goes CANCELLED with a reason and nobody
 * requeues: its ten were let go at "Game over" and may be queued or in
 * another live game, where a queue row would put them in two places at once.
 * Its own action (`giveup`, from the room's "Result on the way" card), always
 * naming its game, since it can't be undone. Claimed on the exact status, so a
 * result that lands first wins and keeps its game.
 */
export async function giveUpOnResult(
  viewer: SessionUser,
  lobbyId?: string | null,
): Promise<InhouseActionResult> {
  if (viewer.role !== "ADMIN") return { ok: false, error: "Admins only" };
  if (!lobbyId) {
    return { ok: false, error: "Name the game to give up on" };
  }
  const pending = await prisma.inhouseLobby.count({
    where: { id: lobbyId, status: INHOUSE_STATUS.AWAITING_RESULT },
  });
  if (!pending) {
    return { ok: false, error: "That game's result isn't pending" };
  }
  // Seam: the result landing between the read above and this claim.
  await raceHook("inhouse.giveUpOnResult.beforeClaim");
  const endReason = adminCancelReason(
    viewer.name,
    INHOUSE_STATUS.AWAITING_RESULT,
  );
  const claim = await prisma.inhouseLobby.updateMany({
    where: { id: lobbyId, status: INHOUSE_STATUS.AWAITING_RESULT },
    data: { status: INHOUSE_STATUS.CANCELLED, endReason },
  });
  if (claim.count === 0) {
    return {
      ok: false,
      error: "That game's result just came in, so there is nothing to give up on.",
    };
  }
  releaseInhouseBotAfterClose(lobbyId);
  await logAdminAction({
    action: "cancelLobby",
    summary: `Gave up on the result of inhouse #${inhouseLobbyCode(lobbyId)} (marked over; nobody requeued)`,
  });
  return { ok: true };
}

type PlayerView = {
  userId: string;
  name: string;
  avatar: string | null;
  rankTier: number | null;
  mmr: number;
  pickIndex: number | null;
  /** Inhouse W-L, so captains can draft on record (null = no games yet). */
  record: { wins: number; losses: number; games: number } | null;
  /**
   * The positions they play ("" = none known), read live: their inhouse
   * choice, most wanted first ("2,3,1"), else their latest league signup's
   * (an unordered set).
   */
  roles: string;
  /** `roles` is their own inhouse choice, so its order is their preference. */
  rolesRanked: boolean;
};

// The shape of a lobby-player row (with its joined user) that we read from.
type LobbyPlayerRow = {
  userId: string;
  mmr: number;
  pickIndex: number | null;
  queuedAt: Date;
  // Record snapshot frozen at lobby formation.
  wins: number;
  losses: number;
  games: number;
  user: {
    name: string;
    avatar: string | null;
    rankTier: number | null;
    inhouseRoles: string | null;
  };
};

/** A game marked over whose result is on the way, as the room shows it. */
type PendingResultView = {
  id: string;
  /** "#1234": a pending game's slot may already be the next game's. */
  code: string;
  finishedAt: number | null;
  /** The last OpenDota scan (epoch ms), or null if none ran yet. */
  lastCheckedAt: number | null;
  /** When the scan gives up on it (epoch ms). */
  givesUpAt: number | null;
  /** Radiant first; names only, enough to tell two games apart. */
  sides: { isRadiant: boolean; names: string[] }[];
  /** The viewer played in it. */
  mine: boolean;
  /** "Check now" and "Record by match ID": its players and admins. */
  canRecord: boolean;
  /** Give up on its result: admins. */
  canCancel: boolean;
};

type VoteCandidate = PlayerView & {
  wins: number;
  losses: number;
  winRate: number;
  games: number;
  nominations: number;
  /**
   * When this player joined the LOBBY (epoch ms). Carried so the room can rank
   * the vote previews with `orderCaptains`, the same function resolveCaptainVote
   * installs captains with — its final tiebreak is earliest-queued, and without
   * this field the client could only approximate it.
   */
  joinedAt: number;
};

type VoteBlock = {
  candidates: VoteCandidate[];
  methodTallies: { VOTE: number; MMR: number; RECORD: number };
  votedCount: number;
  voterCount: number;
};

type ReadyCheckBlock = {
  acceptedCount: number;
  total: number;
  players: {
    userId: string;
    name: string;
    avatar: string | null;
    accepted: boolean;
  }[];
};

/**
 * The room's viewer-independent rows: everything a room reply is built from
 * except the viewer's own positions (loadViewerExtras). The same for every
 * viewer, so one read serves any of them.
 *
 * SERVER MEMORY ONLY. The lobby rows carry every player's captain-vote ballot
 * (votedMethod, votedNomineeId); only buildInhouseState may turn them into a
 * reply, where they leave as the viewer's own `myVote` and the tallies. Never
 * serialize, log or return these rows.
 *
 * `nowMs` opens the post-game banner window; a later build narrows it with
 * its own clock, so pass a time no later than the build's.
 */
export async function loadInhouseRoomRows(nowMs: number = Date.now()) {
  const [queue, lobbies, pending, recentResults, bans] = await Promise.all([
    prisma.inhouseQueueEntry.findMany({
      orderBy: [{ joinedAt: "asc" }, { userId: "asc" }],
      select: {
        userId: true,
        mmr: true,
        joinedAt: true,
        lastSeenAt: true,
        idleExpiresAt: true,
        user: {
          select: {
            name: true,
            avatar: true,
            rankTier: true,
            inhouseRoles: true,
          },
        },
      },
    }),
    // Every live game, in game order: the viewer's own is the room's lobby,
    // and the rest show read-only beside it.
    prisma.inhouseLobby.findMany({
      where: { status: { in: INHOUSE_ACTIVE_STATUSES } },
      orderBy: [{ slot: "asc" }, { createdAt: "asc" }, { id: "asc" }],
      select: {
        id: true,
        slot: true,
        status: true,
        acceptEndsAt: true,
        voteEndsAt: true,
        pickTeam: true,
        pickEndsAt: true,
        radiantTeam: true,
        winnerTeam: true,
        createdAt: true,
        startedAt: true,
        startedBy: { select: { name: true } },
        players: {
          select: {
            userId: true,
            team: true,
            isCaptain: true,
            pickIndex: true,
            mmr: true,
            acceptedAt: true,
            votedMethod: true,
            votedNomineeId: true,
            wins: true,
            losses: true,
            games: true,
            queuedAt: true,
            user: {
              select: {
                name: true,
                avatar: true,
                rankTier: true,
                inhouseRoles: true,
              },
            },
          },
        },
      },
    }),
    // Games marked over, results on the way, oldest first (a night has a
    // handful). Not live, so not in lobbyRows: their ten are free, but "Check
    // now", the match-id paste and an admin's give-up still need a place to
    // live (the viewer's own cards, every one for an admin), and every
    // viewer's page refreshes when one lands (their ids).
    prisma.inhouseLobby.findMany({
      where: { status: INHOUSE_STATUS.AWAITING_RESULT },
      orderBy: [{ finishedAt: "asc" }, { id: "asc" }],
      select: {
        id: true,
        finishedAt: true,
        detectedAt: true,
        radiantTeam: true,
        players: {
          select: {
            userId: true,
            team: true,
            user: { select: { name: true, inhouseRoles: true } },
          },
        },
      },
    }),
    // Personal end-of-game payoff: the active-statuses query above drops a
    // COMPLETED lobby instantly, so the room would silently snap to the
    // queue. The games completed inside the banner window (a night has a
    // handful), newest first; buildInhouseState shows a viewer the newest
    // one they played. `completedAt` is immutable result time; `updatedAt` is
    // deliberately not used because any later write to the row would
    // resurface an old game as the newest banner.
    prisma.inhouseLobby.findMany({
      where: {
        status: INHOUSE_STATUS.COMPLETED,
        completedAt: { gte: new Date(nowMs - INHOUSE.LAST_RESULT_WINDOW_MS) },
      },
      orderBy: [{ completedAt: "desc" }, { id: "desc" }],
      select: {
        id: true,
        completedAt: true,
        winnerTeam: true,
        radiantTeam: true,
        radiantScore: true,
        direScore: true,
        eloDeltas: true,
        // The result card: both sides by name, and the MVP and grades from
        // the box score. A handful of rows, only inside the banner window.
        boxScore: true,
        durationSecs: true,
        players: {
          orderBy: [{ pickIndex: "asc" }, { id: "asc" }],
          select: {
            userId: true,
            team: true,
            isCaptain: true,
            user: { select: { name: true } },
          },
        },
      },
    }),
    // The inhouse bans running now, for the Discord board (boardInputFrom),
    // judged again at each build's own clock so one that ends meanwhile goes.
    loadActiveInhouseBanRows(prisma, nowMs),
  ]);

  // Positions, read live. A player who never chose inhouse roles shows their
  // latest league signup's: one batched read, and none at all once everyone
  // shown has chosen. Pending games' players are in the batch so a viewer
  // whose only game is marked over still needs no read of their own.
  const signupRoles: { userId: string; roles: string }[] = [];
  {
    const unset = new Set<string>();
    for (const q of queue) if (q.user.inhouseRoles == null) unset.add(q.userId);
    for (const l of lobbies) {
      for (const p of l.players) {
        if (p.user.inhouseRoles == null) unset.add(p.userId);
      }
    }
    for (const g of pending) {
      for (const p of g.players) {
        if (p.user.inhouseRoles == null) unset.add(p.userId);
      }
    }
    if (unset.size > 0) {
      const regs = await prisma.registration.findMany({
        where: { userId: { in: [...unset] }, roles: { not: "" } },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: { userId: true, roles: true },
      });
      const seen = new Set<string>();
      for (const r of regs) {
        if (seen.has(r.userId)) continue;
        seen.add(r.userId);
        signupRoles.push({ userId: r.userId, roles: r.roles });
      }
    }
  }

  // The 1v1 queue and duels (inhouse-duel-room.ts), after the 5v5's reads:
  // the reply's additive `duel` block (buildDuelState) is built from them.
  const duel = await loadDuelRoomRows(nowMs);

  return { queue, lobbies, pending, recentResults, signupRoles, duel, bans };
}

export type InhouseRoomRows = Awaited<ReturnType<typeof loadInhouseRoomRows>>;

/**
 * The viewer's own positions: their inhouse choice, and their latest signup's
 * when they never chose. Null signed out, or when their user row is gone.
 */
export type InhouseViewerExtras = {
  inhouseRoles: string | null;
  signupRoles: string | undefined;
} | null;

/** The viewer's joined user row, when the room rows already hold it. */
function viewerUserInRows(
  userId: string,
  rows: InhouseRoomRows,
): { inhouseRoles: string | null } | null {
  for (const q of rows.queue) if (q.userId === userId) return q.user;
  for (const l of rows.lobbies) {
    for (const p of l.players) if (p.userId === userId) return p.user;
  }
  for (const g of rows.pending) {
    for (const p of g.players) if (p.userId === userId) return p.user;
  }
  return null;
}

/**
 * The per-viewer part of a room reply. No read at all when the viewer is in
 * the rows (queued, in a live game, or in a game marked over): the batch
 * already holds their signup roles. Otherwise their User row and, only when
 * they never chose, the same Registration row the batch would have picked.
 */
export async function loadViewerExtras(
  viewer: SessionUser | null,
  rows: InhouseRoomRows,
): Promise<InhouseViewerExtras> {
  if (!viewer) return null;
  const known = viewerUserInRows(viewer.id, rows);
  if (known) {
    return {
      inhouseRoles: known.inhouseRoles,
      signupRoles: rows.signupRoles.find((r) => r.userId === viewer.id)?.roles,
    };
  }
  const user = await prisma.user.findUnique({
    where: { id: viewer.id },
    select: { inhouseRoles: true },
  });
  if (!user) return null;
  if (user.inhouseRoles != null) {
    return { inhouseRoles: user.inhouseRoles, signupRoles: undefined };
  }
  const reg = await prisma.registration.findFirst({
    where: { userId: viewer.id, roles: { not: "" } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    select: { roles: true },
  });
  return { inhouseRoles: null, signupRoles: reg?.roles };
}

/**
 * The Discord queue board's input from the room rows. lobbyView is shared
 * with loadBoardSnapshot so the two builders can never describe the same
 * lobby differently (a disagreement would make the two paths repaint each
 * other's digest in a loop). Both list the live games in game order and the
 * present names in queue order.
 */
export function boardInputFrom(
  rows: InhouseRoomRows,
  nowMs: number,
): BoardSnapshotInput {
  const presentEntries = rows.queue.filter(
    (q) => queuePresence(q.lastSeenAt.getTime(), nowMs) === "present",
  );
  return {
    presentNames: presentEntries.map((q) => q.user.name),
    awayCount: rows.queue.length - presentEntries.length,
    lobbySize: INHOUSE.LOBBY_SIZE,
    lobbies: rows.lobbies.map(lobbyView),
    bans: activeInhouseBans(rows.bans, nowMs).map(boardBanView),
    siteUrl: resolveSiteUrl(),
    nowMs,
  };
}

/**
 * Everything the inhouse room client needs, tailored to the viewing user.
 * PURE: no read, no write, no clock but `nowMs`. The one place ballots turn
 * into a reply (the viewer's own `myVote` and the tallies).
 */
export function buildInhouseState(
  viewer: SessionUser | null,
  rows: InhouseRoomRows,
  extras: InhouseViewerExtras,
  nowMs: number,
) {
  const { queue, lobbies: lobbyRows, pending: pendingRows } = rows;
  const isAdmin = viewer?.role === "ADMIN";
  const signupRoles = new Map<string, string>(
    rows.signupRoles.map((r) => [r.userId, r.roles]),
  );
  const rolesOf = (userId: string, own: string | null) => {
    const { roles, source } = effectiveInhouseRoles(
      own,
      signupRoles.get(userId),
    );
    return { roles, rolesRanked: source === "inhouse" };
  };

  // Records were snapshotted onto the player rows at lobby formation — the
  // vote and draft views read them without a history scan on every poll.
  const now = nowMs;
  const toView = (p: LobbyPlayerRow): PlayerView => ({
    userId: p.userId,
    name: p.user.name,
    avatar: p.user.avatar,
    rankTier: p.user.rankTier,
    mmr: p.mmr,
    pickIndex: p.pickIndex,
    record:
      p.games > 0 ? { wins: p.wins, losses: p.losses, games: p.games } : null,
    ...rolesOf(p.userId, p.user.inhouseRoles),
  });

  type LobbyRowFull = (typeof lobbyRows)[number];
  type LobbyStateView = {
    id: string;
    /** The game's number (1..MAX_LIVE_GAMES): its voice channels and lobby name. */
    slot: number;
    status: string;
    acceptEndsAt: number | null;
    voteEndsAt: number | null;
    pickTeam: number | null;
    pickEndsAt: number | null;
    radiantTeam: number;
    winnerTeam: number | null;
    startedAt: number | null;
    startedByName: string | null;
    /**
     * When the automatic OpenDota scan starts looking for this game's result
     * (epoch ms; null outside READY/IN_PROGRESS) — inhouseDetectWindow, the
     * same clock maybeAutoDetectResult waits on.
     */
    scanOpensAt: number | null;
    onClockCaptain: { userId: string; name: string } | null;
    teams: {
      team: number;
      isRadiant: boolean;
      captain: PlayerView | null;
      players: PlayerView[];
    }[];
    pool: PlayerView[];
    vote: VoteBlock | null;
    readyCheck: ReadyCheckBlock | null;
  };

  const buildLobbyView = (lobbyRow: LobbyRowFull): LobbyStateView => {
    const buildTeam = (team: number) => {
      const members = lobbyRow.players.filter((p) => p.team === team);
      const captain = members.find((p) => p.isCaptain) ?? null;
      const picks = members
        .filter((p) => !p.isCaptain)
        .sort((a, b) => (a.pickIndex ?? 0) - (b.pickIndex ?? 0));
      return {
        team,
        isRadiant: lobbyRow.radiantTeam === team,
        captain: captain ? toView(captain) : null,
        players: picks.map(toView),
      };
    };
    const onClock = lobbyRow.pickTeam
      ? lobbyRow.players.find(
          (p) => p.team === lobbyRow.pickTeam && p.isCaptain,
        )
      : null;

    let vote: VoteBlock | null = null;
    if (lobbyRow.status === INHOUSE_STATUS.CAPTAIN_VOTE) {
      const nominations = new Map<string, number>();
      const methodTallies = { VOTE: 0, MMR: 0, RECORD: 0 };
      for (const p of lobbyRow.players) {
        if (p.votedNomineeId) {
          nominations.set(
            p.votedNomineeId,
            (nominations.get(p.votedNomineeId) ?? 0) + 1,
          );
        }
        if (p.votedMethod && p.votedMethod in methodTallies) {
          methodTallies[p.votedMethod as keyof typeof methodTallies] += 1;
        }
      }
      const candidates: VoteCandidate[] = lobbyRow.players
        .map((p) => ({
          ...toView(p),
          wins: p.wins,
          losses: p.losses,
          winRate: p.games > 0 ? p.wins / p.games : 0,
          games: p.games,
          nominations: nominations.get(p.userId) ?? 0,
          joinedAt: p.queuedAt.getTime(),
        }))
        .sort((a, b) => b.mmr - a.mmr || a.name.localeCompare(b.name));
      vote = {
        candidates,
        methodTallies,
        votedCount: lobbyRow.players.filter((p) => p.votedMethod).length,
        voterCount: lobbyRow.players.length,
      };
    }

    // The accept grid: who's in, who has pressed ACCEPT (sorted so pending
    // players surface first — the ones everyone is waiting on).
    let readyCheck: ReadyCheckBlock | null = null;
    if (lobbyRow.status === INHOUSE_STATUS.READY_CHECK) {
      const players = lobbyRow.players
        .map((p) => ({
          userId: p.userId,
          name: p.user.name,
          avatar: p.user.avatar,
          accepted: p.acceptedAt != null,
        }))
        .sort(
          (a, b) =>
            Number(a.accepted) - Number(b.accepted) ||
            a.name.localeCompare(b.name),
        );
      readyCheck = {
        acceptedCount: players.filter((p) => p.accepted).length,
        total: players.length,
        players,
      };
    }

    return {
      id: lobbyRow.id,
      slot: lobbyRow.slot,
      status: lobbyRow.status,
      acceptEndsAt: lobbyRow.acceptEndsAt
        ? lobbyRow.acceptEndsAt.getTime()
        : null,
      voteEndsAt: lobbyRow.voteEndsAt ? lobbyRow.voteEndsAt.getTime() : null,
      pickTeam: lobbyRow.pickTeam,
      pickEndsAt: lobbyRow.pickEndsAt ? lobbyRow.pickEndsAt.getTime() : null,
      radiantTeam: lobbyRow.radiantTeam,
      winnerTeam: lobbyRow.winnerTeam,
      startedAt: lobbyRow.startedAt ? lobbyRow.startedAt.getTime() : null,
      startedByName: lobbyRow.startedBy?.name ?? null,
      scanOpensAt:
        inhouseDetectWindow({
          status: lobbyRow.status,
          createdAtMs: lobbyRow.createdAt.getTime(),
          startedAtMs: lobbyRow.startedAt?.getTime() ?? null,
        })?.opensAtMs ?? null,
      onClockCaptain: onClock
        ? { userId: onClock.userId, name: onClock.user.name }
        : null,
      teams: [buildTeam(1), buildTeam(2)],
      pool: lobbyRow.players
        .filter((p) => p.team === null)
        .sort(
          (a, b) =>
            b.mmr - a.mmr ||
            a.queuedAt.getTime() - b.queuedAt.getTime() ||
            a.userId.localeCompare(b.userId),
        )
        .map(toView),
      vote,
      readyCheck,
    };
  };

  // A player is in at most one live lobby: that one is the room's lobby, and
  // every flag in `me` is about it. A spectator has none.
  const myLobbyRow = viewer
    ? (lobbyRows.find((l) => l.players.some((p) => p.userId === viewer.id)) ??
      null)
    : null;
  const lobby = myLobbyRow ? buildLobbyView(myLobbyRow) : null;
  const otherLobbies = lobbyRows
    .filter((l) => l !== myLobbyRow)
    .map(buildLobbyView);

  const myLobbyPlayer = viewer
    ? (myLobbyRow?.players.find((p) => p.userId === viewer.id) ?? null)
    : null;
  const inQueue = viewer ? queue.some((q) => q.userId === viewer.id) : false;
  const inLobby = !!myLobbyPlayer;
  const isCaptain = !!myLobbyPlayer?.isCaptain;
  const myTeam = myLobbyPlayer?.team ?? null;

  const myVote = myLobbyPlayer?.votedMethod
    ? {
        method: myLobbyPlayer.votedMethod as CaptainMethod,
        nomineeId: myLobbyPlayer.votedNomineeId,
      }
    : null;

  // Personal end-of-game payoff, from the rows' recent results (see
  // loadInhouseRoomRows): the live-games read drops a COMPLETED lobby
  // instantly, so without it the room would silently snap to the queue.
  let lastResult: null | {
    lobbyId: string;
    winnerSide: "Radiant" | "Dire";
    radiantScore: number;
    direScore: number;
    myTeamWon: boolean;
    eloDelta: number;
    /** Both sides, Radiant first, with each player's Elo change. */
    teams: [ResultCardTeam, ResultCardTeam];
    /** The game's MVP from its box score, or null (never a guess). */
    mvp: { userId: string; name: string; hero: string | null } | null;
    /** Everyone's grade and the viewer's own; null for an ungraded game. */
    grades: ResultCardGrades | null;
  } = null;
  if (viewer) {
    // The newest game in the window that the viewer played. A newest game
    // with no winner shows nothing: there is no fallback to an older one.
    const recent =
      rows.recentResults.find(
        (r) =>
          r.completedAt != null &&
          r.completedAt.getTime() >= now - INHOUSE.LAST_RESULT_WINDOW_MS &&
          r.players.some((pl) => pl.userId === viewer.id),
      ) ?? null;
    if (recent && recent.winnerTeam != null) {
      let eloDelta = 0;
      try {
        const map = JSON.parse(recent.eloDeltas) as Record<string, unknown>;
        const v = map[viewer.id];
        if (typeof v === "number" && Number.isFinite(v)) eloDelta = v;
      } catch {
        // Malformed JSON — show the result without a delta.
      }
      const myPlayer = recent.players.find((pl) => pl.userId === viewer.id);
      lastResult = {
        lobbyId: recent.id,
        winnerSide:
          recent.winnerTeam === recent.radiantTeam ? "Radiant" : "Dire",
        radiantScore: recent.radiantScore ?? 0,
        direScore: recent.direScore ?? 0,
        myTeamWon: myPlayer?.team === recent.winnerTeam,
        eloDelta,
        teams: resultCardTeams({
          players: recent.players.map((pl) => ({
            userId: pl.userId,
            team: pl.team,
            isCaptain: pl.isCaptain,
            name: pl.user.name,
          })),
          radiantTeam: recent.radiantTeam,
          winnerTeam: recent.winnerTeam,
          eloDeltas: recent.eloDeltas,
        }),
        mvp: resultCardMvp({
          boxScore: recent.boxScore,
          radiantWin: recent.winnerTeam === recent.radiantTeam,
        }),
        grades: resultCardGrades({
          boxScore: recent.boxScore,
          viewerId: viewer.id,
          durationSecs: recent.durationSecs,
        }),
      };
    }
  }

  const pendingResults: PendingResultView[] = pendingRows.flatMap((row) => {
    const mine = !!viewer && row.players.some((p) => p.userId === viewer.id);
    if (!mine && !isAdmin) return [];
    const side = (team: number) => ({
      isRadiant: row.radiantTeam === team,
      names: row.players
        .filter((p) => p.team === team)
        .map((p) => p.user.name),
    });
    const radiant = row.radiantTeam === 2 ? 2 : 1;
    return {
      id: row.id,
      code: inhouseLobbyCode(row.id),
      finishedAt: row.finishedAt ? row.finishedAt.getTime() : null,
      lastCheckedAt: row.detectedAt ? row.detectedAt.getTime() : null,
      givesUpAt: row.finishedAt
        ? row.finishedAt.getTime() +
          INHOUSE.ABANDON_AWAITING_RESULT_HOURS * 3_600_000
        : null,
      sides: [side(radiant), side(radiant === 1 ? 2 : 1)],
      mine,
      canRecord: mine || isAdmin,
      canCancel: isAdmin,
    };
  });

  // Long-unseen or freshly requeued players retain their position while
  // waiting to reconfirm. Ordinary background tabs keep counting for hours.
  const presentEntries = queue.filter(
    (q) => queuePresence(q.lastSeenAt.getTime(), now) === "present",
  );
  const presentCount = presentEntries.length;

  return {
    now,
    lobbySize: INHOUSE.LOBBY_SIZE,
    teamSize: INHOUSE.TEAM_SIZE,
    pickSeconds: INHOUSE.PICK_SECONDS,
    voteSeconds: INHOUSE.VOTE_SECONDS,
    acceptSeconds: INHOUSE.ACCEPT_SECONDS,
    lastResult,
    /** Live games right now, and how many can run at once. */
    liveGames: lobbyRows.length,
    maxLiveGames: INHOUSE.MAX_LIVE_GAMES,
    needed: playersNeeded(presentCount),
    queue: queue.map((q) => ({
      userId: q.userId,
      name: q.user.name,
      avatar: q.user.avatar,
      rankTier: q.user.rankTier,
      mmr: q.mmr,
      ...rolesOf(q.userId, q.user.inhouseRoles),
      away: queuePresence(q.lastSeenAt.getTime(), now) === "away",
    })),
    lobby,
    /** The other live games, read-only for this viewer, in game order. */
    otherLobbies,
    /**
     * Games marked over whose result is on the way: the viewer's own (every
     * one for an admin), oldest first. Never live, so never `lobby`.
     */
    pendingResults,
    /**
     * Every game marked over, by id only, for anyone: the room refreshes the
     * page below when one leaves (its result landed, or it was given up on).
     */
    pendingResultIds: pendingRows.map((row) => row.id),
    me: {
      userId: viewer?.id ?? null,
      isLoggedIn: !!viewer,
      isAdmin: viewer?.role === "ADMIN",
      inQueue,
      inLobby,
      myTeam,
      isCaptain,
      isOnClock:
        lobby?.status === INHOUSE_STATUS.DRAFTING &&
        isCaptain &&
        myTeam === lobby.pickTeam,
      canVote: lobby?.status === INHOUSE_STATUS.CAPTAIN_VOTE && inLobby,
      myVote,
      // Ready check: can this viewer accept, and have they already?
      canAccept: lobby?.status === INHOUSE_STATUS.READY_CHECK && inLobby,
      hasAccepted: myLobbyPlayer?.acceptedAt != null,
      canJoin: !!viewer && !inQueue && !inLobby,
      canStart:
        lobby?.status === INHOUSE_STATUS.READY &&
        (inLobby || viewer?.role === "ADMIN"),
      // A lobby is being played from the moment teams lock, Start or not.
      canRecord:
        !!lobby &&
        INHOUSE_PLAYING_STATUSES.includes(lobby.status as never) &&
        (inLobby || viewer?.role === "ADMIN"),
      // Who may press "Game over"; inhouseGameOverOpen (lobby.scanOpensAt and
      // the server clock) says when, in the room and in finishGame alike.
      canFinish:
        !!lobby &&
        INHOUSE_PLAYING_STATUSES.includes(lobby.status as never) &&
        (inLobby || viewer?.role === "ADMIN"),
      canCancel: !!lobby && viewer?.role === "ADMIN",
      /** The viewer's positions and where they came from (null signed out). */
      roles:
        viewer && extras
          ? effectiveInhouseRoles(extras.inhouseRoles, extras.signupRoles)
          : null,
    },
    /**
     * The 1v1 mid queue and duels (buildDuelState, inhouse-duel.ts): a
     * separate block, after every 5v5 field. Its MMR-cap refusal is the
     * page's own `joinRefusal` prop (the same rule), so a poll reads nothing
     * more for it; joinDuelQueue refuses the same.
     */
    duel: buildDuelState(
      viewer,
      rows.duel,
      { in5v5: inLobby, mmrRefusal: null },
      now,
    ),
  };
}

/** Everything the inhouse room client needs, tailored to the viewing user. */
export async function getInhouseState(
  viewer: SessionUser | null,
  /**
   * `runMaintenance: false` turns this into a side-effect-free spectator
   * snapshot. Anonymous traffic must never be able to advance a lobby, call
   * OpenDota, or edit Discord; the leased one-minute worker and
   * authenticated room participants retain those recovery paths.
   *
   * Set `syncBoard: false` on the mutation path so a button press never waits
   * on Discord — see the board sync at the bottom of this function.
   */
  {
    runMaintenance = true,
    syncBoard = true,
    detectResults = true,
  }: {
    runMaintenance?: boolean;
    syncBoard?: boolean;
    /** Room HTTP polls use the leased worker for automatic OpenDota scans. */
    detectResults?: boolean;
  } = {},
) {
  // Heartbeat before forming: the polling viewer must count as present.
  if (viewer) await touchQueueHeartbeat(viewer.id);
  if (runMaintenance) {
    try {
      // Abandoned lobbies first: each frees a game slot, so maybeFormLobby
      // can form the next game on this poll instead of the one after.
      await resolveAbandonedLobby();
      await maybeFormLobby();
      await resolveReadyCheck();
      await resolveCaptainVote();
      await resolveStalledPick();
      if (detectResults) await maybeAutoDetectResult();
    } finally {
      // Rule P: one unconditional publish for the whole chain, before the
      // reads and the board edit below (a resolver's own result says nothing
      // about writes such as the queue reset or a restored pick turn). In a
      // finally: when a later resolver throws, the earlier ones' commits are
      // still announced. It never throws, so the original error propagates.
      await publishInhouseRoomChange();
    }
  }

  const rows = await loadInhouseRoomRows(Date.now());
  const extras = await loadViewerExtras(viewer, rows);
  const now = Date.now();

  // Keep the pinned Discord board in step. Everything it needs is already
  // loaded, so an enabled board costs one Setting read per poll and an edit
  // only when the rendered state actually moved; a board that was never set up
  // costs the read alone. Awaited on purpose — Vercel kills orphaned work
  // after the response, so a fire-and-forget edit would land at random.
  //
  // ONLY ON THE POLL PATH (`syncBoard`, default on). /api/inhouse answers
  // every MUTATION with this same state payload, so without the opt-out the
  // player who pressed ACCEPT is precisely the request that renders the
  // changed digest, wins the throttle claim and then blocks on Discord for up
  // to 2.5s — on the accept/vote/pick clocks, where seconds are the whole
  // point. The route passes syncBoard:false there; that client's own poll
  // lands ~250ms later (act() nudges the loop via bumpPollRef) and carries the
  // board instead, on a request nobody is waiting on.
  if (syncBoard) {
    await syncInhouseBoard(boardInputFrom(rows, now));
  }

  return buildInhouseState(viewer, rows, extras, now);
}

export type InhouseState = ReturnType<typeof buildInhouseState>;
