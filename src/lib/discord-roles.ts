import { prisma } from "./prisma";
import { REGISTRATION_STATUS, REGISTRATION_TYPE } from "./constants";
import {
  getCaptainRoleId,
  getInhouseBanRoleId,
  getInhousePingRoleId,
  getLivePingRoleId,
  getStandinRoleId,
} from "./discord";
import type { DiscordReachFunnel, ReachPlayer } from "./discord-reach";
import { discordMutationsAllowed } from "./discord-mutation-policy";
import { discordLinkingConfigured } from "./discord-oauth";
import {
  signupDiscordBlocker,
  type SignupDiscordBlocker,
  type SignupDiscordPolicy,
} from "./signup-discord";

// Self-serve opt-in to the inhouse ping role.
//
// Discord has no native "members may give themselves this role" toggle — the
// only built-in mechanism is Community Onboarding, which is a lot of server
// configuration to obtain one checkbox. So the site does it instead: a player
// ticks a box on /me and we add the role over the REST API.
//
// This is the ONE place the app uses a bot token, and it stays deliberately
// tiny: role add and remove (the inhouse ping, Live Pings, inhouse ban,
// Standin and Captain roles), the inhouse night's server event (create, edit,
// delete, interested count), a direct message to one account
// (sendDirectMessage: medal approvals and opt-in kickoff reminders) and reads; no
// gateway connection, no background process, no slash commands. The token is a bearer credential
// under the same rule as the webhook URL — server-only, never rendered, never
// logged, never returned to the browser.
//
// Everything here is best-effort and typed so callers can tell "it worked"
// from "Discord said no" from "we aren't configured for this".

const API = "https://discord.com/api/v10";

/** Bot credentials for guild-scoped work that needs no particular role. */
export type GuildConfig = {
  token: string;
  guildId: string;
  /** Test seam only — production always uses Discord. */
  apiBase?: string;
};

export type RoleConfig = GuildConfig & { roleId: string };

/**
 * Token + guild, with no ping role required.
 *
 * Deliberately separate from getRoleConfig: that one returns null when no ping
 * role is chosen, which is correct for the opt-in and WRONG for anything else
 * the bot does. Gating the OAuth guild-join on getRoleConfig would silently
 * disable joining on any server that simply hasn't picked a ping role.
 */
export function getGuildConfig(): GuildConfig | null {
  const token = process.env.DISCORD_BOT_TOKEN;
  const guildId = process.env.DISCORD_GUILD_ID;
  if (!token || !guildId) return null;
  // DISCORD_API_BASE exists so the whole flow can be exercised against a
  // stand-in locally; unset (i.e. always, in production) it is Discord.
  return { token, guildId, apiBase: process.env.DISCORD_API_BASE };
}

/**
 * All three pieces, or null. The role id lives in the Setting table (an admin
 * edits it at runtime); the token and guild are env, because a token must
 * never sit anywhere an admin page could read it back.
 */
export async function getRoleConfig(): Promise<RoleConfig | null> {
  const guild = getGuildConfig();
  if (!guild) return null;
  const roleId = await getInhousePingRoleId();
  if (!roleId) return null;
  return { ...guild, roleId };
}

/**
 * Token, guild and the inhouse ban role, or null. Null also where Discord
 * writes are off (a preview, staging), so a ban there never pretends it
 * reached Discord.
 */
export async function getInhouseBanRoleConfig(): Promise<RoleConfig | null> {
  if (!discordMutationsAllowed()) return null;
  const guild = getGuildConfig();
  if (!guild) return null;
  const roleId = await getInhouseBanRoleId();
  if (!roleId) return null;
  return { ...guild, roleId };
}

/**
 * Token, guild and the Standin role (standin-role.ts), or null. Null also
 * where Discord writes are off (a preview, staging), like the ban role, so
 * nothing there claims a role was given.
 */
export async function getStandinRoleConfig(): Promise<RoleConfig | null> {
  if (!discordMutationsAllowed()) return null;
  const guild = getGuildConfig();
  if (!guild) return null;
  const roleId = await getStandinRoleId();
  if (!roleId) return null;
  return { ...guild, roleId };
}

/**
 * Token, guild and the Captain role (captain-role.ts), or null. Null also
 * where Discord writes are off, like the Standin role.
 */
export async function getCaptainRoleConfig(): Promise<RoleConfig | null> {
  if (!discordMutationsAllowed()) return null;
  const guild = getGuildConfig();
  if (!guild) return null;
  const roleId = await getCaptainRoleId();
  if (!roleId) return null;
  return { ...guild, roleId };
}

/**
 * Token, guild and the Live Pings role (getLivePingRoleId), or null: the /me
 * toggle then hides. Null also where Discord writes are off.
 */
export async function getLivePingRoleConfig(): Promise<RoleConfig | null> {
  if (!discordMutationsAllowed()) return null;
  const guild = getGuildConfig();
  if (!guild) return null;
  const roleId = await getLivePingRoleId();
  if (!roleId) return null;
  return { ...guild, roleId };
}

/** True when the site can offer the opt-in at all (bot token + guild + role). */
export async function pingOptInAvailable(): Promise<boolean> {
  return discordMutationsAllowed() && (await getRoleConfig()) !== null;
}

async function call(
  cfg: GuildConfig,
  path: string,
  method: "GET" | "PUT" | "POST" | "PATCH" | "DELETE",
  body?: unknown,
  signal?: AbortSignal,
): Promise<Response | null> {
  // Preview may carry the real bot token so membership/health GETs can be
  // acceptance-tested. Block writes here, at the shared transport boundary,
  // so no page, action, callback, or background path can mutate the live
  // Discord guild from an isolated database preview.
  if (method !== "GET" && !discordMutationsAllowed()) return null;
  try {
    return await fetch(`${cfg.apiBase ?? API}${path}`, {
      method,
      headers: {
        Authorization: `Bot ${cfg.token}`,
        "content-type": "application/json",
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: signal ?? AbortSignal.timeout(4000),
      ...(signal && { cache: "no-store", redirect: "error" }),
    });
  } catch {
    if (!signal && process.env.NODE_ENV !== "production") {
      console.warn("[discord] bot call failed");
    }
    return null;
  }
}

// ---------------------------------------------------------------------------
// Guild membership — is a linked player actually IN the server?
// ---------------------------------------------------------------------------

/**
 * What one member lookup can say about a linked player.
 *
 * `null` means WE DON'T KNOW — Discord unreachable, rate-limited, or a 404
 * whose error code doesn't prove anything (see below). Callers must render
 * unknown as the state they already show today, never as "not a member":
 * telling a player they left a server they're in reads as broken, and telling
 * an admin ten players are missing when Discord is having a bad day sends
 * them chasing a problem that doesn't exist.
 */
export type GuildMembership = "member" | "pending" | "not-member" | null;

export type GuildMemberInfo =
  | { membership: "member" | "pending"; roles: string[] }
  | { membership: "not-member" }
  | null;

// Discord's JSON error codes. A bare 404 status is NOT "player not in the
// server" — this endpoint also 404s with Unknown Guild (10004) when the BOT
// isn't in the guild or the guild id is wrong, and reading that as "every
// player left" would nag the entire league to re-join a server they're all in.
// Same lesson as the @me/400 bug above: branch on what the body actually
// says, never on the status alone.
const UNKNOWN_MEMBER = 10007;
const UNKNOWN_USER = 10013; // account deleted — equally not in the server

// ---------------------------------------------------------------------------
// Member-route rate pacing. Discord's per-guild bucket for GET member is
// single-digit requests per second, and the funnel sweeps every linked player
// at once — on the first production run exactly one bucket's worth answered
// and the other eleven burned into 429s, rendering as "couldn't check 11".
// Two halves, both needed: read X-RateLimit-Remaining/Reset-After off every
// response and PAUSE before spending a request the bucket can't honor, and on
// an actual 429 honor retry_after with ONE retry. Waits are capped: a
// retry_after longer than the cap means give up as unknown now rather than
// dangle a render — the sweep's aggregate deadline and /me's blocking path
// both depend on no single lookup stalling for long.
// ---------------------------------------------------------------------------

const RATE_WAIT_MAX_MS = 2_500;
// Slop added to every gate sleep, NOT to the stored deadline (the cap check
// judges the honest wait). The deadline is computed from OUR clock at
// header-processing time while the bucket's owner stamped its refill moment
// when it SERVED the response — those can land in the same millisecond — and
// setTimeout truncates float delays (0.06s * 1000 = 60.00000000000001 → 60ms)
// and may run in the target millisecond, so a slopless sleep can wake a hair
// before the bucket actually refills and burn the request into the exact 429
// the gate exists to avoid. Twenty milliseconds is invisible next to the
// 2.5s wait cap and the sweep's 8s deadline; the CI flake it closes was
// "3 requests instead of 2" in the pacing test, i.e. this, observed.
const RATE_GATE_SLOP_MS = 20;
/** guildId → epoch-ms until which the member bucket is known to be empty. */
const memberRouteBlocked = new Map<string, number>();
/** The same for role writes (add or remove a member's role), which the
 *  Standin and Captain role syncs spend several of in a row. */
const roleRouteBlocked = new Map<string, number>();

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Wait out a known-empty bucket. False = the total wait exceeds the cap — don't
 *  spend a request on a guaranteed 429. */
async function routeGateWait(
  blocked: Map<string, number>,
  guildId: string,
): Promise<boolean> {
  const deadline = Date.now() + RATE_WAIT_MAX_MS;
  for (;;) {
    const blockedUntil = blocked.get(guildId) ?? 0;
    const wait = blockedUntil - Date.now();
    if (wait <= 0) return true;
    if (blockedUntil > deadline) return false;
    await sleep(wait + RATE_GATE_SLOP_MS);
    // An in-flight response can extend the gate while we sleep. Recheck it
    // without giving repeated extensions a fresh wait budget.
  }
}

function noteRoute(
  blocked: Map<string, number>,
  guildId: string,
  blockedForSec: number,
): void {
  if (!Number.isFinite(blockedForSec) || blockedForSec < 0) return;
  blocked.set(
    guildId,
    Math.max(blocked.get(guildId) ?? 0, Date.now() + blockedForSec * 1000),
  );
}

async function memberGateWait(guildId: string): Promise<boolean> {
  return routeGateWait(memberRouteBlocked, guildId);
}

function noteMemberRoute(guildId: string, blockedForSec: number): void {
  noteRoute(memberRouteBlocked, guildId, blockedForSec);
}

/** A 429's wait in seconds: the body's precise retry_after, else the
 *  whole-second Retry-After header, else 1 (never a free-spinning retry). */
async function retryAfterSeconds(res: Response): Promise<number> {
  let retryAfter = Number(res.headers.get("retry-after"));
  try {
    const body = (await res.json()) as { retry_after?: unknown };
    if (typeof body?.retry_after === "number") retryAfter = body.retry_after;
  } catch {
    /* headers-only is fine */
  }
  return Number.isFinite(retryAfter) ? retryAfter : 1;
}

export function _clearMemberRouteGateForTests(): void {
  memberRouteBlocked.clear();
  roleRouteBlocked.clear();
}

/**
 * The raw member lookup. One GET answers both questions this app has about a
 * member — "are they in the server?" (membership, with Membership Screening's
 * `pending` kept distinct because a pending member can't read or be pinged)
 * and "which roles do they hold?" — so surfaces that need both (/me) pay for
 * one request, not two. Rate-paced via the gate above; a lookup the bucket
 * cannot honor inside the wait cap degrades to null (unknown), never to a
 * fabricated answer.
 */
export async function fetchGuildMember(
  discordId: string,
  cfg: GuildConfig,
): Promise<GuildMemberInfo> {
  for (let attempt = 0; attempt < 2; attempt++) {
    if (!(await memberGateWait(cfg.guildId))) return null;
    const res = await call(
      cfg,
      `/guilds/${cfg.guildId}/members/${discordId}`,
      "GET",
    );
    if (!res) return null;
    if (res.status === 429) {
      // Body retry_after (float seconds) is the precise value; the
      // Retry-After header is the whole-second fallback. No parseable value
      // still blocks the route briefly — a free-spinning retry loop against a
      // 429 is the one thing this must never become.
      noteMemberRoute(cfg.guildId, await retryAfterSeconds(res));
      continue; // second pass re-enters the gate: waits if capped, else null
    }
    // Proactive half: when this response spent the bucket's last request,
    // remember when it refills so the NEXT lookup waits instead of 429ing.
    if (Number(res.headers.get("x-ratelimit-remaining")) === 0) {
      noteMemberRoute(
        cfg.guildId,
        Number(res.headers.get("x-ratelimit-reset-after")),
      );
    }
    if (res.status === 404) {
      try {
        const body = (await res.json()) as { code?: unknown };
        return body?.code === UNKNOWN_MEMBER || body?.code === UNKNOWN_USER
          ? { membership: "not-member" }
          : null; // Unknown Guild etc. — OUR configuration's problem, not theirs
      } catch {
        return null;
      }
    }
    if (!res.ok) return null;
    try {
      const body = (await res.json()) as { roles?: unknown; pending?: unknown };
      return {
        membership: body?.pending === true ? "pending" : "member",
        roles: Array.isArray(body.roles) ? (body.roles as string[]) : [],
      };
    } catch {
      return null;
    }
  }
  return null; // second 429 — the bucket is being contested; unknown for now
}

/** Membership alone, for surfaces that don't care about roles. */
export async function guildMembership(
  discordId: string,
  cfg: GuildConfig,
): Promise<GuildMembership> {
  const info = await fetchGuildMember(discordId, cfg);
  return info === null ? null : info.membership;
}

/**
 * Does this member currently hold the ping role?
 *
 * `null` means WE DON'T KNOW — Discord was unreachable, or the player isn't in
 * the server. The caller must render that as an unknown state rather than
 * guessing "off": showing an unticked box to someone who is opted in would
 * make them tick it again and change nothing, which reads as broken.
 *
 * Read live rather than mirrored into a column on purpose. A local boolean
 * drifts the moment someone removes the role in Discord, and then the site
 * confidently displays the opposite of the truth.
 */
export async function hasPingRole(
  discordId: string,
  cfg: RoleConfig,
): Promise<boolean | null> {
  const info = await fetchGuildMember(discordId, cfg);
  if (info === null || info.membership === "not-member") return null;
  return info.roles.includes(cfg.roleId);
}

/**
 * In-process memo over guildMembership, for the surfaces that render on every
 * page view (the dashboard join nag, the admin funnel, the start-draft
 * confirm). Membership stays a LIVE read everywhere — the hasPingRole comment
 * above explains why a mirrored column is worse — but a hot page must not turn
 * every render into a Discord request, so answers are held briefly
 * (loadBoardStats' pattern).
 *
 * The TTLs are asymmetric on purpose. "member" is safe to hold for minutes:
 * its only failure mode is a player who leaves the server keeping a green
 * badge slightly longer. Everything else — not-member, pending, unknown — is
 * held for seconds, because the player it describes is mid-fix: they just
 * clicked Join, and a nag that outlives the thing it asks for by minutes
 * reads as broken (the DiscordSetupCard rule).
 */
export const MEMBERSHIP_MEMBER_TTL_MS = 5 * 60_000;
export const MEMBERSHIP_RECHECK_TTL_MS = 30_000;

const membershipMemo = new Map<string, { at: number; value: GuildMembership }>();
// In-flight promises, keyed like the memo. A result-only memo cannot dedupe
// CONCURRENT lookups — /admin renders two funnel consumers (the Discord card
// and the Start-draft confirm) in the same request, and on a cold memo both
// sweeps would fire before either writes a result, doubling the burst against
// Discord for every player at once.
const membershipInflight = new Map<string, Promise<GuildMembership>>();

export async function memoGuildMembership(
  discordId: string,
  cfg: GuildConfig,
  nowMs = Date.now(),
): Promise<GuildMembership> {
  const hit = membershipMemo.get(discordId);
  if (hit) {
    const ttl =
      hit.value === "member"
        ? MEMBERSHIP_MEMBER_TTL_MS
        : MEMBERSHIP_RECHECK_TTL_MS;
    if (nowMs - hit.at < ttl) return hit.value;
  }
  const inflight = membershipInflight.get(discordId);
  if (inflight) return inflight;
  const req = guildMembership(discordId, cfg)
    .then((value) => {
      // Supersession check: a prime (or a later lookup) that landed while
      // this request was on the wire is FRESHER — /me's live read must not be
      // clobbered by an admin sweep that merely resolved after it.
      const existing = membershipMemo.get(discordId);
      if (!existing || existing.at <= nowMs) {
        membershipMemo.set(discordId, { at: nowMs, value });
      }
      return value;
    })
    .finally(() => {
      membershipInflight.delete(discordId);
    });
  membershipInflight.set(discordId, req);
  return req;
}

/**
 * Feed a fresh answer (e.g. /me's own live lookup) into the memo, so the
 * dashboard nag converges on what the profile page just showed instead of the
 * two surfaces disagreeing for a memo window.
 *
 * A `null` prime is IGNORED: null is the absence of an answer, and letting one
 * failed /me lookup erase a valid "not-member" cached seconds earlier would
 * blank the dashboard nag for a player who still needs it. (memoGuildMembership
 * caching its own nulls briefly is different — that bounds retry storms.)
 */
export function primeMembershipMemo(
  discordId: string,
  value: GuildMembership,
  nowMs = Date.now(),
): void {
  if (value === null) return;
  membershipMemo.set(discordId, { at: nowMs, value });
}

export function _clearMembershipMemoForTests(): void {
  membershipMemo.clear();
  membershipInflight.clear();
  _clearMemberRouteGateForTests();
}

/**
 * What the signup rule (`signup-discord.ts`) can require on this deployment:
 * a linked account wherever accounts can be linked, and that account in the
 * server wherever the bot can look it up. The action and /me both read it
 * here, so the page never shows a form the action would refuse.
 */
export function signupDiscordPolicy(): SignupDiscordPolicy {
  return {
    linkRequired: discordLinkingConfigured(),
    membershipCheckable: getGuildConfig() !== null,
  };
}

/**
 * The signup rule's answer for one player, read LIVE: a player who joined
 * with the invite a moment ago must not be refused by a memo's 30-second
 * "not-member". One member GET, the cost of one /me render, and it primes the
 * memo for the pages that follow. Unknown reads as no blocker
 * (`signupDiscordBlocker`), so this never refuses on a guess.
 */
export async function signupDiscordStanding(
  discordId: string | null,
): Promise<SignupDiscordBlocker | null> {
  const policy = signupDiscordPolicy();
  if (!policy.linkRequired) return null;
  if (!discordId) return "link";
  const cfg = getGuildConfig();
  if (!cfg) return null;
  const membership = await guildMembership(discordId, cfg);
  primeMembershipMemo(discordId, membership);
  return signupDiscordBlocker({ policy, linked: true, membership });
}

/**
 * Membership for a batch of linked players, memoised, a few requests in
 * flight at a time. Per-id lookups rather than the bulk member-list endpoint
 * on purpose: listing a guild's members needs the GUILD_MEMBERS privileged
 * intent — a Developer Portal checkbox that would be a FIFTH way for this
 * integration to be half-configured, invisible until the list 403s. At league
 * scale (tens of players) the per-id form costs a burst the memo amortises
 * away, and a player Discord won't answer for degrades to `null` (unknown)
 * instead of poisoning the whole sweep.
 *
 * The AGGREGATE deadline exists because the per-call 4s timeout compounds:
 * ceil(N/4) serial batches against a hanging Discord is 40+ seconds of a
 * streamed admin section dangling for a 40-player league. Once the budget is
 * spent, the ids not yet fetched come back `null` — reported by the funnel as
 * its honest "couldn't check" count, never silently dropped.
 */
export const SWEEP_DEADLINE_MS = 8_000;

export async function sweepGuildMemberships(
  discordIds: string[],
  cfg: GuildConfig,
  nowMs = Date.now(),
  deadlineMs = SWEEP_DEADLINE_MS,
): Promise<Map<string, GuildMembership>> {
  const ids = [...new Set(discordIds)];
  const out = new Map<string, GuildMembership>();
  // Wall-clock on purpose (nowMs is the memo's injectable TTL clock, not a
  // stopwatch): the deadline is about real elapsed network time.
  const startedAt = Date.now();
  let next = 0;
  const workers = Array.from(
    { length: Math.min(4, ids.length) },
    async () => {
      while (next < ids.length) {
        const id = ids[next++];
        if (Date.now() - startedAt >= deadlineMs) {
          out.set(id, null);
          continue;
        }
        out.set(id, await memoGuildMembership(id, cfg, nowMs));
      }
    },
  );
  await Promise.all(workers);
  return out;
}

export type RoleChange = "ok" | "not-a-member" | "forbidden" | "failed";

/**
 * The inhouse ping toggle (setInhousePingOptIn) makes one bot-token role
 * write per press. One change per player in this window, so a script can't
 * spend the guild's role rate limit, which everyone's opt-in and unlinking
 * share, one toggle at a time.
 */
export const INHOUSE_PING_TOGGLE_THROTTLE_SECONDS = 10;

/** The per-player claimThrottle key behind the inhouse ping toggle. */
export function inhousePingToggleKey(userId: string): string {
  return `inhousePingToggle:${userId}`;
}

/**
 * Add or remove the ping role. PUT is idempotent (adding a role someone
 * already has is a 204), which is what makes a double-click harmless.
 *
 * `forbidden` is the one an admin has to act on and is worth distinguishing:
 * it means the bot's own role sits BELOW the ping role in the server's role
 * list, so Discord refuses to let it grant that role. No amount of retrying
 * fixes it, and the error message should say so rather than blaming the
 * player's click.
 */
export async function setPingRole(
  discordId: string,
  on: boolean,
  cfg: RoleConfig,
): Promise<RoleChange> {
  return setMemberRole(discordId, on, cfg);
}

/** The per-player claimThrottle key behind the Live Pings toggle on /me,
 *  under INHOUSE_PING_TOGGLE_THROTTLE_SECONDS like the inhouse one. */
export function livePingToggleKey(userId: string): string {
  return `livePingToggle:${userId}`;
}

/**
 * Add or remove the Live Pings role (getLivePingRoleConfig): the ping role's
 * own idempotent call, on another role.
 */
export async function setLivePingRole(
  discordId: string,
  on: boolean,
  cfg: RoleConfig,
): Promise<RoleChange> {
  return setMemberRole(discordId, on, cfg);
}

/**
 * Add or remove the inhouse ban role (getInhouseBanRoleConfig): the same one
 * idempotent call as the ping role, on another role. `forbidden` means the
 * bot's role sits below it.
 */
export async function setInhouseBanRole(
  discordId: string,
  on: boolean,
  cfg: RoleConfig,
): Promise<RoleChange> {
  return setMemberRole(discordId, on, cfg);
}

/**
 * Add or remove the Standin role (getStandinRoleConfig;
 * standin-role-service.ts decides who). The same idempotent call again.
 */
export async function setStandinRole(
  discordId: string,
  on: boolean,
  cfg: RoleConfig,
): Promise<RoleChange> {
  return setMemberRole(discordId, on, cfg);
}

/**
 * Add or remove the Captain role (getCaptainRoleConfig;
 * captain-role-service.ts decides who). The same idempotent call again.
 */
export async function setCaptainRole(
  discordId: string,
  on: boolean,
  cfg: RoleConfig,
): Promise<RoleChange> {
  return setMemberRole(discordId, on, cfg);
}

/**
 * The one role write behind every role, paced like the member route: the
 * Standin and Captain role syncs make several in a row, so wait out a bucket
 * the last answer said was empty, and on a 429 honour retry_after once. A
 * wait past the cap is "failed" now, which every caller retries later.
 */
async function setMemberRole(
  discordId: string,
  on: boolean,
  cfg: RoleConfig,
): Promise<RoleChange> {
  for (let attempt = 0; attempt < 2; attempt++) {
    if (!(await routeGateWait(roleRouteBlocked, cfg.guildId))) return "failed";
    const res = await call(
      cfg,
      `/guilds/${cfg.guildId}/members/${discordId}/roles/${cfg.roleId}`,
      on ? "PUT" : "DELETE",
    );
    if (!res) return "failed";
    if (res.status === 429) {
      noteRoute(roleRouteBlocked, cfg.guildId, await retryAfterSeconds(res));
      continue;
    }
    if (Number(res.headers.get("x-ratelimit-remaining")) === 0) {
      noteRoute(
        roleRouteBlocked,
        cfg.guildId,
        Number(res.headers.get("x-ratelimit-reset-after")),
      );
    }
    if (res.ok || res.status === 204) return "ok";
    if (res.status === 404) return "not-a-member";
    if (res.status === 403) return "forbidden";
    return "failed";
  }
  return "failed";
}

// ---------------------------------------------------------------------------
// Direct messages
// ---------------------------------------------------------------------------

/**
 * `unconfigured`: no bot token or guild (or a preview, which never writes).
 * `closed`: Discord won't deliver it (the person blocks DMs from server
 * members, or shares no server with the bot), which retrying never fixes.
 */
export type DirectMessageResult = "ok" | "unconfigured" | "closed" | "failed" | "canceled";

/**
 * Send one direct message from the bot to one Discord account: open (or
 * reuse) the DM channel, then post. Mentions are disabled. Callers with a
 * delivery deadline may share one signal across both calls and re-check
 * consent before the POST. Transport failures return a result. An error in
 * that caller-owned consent check propagates without sending.
 */
export async function sendDirectMessage(
  discordId: string,
  content: string,
  options?: { signal: AbortSignal; stillWanted: () => Promise<boolean> },
): Promise<DirectMessageResult> {
  const cfg = getGuildConfig();
  if (!cfg || !discordMutationsAllowed()) return "unconfigured";
  if (!/^\d{5,25}$/.test(discordId)) return "failed";
  const opened = await call(cfg, "/users/@me/channels", "POST", {
    recipient_id: discordId,
  }, options?.signal);
  if (!opened) return "failed";
  if (opened.status === 403) return "closed";
  if (!opened.ok) return "failed";
  let channelId: unknown = null;
  try {
    channelId = ((await opened.json()) as { id?: unknown })?.id;
  } catch {
    channelId = null;
  }
  if (typeof channelId !== "string" || !/^\d{5,25}$/.test(channelId)) {
    return "failed";
  }
  if (options && (options.signal.aborted || !await options.stillWanted())) return "canceled";
  const sent = await call(cfg, `/channels/${channelId}/messages`, "POST", {
    content: content.slice(0, 2000),
    allowed_mentions: { parse: [] },
  }, options?.signal);
  if (!sent) return "failed";
  if (sent.ok) return "ok";
  // 50007: "Cannot send messages to this user" (DMs closed).
  if (sent.status === 403) return "closed";
  return "failed";
}

// ---------------------------------------------------------------------------
// The inhouse night's Discord server event
// ---------------------------------------------------------------------------

/** What a night's event says (inhouseNightEvent in inhouse-night.ts). */
export type GuildEventFields = {
  name: string;
  description: string;
  location: string;
  startsAt: Date;
  endsAt: Date;
};

/**
 * `unconfigured`: no bot token or guild (or a preview, which never writes).
 * `forbidden`: the bot lacks Create Events, which retrying never fixes.
 * `gone`: the event no longer exists (someone deleted it in Discord).
 */
export type GuildEventWrite =
  | { ok: true; eventId: string }
  | { ok: false; reason: "unconfigured" | "forbidden" | "gone" | "failed" };

function eventBody(fields: GuildEventFields) {
  return {
    name: fields.name,
    description: fields.description,
    // An EXTERNAL event happens "somewhere else" (the site): Discord needs a
    // location and an end time for it, and starts and ends it on its own.
    entity_type: 3,
    entity_metadata: { location: fields.location },
    privacy_level: 2, // GUILD_ONLY, the only level Discord offers
    scheduled_start_time: fields.startsAt.toISOString(),
    scheduled_end_time: fields.endsAt.toISOString(),
  };
}

async function eventWrite(res: Response | null): Promise<GuildEventWrite> {
  if (!res) return { ok: false, reason: "failed" };
  if (res.status === 403) return { ok: false, reason: "forbidden" };
  if (res.status === 404) return { ok: false, reason: "gone" };
  if (!res.ok) return { ok: false, reason: "failed" };
  let id: unknown = null;
  try {
    id = ((await res.json()) as { id?: unknown })?.id;
  } catch {
    id = null;
  }
  return typeof id === "string" && /^\d{5,25}$/.test(id)
    ? { ok: true, eventId: id }
    : { ok: false, reason: "failed" };
}

/** Create the night's server event. Needs Create Events. */
export async function createGuildEvent(
  fields: GuildEventFields,
): Promise<GuildEventWrite> {
  const cfg = getGuildConfig();
  if (!cfg || !discordMutationsAllowed()) return { ok: false, reason: "unconfigured" };
  return eventWrite(
    await call(cfg, `/guilds/${cfg.guildId}/scheduled-events`, "POST", eventBody(fields)),
  );
}

/** Move or reword the event. A bot may always edit an event it created. */
export async function updateGuildEvent(
  eventId: string,
  fields: GuildEventFields,
): Promise<GuildEventWrite> {
  const cfg = getGuildConfig();
  if (!cfg || !discordMutationsAllowed()) return { ok: false, reason: "unconfigured" };
  return eventWrite(
    await call(
      cfg,
      `/guilds/${cfg.guildId}/scheduled-events/${eventId}`,
      "PATCH",
      eventBody(fields),
    ),
  );
}

/** Delete the event; `gone` (already deleted) counts as done. */
export async function deleteGuildEvent(
  eventId: string,
): Promise<"ok" | "unconfigured" | "forbidden" | "failed"> {
  const cfg = getGuildConfig();
  if (!cfg || !discordMutationsAllowed()) return "unconfigured";
  const res = await call(cfg, `/guilds/${cfg.guildId}/scheduled-events/${eventId}`, "DELETE");
  if (!res) return "failed";
  if (res.ok || res.status === 404) return "ok";
  if (res.status === 403) return "forbidden";
  return "failed";
}

/** How long an interested list is reused: Home renders it for every visitor. */
export const GUILD_EVENT_INTEREST_TTL_MS = 2 * 60_000;
/** Discord pages the list 100 members at a time; past this many, stop reading. */
export const GUILD_EVENT_INTEREST_MAX_PAGES = 5;
const interestMemo = new Map<string, { at: number; value: string[] | null }>();

/**
 * The Discord ids of the members who marked the event Interested, or null
 * when unknown (no bot, Discord unreachable, or the event is gone): render
 * unknown as nothing, never as nobody. Bots are left out: they aren't
 * coming. The site only counts them, adding the players who also said "I'm
 * in" on the site once (inhouseNightHeadcount); nobody's Discord id is ever
 * shown. Read live, never stored, and reused for a couple of minutes.
 * Discord returns the list by ascending user id, so each page continues
 * after the last id of the one before, bot or not.
 */
export async function guildEventInterested(
  eventId: string,
  nowMs = Date.now(),
): Promise<string[] | null> {
  const hit = interestMemo.get(eventId);
  if (hit && nowMs - hit.at < GUILD_EVENT_INTEREST_TTL_MS) return hit.value;
  const cfg = getGuildConfig();
  if (!cfg) return null;
  const found: string[] = [];
  let value: string[] | null = found;
  let after: string | null = null;
  for (let page = 0; page < GUILD_EVENT_INTEREST_MAX_PAGES; page++) {
    const res = await getJson(
      cfg,
      `/guilds/${cfg.guildId}/scheduled-events/${eventId}/users?limit=100${after ? `&after=${after}` : ""}`,
    );
    if (!res?.ok || !Array.isArray(res.data)) {
      value = null;
      break;
    }
    const users = res.data
      .map((row) => (row as { user?: { id?: unknown; bot?: unknown } } | null)?.user)
      .filter(
        (user): user is { id: string; bot?: unknown } =>
          typeof user?.id === "string" && /^\d{5,25}$/.test(user.id),
      );
    found.push(...users.filter((user) => user.bot !== true).map((user) => user.id));
    if (res.data.length < 100 || users.length === 0) break;
    after = users[users.length - 1].id;
  }
  interestMemo.set(eventId, { at: nowMs, value });
  return value;
}

export function _clearGuildEventInterestForTests(): void {
  interestMemo.clear();
}

// ---------------------------------------------------------------------------
// Guild join (OAuth `guilds.join`)
// ---------------------------------------------------------------------------

export type GuildJoin =
  | "joined"
  /** In the guild, but Membership Screening still has them behind the rules. */
  | "joined-pending"
  | "already"
  | "forbidden"
  | "failed";

/**
 * Add a player to the league's server using the access token they just granted.
 *
 * Discord's "Add Guild Member" wants BOTH credentials at once: the bot token in
 * the Authorization header (the bot is the one doing the adding, and must hold
 * CREATE_INSTANT_INVITE) and the user's own `guilds.join` access token in the
 * body (their consent). Neither alone works, which is why this can only run
 * inside the OAuth callback while the token is still in hand — see
 * handleDiscordCallback, which discards it immediately afterwards.
 *
 * 403 is the one an admin must act on and never resolves by retrying: either
 * the bot lacks CREATE_INSTANT_INVITE, or the token belongs to a DIFFERENT
 * application than the OAuth client the player just authorised. getPingHealth
 * checks both so it doesn't have to be diagnosed from a player's bug report.
 */
export async function joinGuild(
  discordId: string,
  accessToken: string,
  cfg: GuildConfig,
): Promise<GuildJoin> {
  const res = await call(
    cfg,
    `/guilds/${cfg.guildId}/members/${discordId}`,
    "PUT",
    { access_token: accessToken },
  );
  if (!res) return "failed";
  // 204 = already a member. Discord changes nothing and sends no body, so this
  // is the normal outcome for anyone who joined via the invite link first.
  if (res.status === 204) return "already";
  if (res.status === 201) {
    // Membership Screening / Onboarding lands new members as `pending`: they
    // are in the server but can't read, talk, or be pinged until they accept
    // the rules. Reporting that as a clean success would leave them thinking
    // they're reachable when no notification can arrive.
    try {
      const body = (await res.json()) as { pending?: unknown };
      return body?.pending === true ? "joined-pending" : "joined";
    } catch {
      return "joined";
    }
  }
  if (res.status === 403) return "forbidden";
  return "failed";
}

// ---------------------------------------------------------------------------
// Setup diagnostics
// ---------------------------------------------------------------------------

/**
 * Answers "is this actually working?" for the admin, because the opt-in has
 * FOUR independent ways to be half-configured and three of them are invisible
 * until a player clicks the button and gets an error.
 *
 * The one worth the extra API call is `canGrant`: Discord refuses to let a bot
 * assign a role positioned above its own, and nothing in the portal warns you.
 * Left undetected it looks like a site bug, reported by a confused player, days
 * later. Here it's a red line with the exact fix.
 */
export type PingHealth = {
  hasToken: boolean;
  hasGuild: boolean;
  hasRole: boolean;
  /** null = not checked (config incomplete) or Discord unreachable. */
  botInGuild: boolean | null;
  roleExists: boolean | null;
  canGrant: boolean | null;
  botName: string | null;
  roleName: string | null;
  /** The raw numbers behind canGrant. A diagnostic that emits only a boolean
   *  is how the previous version of this check stayed wrong for so long —
   *  there was nothing to sanity-check it against. */
  botTopPosition: number | null;
  rolePosition: number | null;
  hasManageRoles: boolean | null;
  /**
   * CREATE_INSTANT_INVITE — what the OAuth guild-join needs. Separate from
   * Manage Roles: a bot invited only for the ping role has one and not the
   * other, and the join then 403s on every player forever.
   */
  canInvite: boolean | null;
  /**
   * CREATE_EVENTS (or MANAGE_EVENTS) — what the inhouse night's server event
   * needs. A bot invited for the ping role alone has neither.
   */
  canCreateEvents: boolean | null;
  /**
   * Is the bot token from the SAME application as DISCORD_CLIENT_ID? Discord
   * only honours a `guilds.join` token for the application that issued it, so
   * a mismatched pair fails permanently while every other check stays green.
   * null = DISCORD_CLIENT_ID unset, so there's nothing to compare against.
   */
  appMatchesOauth: boolean | null;
  /** Set when a check couldn't run at all, e.g. a bad token. */
  problem: string | null;
};

type Fetched = { ok: boolean; status: number; data: unknown };

/**
 * GET + parse, keeping the status. Every caller MUST branch on `ok`: Discord
 * returns errors as perfectly valid JSON, so a body that parses proves
 * nothing. Letting a 400 through as data is exactly the bug that made this
 * whole check report a false failure on every server it ran on.
 */
async function getJson(
  cfg: GuildConfig,
  path: string,
  signal?: AbortSignal,
): Promise<Fetched | null> {
  const res = await call(cfg, path, "GET", undefined, signal);
  if (!res) return null;
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  return { ok: res.ok, status: res.status, data };
}

const VIEW_AND_READ = BigInt("1024") | BigInt("65536");
const SNOWFLAKE = /^\d{17,20}$/;

function permissionBits(value: unknown): bigint | null {
  return typeof value === "string" && /^\d{1,20}$/.test(value) ? BigInt(value) : null;
}

type TextChannel = {
  id: string;
  guild_id: string;
  name: string;
  type: number;
  nsfw?: boolean;
  permission_overwrites: { id: string; type: number; allow: string; deny: string }[];
};

// A bot with elevated permissions can see private channels. Check the guild's
// @everyone permissions after applying the channel's own role override.
function publicHistory(channel: TextChannel, base: bigint): boolean {
  if (channel.nsfw || !Array.isArray(channel.permission_overwrites)) return false;
  const overrides = channel.permission_overwrites.filter((row) => row?.id === channel.guild_id);
  if (overrides.length === 0) return (base & VIEW_AND_READ) === VIEW_AND_READ;
  const [override] = overrides;
  const allow = permissionBits(override.allow);
  const deny = permissionBits(override.deny);
  if (overrides.length !== 1 || override.type !== 0 || allow === null || deny === null) return false;
  return (((base & ~deny) | allow) & VIEW_AND_READ) === VIEW_AND_READ;
}

/** Resolve exact names within this guild, or the explicit history allowlist
 * when supplied. No fallback for ambiguous, private or missing channels. */
export async function resolvePublicTextChannels(
  cfg: GuildConfig,
  names: readonly string[],
  signal: AbortSignal,
  ids?: readonly string[],
  resolvedNames?: Map<string, string>,
): Promise<string[] | null> {
  const targets = new Set(ids ?? names.map((name) => name.replace(/^#/, "")));
  if (signal.aborted || !SNOWFLAKE.test(cfg.guildId)) return null;
  if (!targets.size || ids?.some((id) => !SNOWFLAKE.test(id))) return [];
  const [roles, channels] = await Promise.all([
    getJson(cfg, `/guilds/${cfg.guildId}/roles`, signal),
    getJson(cfg, `/guilds/${cfg.guildId}/channels`, signal),
  ]);
  if (
    signal.aborted || !roles?.ok || !Array.isArray(roles.data) ||
    !channels?.ok || !Array.isArray(channels.data)
  ) return null;

  const base = permissionBits(roles.data.find((role) => role?.id === cfg.guildId)?.permissions);
  if (base === null) return null;
  const textChannels: TextChannel[] = channels.data.filter((channel) =>
    channel?.guild_id === cfg.guildId && channel.type === 0 &&
    typeof channel.id === "string" && SNOWFLAKE.test(channel.id),
  );
  const found: string[] = [];
  for (const target of targets) {
    const matches = textChannels.filter((channel) => (ids ? channel.id : channel.name) === target);
    if (matches.length === 1 && publicHistory(matches[0], base)) {
      found.push(matches[0].id);
      resolvedNames?.set(matches[0].id, matches[0].name);
    }
  }
  return found;
}

/** Read a page from a channel returned by resolvePublicTextChannels. */
export function readDiscussionPage(
  cfg: GuildConfig,
  channelId: string,
  before: string,
  signal: AbortSignal,
) {
  return getJson(cfg, `/channels/${channelId}/messages?limit=100&before=${before}`, signal);
}

// tsconfig targets ES2017, so BigInt LITERALS (8n) don't compile — see the
// same gotcha in CLAUDE.md for match ids. 1<<3, 1<<28 and 1<<0.
const ADMINISTRATOR = BigInt("8");
const MANAGE_ROLES = BigInt("268435456");
const CREATE_INSTANT_INVITE = BigInt("1");
// 1<<33 and 1<<44.
const MANAGE_EVENTS = BigInt("8589934592");
const CREATE_EVENTS = BigInt("17592186044416");

export async function getPingHealth(): Promise<PingHealth> {
  const hasToken = !!process.env.DISCORD_BOT_TOKEN;
  const hasGuild = !!process.env.DISCORD_GUILD_ID;
  const roleId = await getInhousePingRoleId();
  const base: PingHealth = {
    hasToken,
    hasGuild,
    hasRole: !!roleId,
    botInGuild: null,
    roleExists: null,
    canGrant: null,
    botName: null,
    roleName: null,
    botTopPosition: null,
    rolePosition: null,
    hasManageRoles: null,
    canInvite: null,
    canCreateEvents: null,
    appMatchesOauth: null,
    problem: null,
  };
  // The bot checks need only token+guild; ONLY the role rows need a role id.
  // This used to gate everything on getRoleConfig, which meant a league that
  // configured the bot without picking a ping role — an explicitly supported
  // state, see getGuildConfig's doc — got no diagnosis at all: a kicked bot or
  // a wrong guild id left the membership funnel reading "couldn't check" while
  // the one surface that can name the cause returned all-null.
  const cfg = getGuildConfig();
  if (!cfg) return base;

  // 1. Who are we? A bot token's /users/@me IS valid — unlike the member
  //    lookup, which has no @me form on GET and 400s with "not snowflake".
  const meUser = await getJson(cfg, "/users/@me");
  if (!meUser) return { ...base, problem: "Couldn't reach Discord." };
  if (meUser.status === 401) {
    return {
      ...base,
      problem: "Discord rejected the bot token — reset it and update the env var.",
    };
  }
  if (!meUser.ok) {
    return { ...base, problem: `Discord refused the identity check (${meUser.status}).` };
  }
  const botId = (meUser.data as { id?: string })?.id;
  const botName = (meUser.data as { username?: string })?.username ?? null;
  if (!botId) return { ...base, problem: "Unexpected reply from Discord." };

  // A bot user's id IS its application id, so this is a free check — and the
  // only way to catch a bot token paired with a different app's OAuth client,
  // which breaks the guild-join permanently while looking fine everywhere else.
  const oauthClientId = process.env.DISCORD_CLIENT_ID || null;
  const appMatchesOauth = oauthClientId ? botId === oauthClientId : null;
  const known = { ...base, botName, appMatchesOauth };

  // 2. Our own member row, by REAL snowflake.
  const [member, rolesRes] = await Promise.all([
    getJson(cfg, `/guilds/${cfg.guildId}/members/${botId}`),
    getJson(cfg, `/guilds/${cfg.guildId}/roles`),
  ]);
  if (!member || !rolesRes) {
    return { ...known, problem: "Couldn't reach Discord." };
  }
  if (member.status === 404 || member.status === 403) {
    return { ...known, botInGuild: false };
  }
  if (!member.ok || !rolesRes.ok) {
    return {
      ...known,
      problem: `Discord refused the guild lookup (${member.ok ? rolesRes.status : member.status}).`,
    };
  }

  const roles = rolesRes.data as
    | { id: string; name: string; position: number; permissions: string; managed?: boolean }[]
    | undefined;
  const myRoleIds = (member.data as { roles?: string[] })?.roles;
  if (!Array.isArray(roles) || !Array.isArray(myRoleIds)) {
    return { ...known, botInGuild: true, problem: "Unexpected reply from Discord." };
  }

  const byId = new Map(roles.map((r) => [r.id, r]));
  const target = roleId ? (byId.get(roleId) ?? null) : null;
  // The bot's height is its HIGHEST role; @everyone (id === guildId) is 0.
  const botTop = myRoleIds.reduce(
    (top, id) => Math.max(top, byId.get(id)?.position ?? 0),
    0,
  );
  // Hierarchy is necessary but NOT sufficient — the bot also needs the
  // permission. permissions is a STRING bitfield, so BigInt it.
  const perms = myRoleIds.reduce((acc, id) => {
    const r = byId.get(id);
    return r ? acc | BigInt(r.permissions ?? "0") : acc;
  }, BigInt(byId.get(cfg.guildId)?.permissions ?? "0"));
  const isAdmin = (perms & ADMINISTRATOR) === ADMINISTRATOR;
  const hasManageRoles = isAdmin || (perms & MANAGE_ROLES) === MANAGE_ROLES;
  const canInvite =
    isAdmin || (perms & CREATE_INSTANT_INVITE) === CREATE_INSTANT_INVITE;
  const canCreateEvents =
    isAdmin ||
    (perms & CREATE_EVENTS) === CREATE_EVENTS ||
    (perms & MANAGE_EVENTS) === MANAGE_EVENTS;

  return {
    ...known,
    botInGuild: true,
    // null (not false) when no role id is chosen — there is nothing to find.
    roleExists: roleId ? !!target : null,
    roleName: target?.name ?? null,
    botTopPosition: botTop,
    rolePosition: target?.position ?? null,
    hasManageRoles,
    canInvite,
    canCreateEvents,
    // STRICTLY greater: an equal position is not "lower" and Discord refuses
    // it. A managed (integration-owned) role can never be assigned by anyone.
    canGrant: target
      ? hasManageRoles && !target.managed && botTop > target.position
      : null,
    problem: null,
  };
}

/**
 * How many of this season's registered players can a Discord notification
 * actually reach?
 *
 * This is the denominator under every notification feature the league has:
 * personal mentions when a lobby forms, the un-RSVP'd ping in the week
 * reminder, and the self-serve ping role all silently skip anyone who never
 * linked. Without the number it is impossible to tell whether that machinery
 * is aimed at the whole league or at six people — and if it's six, the useful
 * next move is getting people to link, not building more of it.
 *
 * Deliberately a plain DB count over an @unique column: no Discord calls, so
 * it costs nothing and cannot fail. It measures LINKED, not "in the server" or
 * "DM-reachable" — those need per-member API calls, and the cheap number is
 * the one that changes the decision.
 */
export async function getDiscordReach(seasonId: string | null): Promise<{
  registered: number;
  linked: number;
  unlinkedNames: string[];
}> {
  if (!seasonId) return { registered: 0, linked: 0, unlinkedNames: [] };
  const regs = await prisma.registration.findMany({
    where: { seasonId, status: REGISTRATION_STATUS.ACTIVE },
    select: { user: { select: { name: true, discordId: true } } },
  });
  const linked = regs.filter((r) => !!r.user.discordId).length;
  return {
    registered: regs.length,
    linked,
    // Named so an admin can actually chase them; capped so a league where
    // nobody has linked doesn't render a wall of names.
    unlinkedNames: regs
      .filter((r) => !r.user.discordId)
      .map((r) => r.user.name)
      .slice(0, 12),
  };
}

// The funnel's shape + its pure copy builders live in discord-reach.ts (a
// "use client" component needs them, and this module imports prisma).
// Re-exported so existing server-side import paths keep working.
export {
  discordChaseMessage,
  discordReachWarning,
  withReachabilityNote,
  type DiscordReachFunnel,
  type ReachPlayer,
} from "./discord-reach";

/**
 * getDiscordReach plus the step it cannot see: of the linked, who is actually
 * IN the server? Linking proves ownership of a handle; only membership makes
 * the player reachable — a linked non-member wears the same verified ✓ while
 * every mention, ping and week reminder silently misses them, which makes
 * them the most deceptive cohort in the funnel.
 *
 * `guild: null` = no bot+guild configured, membership is unknowable, and
 * callers must render exactly what getDiscordReach always rendered. Kept as a
 * separate function (not folded into getDiscordReach) because that one's
 * contract is "no Discord calls, cannot fail" and several callers rely on it
 * being free.
 */
export async function getDiscordReachFunnel(
  seasonId: string | null,
  /**
   * PLAYER signups only, for the Start-draft confirm: its line reads "of N
   * signed-up players" beside readiness counts over the same players, and
   * counting standins too made it say 65 next to 62. The Discord reach card
   * and the admin banners keep every active signup, standins included.
   */
  { playersOnly = false }: { playersOnly?: boolean } = {},
): Promise<DiscordReachFunnel> {
  if (!seasonId) {
    return { registered: 0, linked: 0, unlinkedNames: [], guild: null };
  }
  const regs = await prisma.registration.findMany({
    where: {
      seasonId,
      status: REGISTRATION_STATUS.ACTIVE,
      ...(playersOnly ? { type: REGISTRATION_TYPE.PLAYER } : {}),
    },
    select: {
      user: { select: { name: true, discordId: true, discordName: true } },
    },
  });
  const linkedUsers = regs
    .filter((r) => !!r.user.discordId)
    .map((r) => ({
      name: r.user.name,
      discordId: r.user.discordId as string,
      // The handle of the account they LINKED — what makes a "missing"
      // verdict checkable against the member list (see ReachPlayer).
      handle: r.user.discordName ?? "",
    }));
  // Name lists are UNCAPPED here — the chase message has to name everyone,
  // and a display cap is the card's concern, not the data's. (getDiscordReach
  // above keeps its 12-cap; its consumers only ever render.)
  const base = {
    registered: regs.length,
    linked: linkedUsers.length,
    unlinkedNames: regs
      .filter((r) => !r.user.discordId)
      .map((r) => r.user.name),
  };
  const cfg = getGuildConfig();
  if (!cfg) return { ...base, guild: null };

  const byId = await sweepGuildMemberships(
    linkedUsers.map((u) => u.discordId),
    cfg,
  );
  let inServer = 0;
  let unknown = 0;
  const pendingNames: ReachPlayer[] = [];
  const missingNames: ReachPlayer[] = [];
  for (const u of linkedUsers) {
    switch (byId.get(u.discordId) ?? null) {
      case "member":
        inServer++;
        break;
      case "pending":
        pendingNames.push({ name: u.name, handle: u.handle });
        break;
      case "not-member":
        missingNames.push({ name: u.name, handle: u.handle });
        break;
      default:
        unknown++;
    }
  }
  return {
    ...base,
    guild: {
      inServer,
      pending: pendingNames.length,
      pendingNames,
      missing: missingNames.length,
      missingNames,
      unknown,
    },
  };
}

/**
 * The "will the announcement actually reach this player?" note, appended to
 * the toast of actions that create an obligation for someone — a standin
 * assignment is the most action-demanding message the league sends, and if
 * the standin can't hear it, the CAPTAIN who arranged the cover is the one
 * who needs to know NOW, not on match night. Empty string when the player is
 * reachable — or when we simply can't tell (a Discord hiccup must not dress
 * itself up as "this player is unreachable"). Never throws: a toast garnish
 * must not be able to fail the assignment it rides on.
 */
export async function reachabilityNote(userId: string): Promise<string> {
  try {
    const u = await prisma.user.findUnique({
      where: { id: userId },
      select: { name: true, discordId: true },
    });
    if (!u) return "";
    if (!u.discordId) {
      return ` Heads up: ${u.name} hasn't linked Discord, so the announcement won't notify them — contact them directly.`;
    }
    const cfg = getGuildConfig();
    if (!cfg) return "";
    // Deadline-raced: the assignment is already committed, and behind a
    // contested rate gate the lookup's worst case (gate wait + timeout +
    // retry) is ~13s — a toast garnish must not hold the captain's success
    // message hostage that long. Timeout = unknown = silence, as always.
    const membership = await Promise.race([
      memoGuildMembership(u.discordId, cfg),
      new Promise<null>((r) => setTimeout(() => r(null), 2_500)),
    ]);
    if (membership === "not-member") {
      return ` Heads up: ${u.name} isn't in the league's Discord server, so the ping can't reach them — contact them directly.`;
    }
    if (membership === "pending") {
      return ` Heads up: ${u.name} hasn't accepted the Discord server's rules yet, so the ping can't reach them.`;
    }
    return "";
  } catch {
    return "";
  }
}

// Weekly news is a link in one specific public room. Never fall back to a
// league webhook (it may target a completely different channel).
async function communityContent(signal: AbortSignal) {
  const cfg = getGuildConfig();
  if (!cfg || !discordMutationsAllowed() || signal.aborted) return null;
  const channels = await resolvePublicTextChannels(cfg, ["community-content"], signal);
  return channels?.length === 1 ? { cfg, channel: channels[0] } : null;
}

export async function postCommunityLink(
  content: string,
  nonce: string,
  signal: AbortSignal,
): Promise<{ messageId: string } | "retry" | "uncertain"> {
  const target = await communityContent(signal);
  if (!target || signal.aborted) return "retry";
  const { cfg, channel } = target;
  const response = await call(cfg, `/channels/${channel}/messages`, "POST", {
    content,
    allowed_mentions: { parse: [] },
    flags: 1 << 12, // SUPPRESS_NOTIFICATIONS
    nonce,
    enforce_nonce: true,
  }, signal);
  // A lost response can mean the post is already visible. Don't blindly
  // repeat it after Discord's short nonce deduplication window has elapsed.
  if (!response || response.status >= 500) return "uncertain";
  if (!response.ok) return "retry";
  const sent = await response.json().catch(() => null);
  if (sent?.channel_id !== channel || typeof sent.id !== "string" || !SNOWFLAKE.test(sent.id)) {
    return "uncertain";
  }
  return { messageId: sent.id };
}

export async function deleteCommunityLink(messageId: string): Promise<"deleted" | "failed"> {
  const signal = AbortSignal.timeout(4000);
  const target = await communityContent(signal);
  if (!target || !SNOWFLAKE.test(messageId)) return "failed";
  const response = await call(target.cfg,
    `/channels/${target.channel}/messages/${messageId}`, "DELETE", undefined, signal);
  return response?.ok ? "deleted" : "failed";
}
