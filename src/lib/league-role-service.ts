import { randomUUID } from "node:crypto";
import { prisma } from "./prisma";
import { claimThrottle, getSetting, setSetting } from "./settings";
import { runAfterResponse } from "./after-response";
import {
  fetchGuildMember,
  type RoleChange,
  type RoleConfig,
} from "./discord-roles";
import { discordMutationsAllowed } from "./discord-mutation-policy";
import {
  leagueRoleLedgerStored,
  leagueRoleLiveStep,
  leagueRolePlan,
  leagueRolePlanEmpty,
  ledgerAfterWrites,
  parseLeagueRoleLedger,
  presumeLeagueRoleHeld,
  serializeLeagueRoleLedger,
  type LeagueRoleLedger,
  type LeagueRoleLive,
  type LeagueRoleSyncCounts,
  type LeagueRoleTargets,
  type LeagueRoleWrite,
} from "./league-role";

// The engine behind every Discord role the site keeps in step with the
// league: Standin (standin-role-service.ts) and Captain
// (captain-role-service.ts). Each role hands it a spec (its rule's targets,
// its Setting keys, its config and its write); the engine runs the same two
// ways in for each:
//
//  1. AUTOMATIC. A pass (`syncLeagueRole`) reads the rule's answer and the
//     role's ledger and writes only the difference, so a quiet league costs
//     a few reads and no Discord request. `refreshLeagueRoles`
//     (discord-league-roles.ts) runs one per role after the response of
//     every admin action and of the player actions that change who signed up
//     or who is linked, after the draft completes and after a Discord link;
//     the worker looks after a pass that changed the league (a crowned
//     champion arrives that way) and otherwise every
//     LEAGUE_ROLE_IDLE_CHECK_SECONDS.
//  2. THE ADMIN'S "Sync … role now" (`reconcileLeagueRole`): a live read of
//     every member the rule knows about and everyone in the ledger, fixing
//     whatever differs, the ledger rewritten from what it saw. It is how
//     hand edits in Discord come into line.
//
// Every write goes through discord-roles.ts after the commit, behind
// discordMutationsAllowed() (each role's config is null where writes are
// off). "not-a-member" is not an error: they get it when they join.

/** Spam floor between automatic passes of one role that write to Discord. */
export const LEAGUE_ROLE_MIN_SECONDS = 5;
/** How often the worker looks when its pass changed nothing in the league. */
export const LEAGUE_ROLE_IDLE_CHECK_SECONDS = 600;
/** At most this many role writes in one automatic pass; the rest wait for
 *  the next one (setting a role for the first time gives it to everyone). */
export const LEAGUE_ROLE_MAX_WRITES = 60;
/** An automatic pass stops starting writes after this long. */
export const LEAGUE_ROLE_PASS_MS = 15_000;
/** The admin sync's budget: a whole season's signups, paced reads. */
export const LEAGUE_ROLE_SYNC_MS = 25_000;
/** Concurrent member reads in the admin sync (the reach sweep's four). */
const SYNC_CONCURRENCY = 4;

/** One kept role, as the engine needs it. */
export type LeagueRoleSpec<T extends LeagueRoleTargets = LeagueRoleTargets> = {
  /** The role's name in copy: "Standin", "Captain". */
  name: string;
  /** Its Settings: the ledger, the spam floor and the worker's idle look. */
  keys: { state: string; at: string; checkAt: string };
  /** Token, guild and role id, or null (no role, no bot, or writes off). */
  config: () => Promise<RoleConfig | null>;
  /** The role id alone, as saved (or defaulted); null = off. */
  roleId: () => Promise<string | null>;
  /** The rule applied to the league. */
  targets: () => Promise<T>;
  /** Add or remove it for one member (discord-roles.ts). */
  write: (discordId: string, on: boolean, cfg: RoleConfig) => Promise<RoleChange>;
  /**
   * A role id with no ledger yet starts by presuming `others` hold it, so the
   * first pass takes it off them. For a role that was given by hand before
   * the site kept it (Captain); without it a new role id starts empty and
   * leaves whoever holds it alone (Standin).
   */
  presumeOthersOnNewLedger: boolean;
};

export async function readLeagueRoleLedger(
  spec: Pick<LeagueRoleSpec, "keys">,
  roleId: string,
): Promise<LeagueRoleLedger> {
  return parseLeagueRoleLedger(await getSetting(spec.keys.state), roleId);
}

/**
 * Last write wins on purpose. Two passes that overlap (the spam floor keeps
 * that rare) write ledgers that may each miss the other's change; the next
 * pass sees the difference and repeats the write, which is idempotent. A
 * compare-and-swap would buy nothing a repeat doesn't.
 */
async function writeLedger(
  spec: Pick<LeagueRoleSpec, "keys">,
  ledger: LeagueRoleLedger,
): Promise<void> {
  await setSetting(spec.keys.state, serializeLeagueRoleLedger(ledger));
}

export type LeagueRoleSyncOutcome =
  | "off"
  | "unchanged"
  | "throttled"
  | "applied"
  | "partial"
  | "forbidden";

export type LeagueRoleSyncOptions = {
  nowMs?: number;
  deadlineAtMs?: number;
  /** Skip the absentee wait for these Discord ids (a player who just linked,
   *  and joined the server with it). */
  retryNow?: string[];
};

// A rejoin invalidates a prior grant even if this pass is throttled or the
// process stops before it reaches Discord. Each callback gets a new token;
// acknowledging an older rejoin must leave a later one for the next pass.
async function queueLeagueRoleRetries(spec: LeagueRoleSpec, ids: readonly string[]) {
  await Promise.all([...new Set(ids)].map((id) =>
    setSetting(`${spec.keys.state}:rejoin:${id}`, randomUUID()),
  ));
}

/**
 * One automatic pass: the rule against the ledger, then only the difference.
 * Safe to call after any write.
 */
export async function syncLeagueRole(
  spec: LeagueRoleSpec,
  options: LeagueRoleSyncOptions = {},
): Promise<LeagueRoleSyncOutcome> {
  const nowMs = options.nowMs ?? Date.now();
  const cfg = await spec.config();
  if (!cfg) return "off";
  if (options.retryNow?.length) await queueLeagueRoleRetries(spec, options.retryNow);
  const retryPrefix = `${spec.keys.state}:rejoin:`;
  const state = await prisma.setting.findMany({
    where: { OR: [{ key: spec.keys.state }, { key: { startsWith: retryPrefix } }] },
    select: { key: true, value: true },
  });
  // Read targets after outstanding rejoins, so a request observed here is
  // judged against the account link that produced it.
  const targets = await spec.targets();
  const holders = new Set(targets.holders);
  const pending = state.filter((row) => row.key.startsWith(retryPrefix));
  const raw = state.find((row) => row.key === spec.keys.state)?.value ?? null;
  let ledger = parseLeagueRoleLedger(raw, cfg.roleId);
  if (spec.presumeOthersOnNewLedger && !leagueRoleLedgerStored(raw, cfg.roleId)) {
    ledger = presumeLeagueRoleHeld(ledger, targets.others);
  }
  const returning = new Set(pending.map((row) => row.key.slice(retryPrefix.length)).filter((id) => holders.has(id)));
  ledger.held = ledger.held.filter((id) => !returning.has(id));
  for (const id of returning) delete ledger.away[id];

  const acknowledge = async (writes: LeagueRoleWrite[]) => {
    const finished = new Set(writes
      .filter((w) => w.outcome === "ok" || w.outcome === "not-a-member")
      .map((w) => w.discordId));
    const completed = pending.filter(({ key }) => {
      const id = key.slice(retryPrefix.length);
      return !holders.has(id) || finished.has(id);
    });
    if (completed.length) await prisma.setting.deleteMany({ where: { OR: completed } });
  };
  const plan = leagueRolePlan(targets.holders, ledger, nowMs);
  if (leagueRolePlanEmpty(plan)) {
    if (ledger.forbidden) {
      delete ledger.forbidden;
      await writeLedger(spec, ledger);
    }
    await acknowledge([]);
    return "unchanged";
  }
  if (!(await claimThrottle(spec.keys.at, LEAGUE_ROLE_MIN_SECONDS, nowMs))) {
    return "throttled";
  }
  const deadline = Math.min(
    options.deadlineAtMs ?? Infinity,
    Date.now() + LEAGUE_ROLE_PASS_MS,
  );
  const todo = [
    ...plan.take.map((discordId) => ({ discordId, on: false })),
    ...plan.give.map((discordId) => ({ discordId, on: true })),
  ];
  const writes: LeagueRoleWrite[] = [];
  let partial = false;
  for (const step of todo) {
    if (writes.length >= LEAGUE_ROLE_MAX_WRITES || Date.now() >= deadline) {
      partial = true;
      break;
    }
    const outcome = await spec.write(step.discordId, step.on, cfg);
    writes.push({ ...step, outcome });
    // A hierarchy refusal applies to every write; stop spending requests.
    if (outcome === "forbidden") {
      partial = true;
      break;
    }
  }
  const nextLedger = ledgerAfterWrites(ledger, writes, plan.forget, Date.now());
  const forbidden = writes.some((w) => w.outcome === "forbidden");
  if (forbidden || (ledger.forbidden && !writes.some((w) => w.outcome === "ok"))) {
    nextLedger.forbidden = true;
  }
  await writeLedger(spec, nextLedger);
  await acknowledge(writes);
  if (forbidden) return "forbidden";
  return partial || writes.some((w) => w.outcome === "failed")
    ? "partial"
    : "applied";
}

/**
 * Run a pass after the response of the write that just committed, so nobody
 * waits on Discord. A pass that loses the spam floor to a concurrent one
 * waits it out once and looks again: the winner may have read the league
 * before this write landed. Never throws.
 */
export async function refreshLeagueRole(
  spec: LeagueRoleSpec,
  options: { retryNow?: string[] } = {},
): Promise<void> {
  if (options.retryNow?.length) {
    try {
      if (!(await spec.config())) return;
      await queueLeagueRoleRetries(spec, options.retryNow);
    } catch {
      // The link is committed. Give the deferred pass one more chance to
      // persist the rejoin without blocking the OAuth callback on Discord.
      return runAfterResponse(() => syncLeagueRole(spec, options));
    }
  }
  return runAfterResponse(async () => {
    const first = await syncLeagueRole(spec);
    if (first !== "throttled") return;
    await new Promise((resolve) =>
      setTimeout(resolve, LEAGUE_ROLE_MIN_SECONDS * 1000 + 250),
    );
    await syncLeagueRole(spec);
  });
}

/**
 * The worker's look, once per pass. `changed` says the pass did something
 * the rule may follow (imported a game, which can crown a champion, sold a
 * lot, built a playoff round): then it always looks. Otherwise at most every
 * LEAGUE_ROLE_IDLE_CHECK_SECONDS, which also retries absentees and anything
 * a lost after-response pass left. Off costs no database read without a bot
 * token, one Setting read with one.
 */
export async function syncLeagueRoleFromWorker(
  spec: LeagueRoleSpec,
  changed: boolean,
  options: { nowMs?: number; deadlineAtMs?: number } = {},
): Promise<LeagueRoleSyncOutcome | "idle"> {
  const nowMs = options.nowMs ?? Date.now();
  const cfg = await spec.config();
  if (!cfg) return "off";
  if (
    !changed &&
    !(await claimThrottle(spec.keys.checkAt, LEAGUE_ROLE_IDLE_CHECK_SECONDS, nowMs))
  ) {
    return "idle";
  }
  return syncLeagueRole(spec, { nowMs, deadlineAtMs: options.deadlineAtMs });
}

// ---------------------------------------------------------------------------
// The admin's "Sync … role now"
// ---------------------------------------------------------------------------

export type LeagueRoleReconcile<T extends LeagueRoleTargets = LeagueRoleTargets> =
  | { ok: true; counts: LeagueRoleSyncCounts; targets: T }
  | { ok: false; error: string };

function liveRole(
  info: Awaited<ReturnType<typeof fetchGuildMember>>,
  roleId: string,
): LeagueRoleLive {
  if (info === null) return null;
  if (info.membership === "not-member") return "not-member";
  return info.roles.includes(roleId) ? "has" : "lacks";
}

/**
 * Read every member it checks live and fix what differs: the rule's holders
 * and others (with a linked Discord), plus everyone the ledger lists (a past
 * season's holders, an unlinked account). The ledger is rewritten from what
 * Discord said; where it said nothing, the old entry stands.
 */
export async function reconcileLeagueRole<T extends LeagueRoleTargets>(
  spec: LeagueRoleSpec<T>,
  options: { deadlineMs?: number; cfg?: RoleConfig } = {},
): Promise<LeagueRoleReconcile<T>> {
  if (!discordMutationsAllowed()) {
    return {
      ok: false,
      error:
        "Discord writes are off here (a preview or staging), so the live server's roles were not changed.",
    };
  }
  const cfg = options.cfg ?? (await spec.config());
  if (!cfg) {
    return {
      ok: false,
      error: (await spec.roleId())
        ? "The Discord bot isn't set up here (DISCORD_BOT_TOKEN and DISCORD_GUILD_ID), so the role can't be given."
        : `Save the ${spec.name} role id first.`,
    };
  }
  const targets = await spec.targets();
  const ledger = await readLeagueRoleLedger(spec, cfg.roleId);
  const holders = new Set(targets.holders);
  const ids = [
    ...new Set([
      ...targets.holders,
      ...targets.others,
      ...ledger.held,
      ...Object.keys(ledger.away),
    ]),
  ].sort();

  const counts: LeagueRoleSyncCounts = {
    holders: targets.holders.length + targets.unlinkedUserIds.length,
    unlinked: targets.unlinkedUserIds.length,
    given: 0,
    taken: 0,
    unchanged: 0,
    notInServer: 0,
    failed: 0,
    forbidden: false,
  };
  const held = new Set(ledger.held);
  const away = { ...ledger.away };
  const nowMs = Date.now();
  const deadline = nowMs + (options.deadlineMs ?? LEAGUE_ROLE_SYNC_MS);

  const settle = (id: string, shouldHold: boolean, step: string, write?: string) => {
    if (step === "keep") {
      counts.unchanged++;
      if (shouldHold) held.add(id);
      else held.delete(id);
      delete away[id];
      return;
    }
    if (step === "absent") {
      counts.notInServer++;
      held.delete(id);
      away[id] = nowMs;
      return;
    }
    if (write === "ok") {
      if (step === "give") {
        counts.given++;
        held.add(id);
      } else {
        counts.taken++;
        held.delete(id);
      }
      delete away[id];
      return;
    }
    if (write === "not-a-member") {
      // Reads said member (or nothing); the write says they've gone.
      held.delete(id);
      if (shouldHold) {
        counts.notInServer++;
        away[id] = nowMs;
      } else {
        counts.unchanged++;
        delete away[id];
      }
      return;
    }
    if (write === "forbidden") counts.forbidden = true;
    counts.failed++;
  };

  let next = 0;
  const workers = Array.from(
    { length: Math.min(SYNC_CONCURRENCY, ids.length) },
    async () => {
      while (next < ids.length) {
        const id = ids[next++];
        if (Date.now() >= deadline || counts.forbidden) {
          counts.failed++;
          continue;
        }
        const shouldHold = holders.has(id);
        const live = liveRole(await fetchGuildMember(id, cfg), cfg.roleId);
        const step = leagueRoleLiveStep(shouldHold, live);
        if (step === "give" || step === "take") {
          settle(id, shouldHold, step, await spec.write(id, step === "give", cfg));
        } else {
          settle(id, shouldHold, step);
        }
      }
    },
  );
  await Promise.all(workers);
  // Absentees no longer covered by the rule need no memory.
  for (const id of Object.keys(away)) if (!holders.has(id)) delete away[id];
  await writeLedger(spec, {
    roleId: cfg.roleId,
    held: [...held],
    away,
    ...((counts.forbidden || (ledger.forbidden && counts.failed > 0)) && { forbidden: true }),
  });
  return { ok: true, counts, targets };
}

/** What /admin's Discord card shows about a role, from the database only. */
export type LeagueRoleStatus<T extends LeagueRoleTargets = LeagueRoleTargets> = {
  roleId: string | null;
  /** Bot token and guild are set. */
  botReady: boolean;
  forbidden: boolean;
  targets: T;
  /** How many the site last made sure hold it (the ledger). */
  given: number;
  /** How many weren't in the server when last tried. */
  away: number;
};

export async function getLeagueRoleStatus<T extends LeagueRoleTargets>(
  spec: LeagueRoleSpec<T>,
): Promise<LeagueRoleStatus<T>> {
  const roleId = await spec.roleId();
  const botReady = !!process.env.DISCORD_BOT_TOKEN && !!process.env.DISCORD_GUILD_ID;
  const targets = await spec.targets();
  const ledger = roleId ? await readLeagueRoleLedger(spec, roleId) : null;
  return {
    roleId,
    botReady,
    forbidden: ledger?.forbidden === true,
    targets,
    given: ledger?.held.length ?? 0,
    away: ledger ? Object.keys(ledger.away).length : 0,
  };
}
