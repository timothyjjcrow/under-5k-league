import type { CoachReplay } from "./coach-types";
import type { OpenDotaMatch, OpenDotaPlayer } from "./dota";
import { heroById } from "./heroes";

// No raw logs, names, coordinates or arbitrary provider keys are retained.
export const UTILITY: ReadonlySet<string> = new Set([
  "force_staff", "glimmer_cape", "mekansm", "solar_crest", "lotus_orb",
  "pipe", "pavise", "guardian_greaves", "cyclone",
]);
const MAX_DURATION = 86_400;
const MAX_EVENTS = 2_048;
const TEN = 600;
const EARLIEST = -600;

// Use one eligibility rule for the review row and the server action.
export function canCheckReplay(dotaMatchId: string, duration: number) {
  return /^[1-9]\d{0,14}$/.test(dotaMatchId) && Number.isInteger(duration) &&
    duration >= 0 && duration <= MAX_DURATION;
}

/** Zero is the legacy sentinel for an unrecorded game length. Keep the
 * recorded facts for those games but never compute duration-based rates. */
export function savedReplay(value: unknown, duration: number, deaths: number) {
  return parseCoachReplay(value, duration === 0 ? undefined : duration, deaths);
}

function integer(value: unknown, max: number, min = 0) {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= min && value <= max
    ? value : null;
}
function decimal(value: unknown, max: number) {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= max ? value : null;
}

function utilityItem(value: unknown, duration: number): CoachReplay["firstUtility"] {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  const seconds = integer(row.seconds, duration, EARLIEST);
  return seconds !== null && typeof row.key === "string" && UTILITY.has(row.key)
    ? { key: row.key, seconds } : null;
}

/** Validate each measurement independently at both storage boundaries. */
export function parseCoachReplay(value: unknown, duration = MAX_DURATION, deaths = 100): CoachReplay | null {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      integer(duration, MAX_DURATION, 1) === null) return null;
  const row = value as Record<string, unknown>;
  const facts: CoachReplay = {
    lastHits10: duration >= TEN ? integer(row.lastHits10, 1_000) : null,
    gold10: duration >= TEN ? integer(row.gold10, 100_000) : null,
    // OpenDota uses a fixed ten-minute baseline. Extra income can push this above 100%.
    laneEfficiency: duration >= TEN ? decimal(row.laneEfficiency, 1_000) : null,
    deaths10: duration >= TEN ? integer(row.deaths10, Math.min(100, deaths)) : null,
    observerWards: integer(row.observerWards, MAX_EVENTS),
    sentryWards: integer(row.sentryWards, MAX_EVENTS),
    dewards: integer(row.dewards, MAX_EVENTS),
    stacks: integer(row.stacks, MAX_EVENTS),
    stuns: decimal(row.stuns, duration * 10),
    deadSeconds: integer(row.deadSeconds, duration),
    firstWard: integer(row.firstWard, duration, EARLIEST),
    firstBoots: integer(row.firstBoots, duration, EARLIEST),
    firstUtility: utilityItem(row.firstUtility, duration),
  };
  if (facts.observerWards === 0) facts.firstWard = null;
  return Object.values(facts).some(v => v !== null) ? facts : null;
}

// The provider can supply any JSON property. Only our evidence reader can
// restore the symbol that identifies previously derived facts.
const savedFacts = Symbol("import evidence");
type EvidencePlayer = OpenDotaPlayer & { [savedFacts]?: CoachReplay };

export function restoreReplayEvidence(player: OpenDotaPlayer & { coachReplay?: unknown }, duration: number): OpenDotaPlayer {
  const { coachReplay: stored, ...original } = player;
  const facts = parseCoachReplay(stored, duration);
  return facts ? Object.assign(original, { [savedFacts]: facts }) : original;
}

function tenMinuteSample(times: number[] | null | undefined, values: number[] | null | undefined, duration: number) {
  if (!Array.isArray(times) || !Array.isArray(values) || times.length > MAX_EVENTS ||
      values.length !== times.length || duration < TEN) return null;
  // Match the actual sample timestamp. Some exports include pre-game samples.
  const i = times.indexOf(TEN);
  if (i < 0 || times.lastIndexOf(TEN) !== i) return null;
  return values[i];
}

function firstObserver(player: OpenDotaPlayer, duration: number) {
  const log = player.obs_log;
  if (!Array.isArray(log) || log.length > MAX_EVENTS ||
      (player.obs_placed != null && player.obs_placed !== log.length)) return null;
  let first: number | null = null;
  for (const entry of log) {
    const time = integer(entry?.time, duration, EARLIEST);
    if (time === null) return null;
    if (first === null || time < first) first = time;
  }
  return first;
}

type Purchases = Pick<CoachReplay, "firstBoots" | "firstUtility">;
function purchases(player: OpenDotaPlayer, duration: number): Purchases {
  const none = { firstBoots: null, firstUtility: null };
  const log = player.purchase_log;
  if (!Array.isArray(log) || log.length > MAX_EVENTS) return none;
  const first: Purchases = { ...none };
  for (const entry of log) {
    const time = integer(entry?.time, duration, EARLIEST);
    if (time === null || typeof entry.key !== "string" || !entry.key || entry.key.length > 128) return none;
    const key = entry.key;
    if (key === "boots" && (first.firstBoots === null || time < first.firstBoots)) first.firstBoots = time;
    if (UTILITY.has(key) && (!first.firstUtility || time < first.firstUtility.seconds)) {
      first.firstUtility = { key, seconds: time };
    }
  }
  return first;
}

/** Only enemy-credited deaths are observable. If any of the five enemies
 * has an incomplete kill log, a missing kill cannot be counted as zero. */
function deathsBeforeTen(match: OpenDotaMatch, player: OpenDotaPlayer): number | null {
  if (match.duration < TEN || !Array.isArray(match.players) || match.players.length !== 10 ||
      !match.players.includes(player)) return null;
  const slots = new Set<number>();
  const heroes = new Set<number>();
  const allies = new Map<string, OpenDotaPlayer>();
  const enemies: OpenDotaPlayer[] = [];
  const radiant = player.player_slot < 128;
  for (const p of match.players) {
    const hero = heroById(p?.hero_id);
    if (!hero || heroes.has(p.hero_id) || slots.has(p.player_slot) ||
        integer(p.player_slot, 132) === null || (p.player_slot > 4 && p.player_slot < 128) ||
        (p.isRadiant != null && p.isRadiant !== (p.player_slot < 128))) return null;
    heroes.add(p.hero_id);
    slots.add(p.player_slot);
    if ((p.player_slot < 128) === radiant) allies.set("npc_dota_hero_" + hero.key, p);
    else enemies.push(p);
  }
  const credits = new Map<OpenDotaPlayer, number>();
  const seen = new Set<string>();
  let count = 0;
  for (const enemy of enemies) {
    const log = enemy.kills_log;
    if (!Array.isArray(log) || log.length > MAX_EVENTS || log.length !== enemy.kills) return null;
    for (const entry of log) {
      const time = integer(entry?.time, match.duration, EARLIEST);
      const victim = allies.get(entry?.key);
      if (time === null || !victim || integer(victim.deaths, MAX_EVENTS) === null) return null;
      const key = victim.player_slot + "/" + time;
      if (seen.has(key)) return null;
      seen.add(key);
      const credited = (credits.get(victim) ?? 0) + 1;
      if (credited > victim.deaths) return null;
      credits.set(victim, credited);
      if (victim === player && time >= 0 && time < TEN) count++;
    }
  }
  return count;
}

export function coachReplay(match: OpenDotaMatch, player: OpenDotaPlayer): CoachReplay | null {
  if (integer(match?.version, 1_000_000, 1) === null ||
      integer(match.duration, MAX_DURATION, 1) === null || !player) return null;
  const stored = (player as EvidencePlayer)[savedFacts];
  if (stored) return parseCoachReplay(stored, match.duration);
  return parseCoachReplay({
    lastHits10: tenMinuteSample(player.times, player.lh_t, match.duration),
    gold10: tenMinuteSample(player.times, player.gold_t, match.duration),
    laneEfficiency: player.lane_efficiency_pct,
    deaths10: deathsBeforeTen(match, player),
    observerWards: player.obs_placed,
    sentryWards: player.sen_placed,
    dewards: player.observer_kills,
    stacks: player.camps_stacked,
    stuns: player.stuns,
    deadSeconds: player.life_state_dead,
    firstWard: firstObserver(player, match.duration),
    ...purchases(player, match.duration),
  }, match.duration);
}
