// OpenDota API client + SteamID helpers. OpenDota is a free, public REST API
// over Valve's Dota 2 match data (what Dotabuff-style sites are built on).
// Set OPENDOTA_API_KEY for higher rate limits (optional).

import type { PubStats } from "./pub-stats";
import { PUB_MATCH_FIELDS, summarizePubMatches } from "./pub-scout";
import { databaseDiagnostics } from "./db-observability";

const BASE = "https://api.opendota.com/api";
const STEAM64_BASE = BigInt("76561197960265728");
const MAX_DOTA_ACCOUNT_ID = BigInt(0xffffffff);

export const OPEN_DOTA_RECENT_TIMEOUT_MS = 8_000;
export const OPEN_DOTA_MATCH_TIMEOUT_MS = 12_000;
export const OPEN_DOTA_LEAGUE_TIMEOUT_MS = 12_000;
const MIN_OPEN_DOTA_START_BUDGET_MS = 250;

export type OpenDotaFetchOptions = {
  /** Absolute wall-clock deadline. Omitted manual calls retain normal limits. */
  deadlineMs?: number;
  signal?: AbortSignal;
  /** Player-initiated replay checks must never spend an API key quota. */
  anonymousMatchLookup?: true;
};

/** True only while an automated loop has enough time to start another call. */
export function canStartOpenDotaFetch(
  options: OpenDotaFetchOptions = {},
  minimumRemainingMs = MIN_OPEN_DOTA_START_BUDGET_MS,
): boolean {
  if (options.signal?.aborted) return false;
  return (
    options.deadlineMs === undefined ||
    options.deadlineMs - Date.now() >= minimumRemainingMs
  );
}

export function openDotaBudgetExpired(
  options: OpenDotaFetchOptions = {},
): boolean {
  return (
    options.signal?.aborted === true ||
    (options.deadlineMs !== undefined && Date.now() >= options.deadlineMs)
  );
}

function boundedSignal(
  timeoutMs: number,
  options: OpenDotaFetchOptions,
): AbortSignal | null {
  if (!canStartOpenDotaFetch(options)) return null;
  const remaining =
    options.deadlineMs === undefined
      ? timeoutMs
      : Math.max(1, options.deadlineMs - Date.now());
  const timeout = AbortSignal.timeout(Math.min(timeoutMs, remaining));
  return options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
}

/** Convert a 64-bit SteamID to a 32-bit Dota account id (or null if invalid). */
export function steamIdToAccountId(steamId64: string): number | null {
  try {
    const v = BigInt(steamId64) - STEAM64_BASE;
    return v > BigInt(0) && v <= MAX_DOTA_ACCOUNT_ID ? Number(v) : null;
  } catch {
    return null;
  }
}

export function accountIdToSteamId64(accountId: number): string {
  return (BigInt(accountId) + STEAM64_BASE).toString();
}

export { parseMatchId } from "./match-reference";

/**
 * Parse a Valve league id from user input: a raw id or a pasted league URL.
 *
 * The digit floor is the whole point, exactly as in `parseMatchId` above. A bare
 * `/(\d+)/` takes the FIRST digit run, and the admin card's own instructions
 * send the reader to the dota2.com league page — so pasting that URL stored a
 * league id of "2". That is not merely a wrong value: any truthy `dotaLeagueId`
 * puts
 * automatic result sync into league-feed-only mode, so the per-match roster scan
 * that had been working is switched off and NOTHING imports, with no error and
 * nothing to clear the field.
 *
 * Returns null for "no id here" so the caller can refuse rather than store junk;
 * an empty input is the caller's business (that means "clear it").
 */
export function parseLeagueId(input: string): string | null {
  const m = String(input)
    .trim()
    .match(/(\d{4,})/);
  return m ? m[1] : null;
}

/**
 * Parse a Dota account id from user input: a raw account id, a SteamID64, an
 * OpenDota/Dotabuff player URL, or a Steam profile URL. Returns the 32-bit id.
 */
export function parseAccountId(input: string): number | null {
  const match = String(input)
    .trim()
    .match(/(\d{5,})/);
  if (!match) return null;
  const digits = match[1];
  if (digits.length >= 17) return steamIdToAccountId(digits);
  const n = Number(digits);
  // Account ids are 32-bit — anything bigger is a mis-paste (e.g. a truncated
  // SteamID64) that would silently link a nonexistent account.
  return Number.isSafeInteger(n) && n > 0 && n <= 0xffffffff ? n : null;
}

function withKey(url: string): string {
  const key = process.env.OPENDOTA_API_KEY;
  if (!key) return url;
  return `${url}${url.includes("?") ? "&" : "?"}api_key=${key}`;
}

/**
 * One per-metric benchmark from OpenDota: the player's raw value and their
 * percentile (0..1) against everyone playing that hero worldwide. Present on
 * plain /matches/{id} payloads — no replay parse required.
 */
export type OpenDotaBenchmark = { raw?: number | null; pct?: number | null };

export type OpenDotaPlayer = {
  account_id: number | null;
  player_slot: number;
  hero_id: number;
  isRadiant?: boolean;
  kills: number;
  deaths: number;
  assists: number;
  personaname?: string | null;
  net_worth?: number;
  last_hits?: number;
  gold_per_min?: number;
  xp_per_min?: number;
  denies?: number;
  level?: number;
  hero_damage?: number;
  tower_damage?: number;
  hero_healing?: number;
  benchmarks?: Record<string, OpenDotaBenchmark> | null;
  // Parsed-replay fields: present only once OpenDota has parsed the replay
  // (OpenDotaMatch.version is set), absent on a basic payload. Inhouse
  // grades read them through inhouseBoxStats (inhouse-box.ts).
  /** Damage taken, keyed by its source unit ("npc_dota_hero_axe", creeps…). */
  damage_taken?: Record<string, number> | null;
  /** Seconds of stun applied to enemy heroes. */
  stuns?: number | null;
  obs_placed?: number | null;
  sen_placed?: number | null;
  /** Enemy observer and sentry wards destroyed. */
  observer_kills?: number | null;
  sentry_kills?: number | null;
  camps_stacked?: number | null;
  towers_killed?: number | null;
  roshans_killed?: number | null;
  // Replay timeline arrays are transient. The league importer stores only
  // bounded measurements after checking the timestamps and attribution.
  times?: number[] | null;
  lh_t?: number[] | null;
  gold_t?: number[] | null;
  kills_log?: { time: number; key: string }[] | null;
  obs_log?: { time: number; key?: string }[] | null;
  purchase_log?: { time: number; key: string }[] | null;
  /** Gold at ten minutes as a percentage of a fixed lane income baseline. */
  lane_efficiency_pct?: number | null;
  /** Seconds spent dead. */
  life_state_dead?: number | null;
  firstblood_claimed?: number | null;
  /** Kill streaks by length, from three up. */
  kill_streaks?: Record<string, number> | null;
  /** 1 bottom, 2 mid, 3 top. */
  lane?: number | null;
  is_roaming?: boolean | null;
  /** Multi-kills by size ({"2": 3, "3": 1} = three double kills, one triple). */
  multi_kills?: Record<string, number> | null;
  // End-of-game items (ids, 0 for an empty slot), on every payload, parsed
  // replay or not. Read through playerItemsFromOpenDota (player-items.ts).
  item_0?: number;
  item_1?: number;
  item_2?: number;
  item_3?: number;
  item_4?: number;
  item_5?: number;
  backpack_0?: number;
  backpack_1?: number;
  backpack_2?: number;
  item_neutral?: number;
  item_neutral2?: number;
};

export type OpenDotaMatch = {
  match_id: number;
  radiant_win: boolean;
  duration: number;
  start_time: number;
  radiant_score?: number;
  dire_score?: number;
  leagueid?: number;
  // Dota's game mode (21 = 1v1 Solo Mid) and lobby type. Present on every
  // /matches payload; optional because nothing older than the 1v1 checks
  // reads them.
  game_mode?: number;
  lobby_type?: number;
  /** Set once OpenDota has parsed the replay; null or absent before. */
  version?: number | null;
  // Read through buildGameStory (game-story.ts). The draft is on every
  // payload; the other three only after the replay is parsed.
  picks_bans?: unknown;
  radiant_gold_adv?: unknown;
  objectives?: unknown;
  first_blood_time?: number | null;
  players: OpenDotaPlayer[];
};

/**
 * One match's full payload, or null. When `report` is passed, a null that
 * came from OpenDota's 404 (it has no such match, so asking again won't help)
 * sets `report.missing`; every other null (rate limit, outage, timeout, an
 * unusable body) leaves it false and is worth retrying later.
 */
export async function fetchOpenDotaMatch(
  dotaMatchId: string,
  options: OpenDotaFetchOptions = {},
  report?: { missing: boolean },
): Promise<OpenDotaMatch | null> {
  const signal = boundedSignal(OPEN_DOTA_MATCH_TIMEOUT_MS, options);
  if (!signal) return null;
  const started = performance.now();
  let success = false;
  try {
    const url = `${BASE}/matches/${dotaMatchId}`;
    const res = await fetch(options.anonymousMatchLookup ? url : withKey(url), {
      cache: "no-store",
      // A hung OpenDota call would otherwise block the server action (or the
      // inhouse poll) indefinitely — the sibling fetchers all time out too.
      signal,
    });
    if (!res.ok) {
      if (res.status === 404 && report) report.missing = true;
      return null;
    }
    const data = await res.json();
    if (!data || data.error || !Array.isArray(data.players)) return null;
    success = true;
    return data as OpenDotaMatch;
  } catch {
    return null;
  } finally {
    databaseDiagnostics.provider("match", performance.now() - started, success);
  }
}

/**
 * Recent match ids for a player (needs public match data enabled in Dota).
 * `null` = OpenDota unreachable (non-2xx, rate limit, timeout) — NOT the same
 * as an empty history; callers reasoning about "is this player private?" must
 * not conflate the two (same rule as fetchRankTier's ok flag).
 */
export async function fetchRecentMatchIds(
  accountId: number,
  limit = 20,
  options: OpenDotaFetchOptions = {},
): Promise<number[] | null> {
  const signal = boundedSignal(OPEN_DOTA_RECENT_TIMEOUT_MS, options);
  if (!signal) return null;
  const started = performance.now();
  let success = false;
  try {
    const res = await fetch(
      withKey(`${BASE}/players/${accountId}/recentMatches`),
      { cache: "no-store", signal },
    );
    if (!res.ok) return null;
    const data = await res.json();
    if (!Array.isArray(data)) return null;
    const ids = data
      .slice(0, limit)
      .map((m: { match_id?: number }) => m.match_id)
      .filter((x): x is number => typeof x === "number");
    success = true;
    return ids;
  } catch {
    return null;
  } finally {
    databaseDiagnostics.provider("recent", performance.now() - started, success);
  }
}

/**
 * One entry of a player's /recentMatches, as the 1v1 result scan reads it:
 * which match, when it started, its mode and lobby type, and the player's
 * slot (under 128 is Radiant). A field OpenDota left out is null.
 */
export type OpenDotaRecentMatch = {
  match_id: number;
  start_time: number;
  game_mode: number | null;
  lobby_type: number | null;
  player_slot: number | null;
};

const finiteOrNull = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;

/**
 * A player's recent matches with the fields the 1v1 scan needs (the
 * fetchRecentMatchIds endpoint, read wider). Same contract: `null` =
 * OpenDota unreachable (non-2xx, rate limit, timeout, an unusable body),
 * never the same as `[]`, an empty or private history. Entries without a
 * match id or start time are dropped.
 */
export async function fetchRecentMatches(
  accountId: number,
  limit = 20,
  options: OpenDotaFetchOptions = {},
): Promise<OpenDotaRecentMatch[] | null> {
  const signal = boundedSignal(OPEN_DOTA_RECENT_TIMEOUT_MS, options);
  if (!signal) return null;
  const started = performance.now();
  let success = false;
  try {
    const res = await fetch(
      withKey(`${BASE}/players/${accountId}/recentMatches`),
      { cache: "no-store", signal },
    );
    if (!res.ok) return null;
    const data = await res.json();
    if (!Array.isArray(data)) return null;
    const rows: OpenDotaRecentMatch[] = [];
    for (const m of data.slice(0, limit) as Record<string, unknown>[]) {
      const matchId = finiteOrNull(m?.match_id);
      const startTime = finiteOrNull(m?.start_time);
      if (matchId === null || startTime === null) continue;
      rows.push({
        match_id: matchId,
        start_time: startTime,
        game_mode: finiteOrNull(m.game_mode),
        lobby_type: finiteOrNull(m.lobby_type),
        player_slot: finiteOrNull(m.player_slot),
      });
    }
    success = true;
    return rows;
  } catch {
    return null;
  } finally {
    databaseDiagnostics.provider("recent", performance.now() - started, success);
  }
}

/**
 * Result of a rank fetch. `ok:false` means OpenDota couldn't be reached — a
 * rate-limit (HTTP 429), 5xx, or an 8s timeout — which is NOT the same as "no
 * medal". Callers doing a bulk sync must not overwrite a stored medal with the
 * null from a failed call, or a busy moment silently wipes everyone's rank.
 * `ok:true` means OpenDota answered; `rankTier` is the medal, or null when the
 * profile is genuinely unranked / has public match data off.
 */
export type RankTierResult =
  | { ok: true; rankTier: number | null; fhUnavailable: boolean | null }
  | { ok: false; rankTier: null; fhUnavailable: null; accountMissing?: true };

/**
 * Fetch a player's ranked medal, distinguishing "unreachable" from "no rank".
 * Also carries `profile.fh_unavailable` — OpenDota's "full history
 * unavailable" flag, true when the player's "Expose Public Match Data" is off.
 * That setting is the #1 reason automatic result import can't see a player's
 * games, so every medal refresh doubles as a private-data check. Null when
 * OpenDota didn't include the field.
 */
export async function fetchRankTier(
  accountId: number,
): Promise<RankTierResult> {
  try {
    const res = await fetch(withKey(`${BASE}/players/${accountId}`), {
      cache: "no-store",
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return {
      ok: false, rankTier: null, fhUnavailable: null,
      ...((res.status === 404 || res.status === 410) && { accountMissing: true }),
    };
    const data = await res.json();
    const rankTier =
      typeof data?.rank_tier === "number" ? data.rank_tier : null;
    const fh = data?.profile?.fh_unavailable;
    return {
      ok: true,
      rankTier,
      fhUnavailable: typeof fh === "boolean" ? fh : null,
    };
  } catch {
    return { ok: false, rankTier: null, fhUnavailable: null };
  }
}

/**
 * A player's current ranked medal (OpenDota rank_tier), or null if unavailable.
 * Convenience wrapper over `fetchRankTier` that collapses "unreachable" and "no
 * rank" back to null — only safe where a null result won't overwrite a stored
 * medal (e.g. the signup fetch, which writes only when it gets a real medal).
 */
export async function fetchPlayerRankTier(
  accountId: number,
): Promise<number | null> {
  return (await fetchRankTier(accountId)).rankTier;
}

/**
 * Result of a pub-scouting fetch — the fetchRankTier contract: `ok:false`
 * means OpenDota couldn't be reached (429/5xx/timeout/garbage), which is NOT
 * the same as "no games". Callers must never overwrite a stored snapshot on a
 * failed call, or a busy moment silently wipes everyone's scouting data.
 */
export type PubStatsResult =
  { ok: true; stats: PubStats } | { ok: false; stats: null; accountMissing?: true };

/**
 * A player's pub-game scouting snapshot: W/L over their last ≤100 games
 * (/players/{id}/wl?limit=100), all-time games / most-played heroes /
 * last-played time (/players/{id}/heroes), and how they play from their last
 * ≤100 games of every mode (/players/{id}/matches with `significant=0`, so
 * Turbo shows; folded into counts by `summarizePubMatches`). Three calls, run
 * in parallel — all must answer or the whole fetch reports unreachable, so a
 * half-answer never masquerades as a snapshot. A player with match data
 * private legitimately returns all-zero figures and no rows; that is a real
 * answer, stored as such (the UI treats an empty window as "nothing
 * scoutable").
 */
export async function fetchPubStats(
  accountId: number,
): Promise<PubStatsResult> {
  try {
    const project = PUB_MATCH_FIELDS.map((f) => `project=${f}`).join("&");
    const [wlRes, heroesRes, matchesRes] = await Promise.all([
      fetch(withKey(`${BASE}/players/${accountId}/wl?limit=100`), {
        cache: "no-store",
        signal: AbortSignal.timeout(8000),
      }),
      fetch(withKey(`${BASE}/players/${accountId}/heroes`), {
        cache: "no-store",
        signal: AbortSignal.timeout(8000),
      }),
      fetch(
        withKey(
          `${BASE}/players/${accountId}/matches?limit=100&significant=0&${project}`,
        ),
        { cache: "no-store", signal: AbortSignal.timeout(8000) },
      ),
    ]);
    const failures = [wlRes, heroesRes, matchesRes].filter((response) => !response.ok);
    if (failures.length) {
      const missing = failures.every(({ status }) => status === 404 || status === 410);
      return { ok: false, stats: null, ...(missing && { accountMissing: true }) };
    }
    const wl = await wlRes.json();
    const heroes = await heroesRes.json();
    const matches = await matchesRes.json();
    const wins = wl?.win;
    const losses = wl?.lose;
    if (
      typeof wins !== "number" ||
      typeof losses !== "number" ||
      !Array.isArray(heroes) ||
      !Array.isArray(matches)
    ) {
      return { ok: false, stats: null };
    }
    // OpenDota has historically served hero_id as a STRING on this endpoint —
    // coerce rather than trust the type.
    const rows = heroes
      .map((h: Record<string, unknown>) => ({
        heroId: Number(h?.hero_id),
        games: Number(h?.games) || 0,
        wins: Number(h?.win) || 0,
        lastPlayed: Number(h?.last_played) || 0,
      }))
      .filter((h) => Number.isFinite(h.heroId) && h.heroId > 0);
    const totalGames = rows.reduce((s, h) => s + h.games, 0);
    const lastPlayedAt = rows.reduce((m, h) => Math.max(m, h.lastPlayed), 0);
    const topHeroes = rows
      .filter((h) => h.games > 0)
      .sort((a, b) => b.games - a.games)
      .slice(0, 5)
      .map(({ heroId, games, wins: w }) => ({ heroId, games, wins: w }));
    return {
      ok: true,
      stats: {
        recentWins: wins,
        recentLosses: losses,
        totalGames,
        lastPlayedAt: lastPlayedAt > 0 ? lastPlayedAt : null,
        topHeroes,
        scout: summarizePubMatches(matches),
      },
    };
  } catch {
    return { ok: false, stats: null };
  }
}

/**
 * All match ids for a Valve league id (from OpenDota
 * /leagues/{id}/matchIds). Unlike the sibling `/matches` summary route, this
 * feed includes amateur leagues.
 *
 * `null` means OpenDota was UNREACHABLE (429/5xx/timeout/garbage) — the
 * fetchRecentMatchIds contract — vs `[]` for a league with genuinely no
 * games. Collapsing both to [] left syncLeagueGames unable to tell an outage
 * from an empty league: the auto path burned its throttle interval and the
 * admin's manual toast implied zero league games during a blip.
 */
export async function fetchLeagueMatchIds(
  leagueId: string,
  options: OpenDotaFetchOptions = {},
): Promise<number[] | null> {
  const signal = boundedSignal(OPEN_DOTA_LEAGUE_TIMEOUT_MS, options);
  if (!signal) return null;
  const started = performance.now();
  let success = false;
  try {
    const res = await fetch(withKey(`${BASE}/leagues/${leagueId}/matchIds`), {
      cache: "no-store",
      signal,
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (!Array.isArray(data)) return null;

    // The live endpoint currently emits numbers while OpenDota's published
    // schema declares decimal strings. Accept both representations, but fail
    // the whole response closed if any element is malformed: silently turning
    // provider drift into an empty/partial league would burn the auto-sync
    // throttle and could strand real games.
    const ids: number[] = [];
    const seen = new Set<number>();
    for (const value of data) {
      const id =
        typeof value === "number"
          ? value
          : typeof value === "string" && /^\d+$/.test(value)
            ? Number(value)
            : Number.NaN;
      if (!Number.isSafeInteger(id) || id <= 0) return null;
      if (seen.has(id)) continue;
      seen.add(id);
      ids.push(id);
    }
    success = true;
    return ids;
  } catch {
    return null;
  } finally {
    databaseDiagnostics.provider("league", performance.now() - started, success);
  }
}
