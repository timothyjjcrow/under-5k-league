// The Discord roles the site keeps in step with the league: Standin (Tim's
// call, 2026-11-17; standin-role.ts) and Captain (2026-12-01;
// captain-role.ts). Each role has its own rule, which says who should hold
// it; this file is the bookkeeping they share, pure. league-role-service.ts
// runs it, and every role write goes through discord-roles.ts.

/** A role's rule applied to the league: who should hold it, and who to check. */
export type LeagueRoleTargets = {
  /** Discord ids that should hold the role, sorted. */
  holders: string[];
  /** Discord ids of everyone else the rule knows about, sorted: the people
   *  the admin sync checks for a role they shouldn't have. */
  others: string[];
  /** Users who should hold it but have no linked Discord. */
  unlinkedUserIds: string[];
};

// ---------------------------------------------------------------------------
// The ledger: who the site last made sure holds the role.
//
// Automatic passes run after many writes (every admin action, signups,
// withdrawals, the worker), so they must cost no Discord request when nothing
// changed. They compare the rule's answer with the ledger and write only the
// difference. The ledger records the site's own writes, never a reading of
// Discord shown to anyone: a role someone changed by hand in Discord is put
// right by the admin's "Sync … role now", which reads every member live and
// rewrites the ledger from what it saw.
// ---------------------------------------------------------------------------

export type LeagueRoleLedger = {
  /** The role these entries are about. A different role starts empty. */
  roleId: string;
  /** Discord ids the site gave the role to (or saw holding it). */
  held: string[];
  /** Discord ids that should hold it but weren't in the server when last
   *  tried, with when (epoch ms). Retried after LEAGUE_ROLE_AWAY_RETRY_MS. */
  away: Record<string, number>;
  /** The last role write was refused by Discord (HTTP 403). */
  forbidden?: true;
};

/**
 * How long a holder who wasn't in the server waits before an automatic pass
 * tries again. Without it every pass would spend one request per absentee;
 * with it a player who joins later gets the role within this window, or at
 * once from the admin's Sync.
 */
export const LEAGUE_ROLE_AWAY_RETRY_MS = 6 * 60 * 60_000;

const SNOWFLAKE = /^\d{15,25}$/;

export function emptyLeagueRoleLedger(roleId: string): LeagueRoleLedger {
  return { roleId, held: [], away: {} };
}

function parseStored(
  raw: string | null,
  roleId: string,
): Partial<LeagueRoleLedger> | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<LeagueRoleLedger> | null;
    return parsed && parsed.roleId === roleId ? parsed : null;
  } catch {
    return null;
  }
}

/**
 * True when the stored text is a ledger for this role: some pass for this
 * role id has run. False for nothing stored, something unreadable or a
 * ledger for another role id (the role was just set, or changed).
 */
export function leagueRoleLedgerStored(raw: string | null, roleId: string): boolean {
  return parseStored(raw, roleId) !== null;
}

/** Read the stored ledger; anything unreadable, or for another role, is empty. */
export function parseLeagueRoleLedger(
  raw: string | null,
  roleId: string,
): LeagueRoleLedger {
  const parsed = parseStored(raw, roleId);
  if (!parsed) return emptyLeagueRoleLedger(roleId);
  const held = Array.isArray(parsed.held)
    ? [...new Set(parsed.held.filter((id) => typeof id === "string" && SNOWFLAKE.test(id)))].sort()
    : [];
  const away: Record<string, number> = {};
  if (parsed.away && typeof parsed.away === "object") {
    for (const [id, at] of Object.entries(parsed.away)) {
      if (SNOWFLAKE.test(id) && typeof at === "number" && Number.isFinite(at)) {
        away[id] = at;
      }
    }
  }
  return { roleId, held, away, ...(parsed.forbidden === true && { forbidden: true }) };
}

export function serializeLeagueRoleLedger(ledger: LeagueRoleLedger): string {
  const away: Record<string, number> = {};
  for (const id of Object.keys(ledger.away).sort()) away[id] = ledger.away[id];
  return JSON.stringify({
    roleId: ledger.roleId,
    held: [...new Set(ledger.held)].sort(),
    away,
    ...(ledger.forbidden && { forbidden: true }),
  });
}

/**
 * A new ledger that presumes these ids hold the role, so the first pass takes
 * it off them (a remove is idempotent: someone without it costs one request
 * and no change). The Captain role starts this way: it was given by hand
 * before the site kept it, so last season's captains may still carry it.
 */
export function presumeLeagueRoleHeld(
  ledger: LeagueRoleLedger,
  ids: string[],
): LeagueRoleLedger {
  return {
    roleId: ledger.roleId,
    held: [...new Set([...ledger.held, ...ids])].sort(),
    away: { ...ledger.away },
  };
}

export type LeagueRolePlan = {
  /** Give the role to these. */
  give: string[];
  /** Take it off these. */
  take: string[];
  /** Absentees who no longer need it: forget them, no request. */
  forget: string[];
};

/**
 * What an automatic pass has to do: give the role to holders the ledger
 * doesn't list (an absentee only once its retry is due), take it off ledger
 * entries the rule no longer covers. Empty = nothing to write anywhere.
 */
export function leagueRolePlan(
  holders: string[],
  ledger: LeagueRoleLedger,
  nowMs: number,
): LeagueRolePlan {
  const want = new Set(holders);
  const held = new Set(ledger.held);
  const give: string[] = [];
  for (const id of [...want].sort()) {
    if (held.has(id)) continue;
    const triedAt = ledger.away[id];
    if (triedAt !== undefined && nowMs - triedAt < LEAGUE_ROLE_AWAY_RETRY_MS) {
      continue;
    }
    give.push(id);
  }
  const take = [...held].filter((id) => !want.has(id)).sort();
  const forget = Object.keys(ledger.away)
    .filter((id) => !want.has(id))
    .sort();
  return { give, take, forget };
}

export function leagueRolePlanEmpty(plan: LeagueRolePlan): boolean {
  return plan.give.length === 0 && plan.take.length === 0 && plan.forget.length === 0;
}

/** One role write's answer (discord-roles.ts RoleChange). */
export type LeagueRoleWriteOutcome = "ok" | "not-a-member" | "forbidden" | "failed";

export type LeagueRoleWrite = {
  discordId: string;
  on: boolean;
  outcome: LeagueRoleWriteOutcome;
};

/**
 * The ledger after a pass's writes. A write that worked moves the id in or
 * out; giving it to someone not in the server records them as away; removing
 * it from someone not in the server is done (there is nothing to remove). A
 * failed or forbidden write changes nothing, so the next pass tries again.
 */
export function ledgerAfterWrites(
  ledger: LeagueRoleLedger,
  writes: LeagueRoleWrite[],
  forget: string[],
  nowMs: number,
): LeagueRoleLedger {
  const held = new Set(ledger.held);
  const away = { ...ledger.away };
  for (const id of forget) delete away[id];
  for (const w of writes) {
    if (w.outcome === "failed" || w.outcome === "forbidden") continue;
    if (w.on) {
      if (w.outcome === "ok") {
        held.add(w.discordId);
        delete away[w.discordId];
      } else {
        held.delete(w.discordId);
        away[w.discordId] = nowMs;
      }
    } else {
      held.delete(w.discordId);
      delete away[w.discordId];
    }
  }
  return { roleId: ledger.roleId, held: [...held].sort(), away };
}

// ---------------------------------------------------------------------------
// The admin's "Sync … role now": a live read of every member it checks.
// ---------------------------------------------------------------------------

/** What one live member read said about the role; null = Discord didn't say. */
export type LeagueRoleLive = "has" | "lacks" | "not-member" | null;

/**
 * What the admin sync does for one person, from the rule's answer and the
 * live read. An unknown read writes anyway (both writes are idempotent, and
 * the write's own answer says whether it reached them), so a slow read never
 * leaves a holder without the role.
 */
export function leagueRoleLiveStep(
  shouldHold: boolean,
  live: LeagueRoleLive,
): "give" | "take" | "keep" | "absent" {
  if (live === "not-member") return shouldHold ? "absent" : "keep";
  if (shouldHold) return live === "has" ? "keep" : "give";
  return live === "lacks" ? "keep" : "take";
}

export type LeagueRoleSyncCounts = {
  /** People the rule gives the role to, linked or not. */
  holders: number;
  /** Of those, how many have no linked Discord (the site can't reach them). */
  unlinked: number;
  /** Role given now. */
  given: number;
  /** Role taken off now. */
  taken: number;
  /** Already right: holders who had it, others who didn't. */
  unchanged: number;
  /** Holders who aren't in the server. */
  notInServer: number;
  /** Reads or writes Discord didn't answer, or the time ran out. */
  failed: number;
  /** The bot may not manage the role (its own role sits below it). */
  forbidden: boolean;
};

export function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

/**
 * The admin sync's toast, shared by every role: who should hold it (`who`,
 * the role's own words), what the sync did, then anything that needs a hand.
 * `unlinked` names the people with no linked Discord ("signup has").
 */
export function leagueRoleSyncMessage(
  role: { name: string; who: string; unlinked: { one: string; many: string } },
  c: LeagueRoleSyncCounts,
): string {
  const did =
    c.given === 0 && c.taken === 0
      ? "nothing needed changing"
      : [
          c.given > 0 ? `gave it to ${c.given}` : null,
          c.taken > 0 ? `took it off ${c.taken}` : null,
        ]
          .filter(Boolean)
          .join(" and ");
  const parts = [`${role.who}: ${did}.`];
  if (c.notInServer > 0) {
    parts.push(
      `${c.notInServer} of them ${c.notInServer === 1 ? "isn't" : "aren't"} in the Discord server, so they get it within a few hours of joining.`,
    );
  }
  if (c.unlinked > 0) {
    parts.push(
      `${plural(c.unlinked, role.unlinked.one, role.unlinked.many)} no linked Discord, so the site can't give them the role.`,
    );
  }
  if (c.forbidden) {
    parts.push(
      `Discord refused: the bot's role must sit above ${role.name} in Server Settings → Roles. Move it up and press again.`,
    );
  } else if (c.failed > 0) {
    parts.push(
      `Discord didn't answer for ${c.failed}; press Sync again in a minute.`,
    );
  }
  return parts.join(" ");
}
