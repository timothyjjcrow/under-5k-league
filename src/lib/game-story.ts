import type { OpenDotaMatch, OpenDotaPlayer } from "./dota";

/**
 * How one Dota game went: the draft in order, the gold lead by the minute,
 * the big objectives and each hero's moments. Built once from OpenDota's match
 * payload and stored as JSON (GameStory.data), for league and inhouse games
 * alike. It knows heroes and sides, never people: the pages match a hero to
 * its player through the game's own box score, so an identity repair there is
 * right here too.
 */

export type StoryPick = { heroId: number; radiant: boolean; pick: boolean };

export type StoryEventKind = "tower" | "barracks" | "roshan" | "tormentor";
/** `radiant` is the side that got it, never the side that lost it. */
export type StoryEvent = { at: number; kind: StoryEventKind; radiant: boolean };

export type StoryHero = {
  heroId: number;
  radiant: boolean;
  /** Largest multi-kill: 2 = double … 5 = rampage; 0 for none. */
  multi: number;
  /** Longest kill streak without dying, 0 below three. */
  streak: number;
  /** 1 bottom, 2 mid, 3 top. Null when they roamed or OpenDota can't say. */
  lane: number | null;
  /** Gold earned by 10:00. */
  gold10: number | null;
  observers: number;
  sentries: number;
  dewards: number;
  stacks: number;
};

export type GameStory = {
  /** Bans and picks in order; empty for a mode without a draft. */
  draft: StoryPick[];
  /** Radiant's gold lead at each minute from 0:00; empty until parsed. */
  gold: number[];
  events: StoryEvent[];
  heroes: StoryHero[];
  /** Seconds in, and who got it. Negative: before the creeps. */
  firstBlood: { at: number; heroId: number; radiant: boolean } | null;
};

const MAX_MINUTES = 300;
const MAX_DRAFT = 40;
const MAX_EVENTS = 80;
const MAX_LEAD = 1_000_000;
const TEN = 600;

const whole = (v: unknown, min: number, max: number): number | null =>
  typeof v === "number" && Number.isSafeInteger(v) && v >= min && v <= max ? v : null;
const count = (v: unknown) => whole(v, 0, 10_000) ?? 0;
const hero = (v: unknown) => whole(v, 1, 9_999);
const isObject = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
const list = (v: unknown, max: number): Record<string, unknown>[] =>
  Array.isArray(v) ? v.slice(0, max).filter(isObject) : [];

const onRadiant = (p: Pick<OpenDotaPlayer, "isRadiant" | "player_slot">) =>
  p.isRadiant ?? p.player_slot < 128;

/** The largest key of a { size: count } map that happened at least once. */
function largest(map: unknown, max: number): number {
  if (!isObject(map)) return 0;
  return Object.entries(map).reduce((best, [size, times]) => {
    const n = whole(Number(size), 2, max);
    return n && typeof times === "number" && times > 0 ? Math.max(best, n) : best;
  }, 0);
}

function goldAtTen(p: OpenDotaPlayer): number | null {
  if (!Array.isArray(p.times) || !Array.isArray(p.gold_t) || p.times.length !== p.gold_t.length) return null;
  const i = p.times.indexOf(TEN);
  return i < 0 ? null : whole(p.gold_t[i], 0, 100_000);
}

function draftOf(od: OpenDotaMatch): StoryPick[] {
  return list(od.picks_bans, MAX_DRAFT)
    .map((row, i) => ({ row, order: whole(row.order, 0, 1_000) ?? i }))
    .sort((a, b) => a.order - b.order)
    .flatMap(({ row }) => {
      const heroId = hero(row.hero_id);
      return heroId && (row.team === 0 || row.team === 1) && typeof row.is_pick === "boolean"
        ? [{ heroId, radiant: row.team === 0, pick: row.is_pick }]
        : [];
    });
}

function eventsOf(od: OpenDotaMatch): StoryEvent[] {
  return list(od.objectives, 500).flatMap((row): StoryEvent[] => {
    const at = whole(row.time, -600, 86_400);
    if (at === null) return [];
    if (row.type === "building_kill" && typeof row.key === "string") {
      const lost = row.key.includes("goodguys") ? true : row.key.includes("badguys") ? false : null;
      const kind = row.key.includes("_rax_") ? "barracks" : row.key.includes("_tower") ? "tower" : null;
      return lost === null || !kind ? [] : [{ at, kind, radiant: !lost }];
    }
    const kind = row.type === "CHAT_MESSAGE_ROSHAN_KILL" ? "roshan"
      : row.type === "CHAT_MESSAGE_MINIBOSS_KILL" ? "tormentor" : null;
    // Chat events name the team by Dota's own number: 2 Radiant, 3 Dire.
    return kind && (row.team === 2 || row.team === 3) ? [{ at, kind, radiant: row.team === 2 }] : [];
  }).slice(0, MAX_EVENTS);
}

/**
 * The story OpenDota's payload tells, or null when it tells none (saved
 * evidence that dropped the fields). `parsed` says whether the replay is in:
 * the draft is there straight away, the rest only after it.
 */
export function buildGameStory(od: OpenDotaMatch): { story: GameStory; parsed: boolean } | null {
  const gold = Array.isArray(od.radiant_gold_adv)
    ? od.radiant_gold_adv.slice(0, MAX_MINUTES).map((v) => whole(v, -MAX_LEAD, MAX_LEAD))
    : [];
  // One bad minute would shift every later one, so the whole line goes.
  const lead = gold.length > 1 && gold.every((v): v is number => v !== null) ? gold : [];
  const parsed = lead.length > 0;
  const heroes = !parsed ? [] : od.players.slice(0, 10).flatMap((p): StoryHero[] => {
    const heroId = hero(p.hero_id);
    return heroId ? [{
      heroId,
      radiant: onRadiant(p),
      multi: Math.min(5, largest(p.multi_kills, 5)),
      streak: largest(p.kill_streaks, 100),
      lane: p.is_roaming ? null : whole(p.lane, 1, 3),
      gold10: goldAtTen(p),
      observers: count(p.obs_placed),
      sentries: count(p.sen_placed),
      dewards: count(p.observer_kills) + count(p.sentry_kills),
      stacks: count(p.camps_stacked),
    }] : [];
  });
  const first = od.players.find((p) => p.firstblood_claimed === 1);
  const firstAt = whole(od.first_blood_time, -600, 86_400);
  // OpenDota reports a first blood before the creeps as 0; the event has the
  // real second.
  const event = list(od.objectives, 500).find((row) => row.type === "CHAT_MESSAGE_FIRSTBLOOD");
  const at = whole(event?.time, -600, 86_400) ?? firstAt;
  const firstHero = hero(first?.hero_id);
  const story: GameStory = {
    draft: draftOf(od),
    gold: lead,
    events: parsed ? eventsOf(od) : [],
    heroes,
    firstBlood: parsed && first && firstHero && at !== null
      ? { at, heroId: firstHero, radiant: onRadiant(first) } : null,
  };
  return story.draft.length || parsed ? { story, parsed } : null;
}

/** Stored JSON is a cache, not a trusted value: anything off is dropped. */
export function parseGameStory(json: string | null | undefined): GameStory | null {
  let raw: unknown;
  try { raw = JSON.parse(json ?? ""); } catch { return null; }
  if (!isObject(raw)) return null;
  const side = (row: Record<string, unknown>) => typeof row.radiant === "boolean";
  const draft = list(raw.draft, MAX_DRAFT).filter((row) => hero(row.heroId) && side(row) && typeof row.pick === "boolean");
  const gold = Array.isArray(raw.gold) && raw.gold.length <= MAX_MINUTES &&
    raw.gold.every((v) => whole(v, -MAX_LEAD, MAX_LEAD) !== null) ? raw.gold : [];
  const kinds = new Set<unknown>(["tower", "barracks", "roshan", "tormentor"]);
  const events = list(raw.events, MAX_EVENTS).filter((row) =>
    whole(row.at, -600, 86_400) !== null && kinds.has(row.kind) && side(row));
  const heroes = list(raw.heroes, 10).filter((row) => hero(row.heroId) && side(row)).map((row): StoryHero => ({
    heroId: row.heroId as number,
    radiant: row.radiant as boolean,
    multi: whole(row.multi, 0, 5) ?? 0,
    streak: whole(row.streak, 0, 100) ?? 0,
    lane: whole(row.lane, 1, 3),
    gold10: whole(row.gold10, 0, 100_000),
    observers: count(row.observers),
    sentries: count(row.sentries),
    dewards: count(row.dewards),
    stacks: count(row.stacks),
  }));
  const fb = raw.firstBlood;
  const story: GameStory = {
    draft: draft as unknown as StoryPick[],
    gold: gold as number[],
    events: events as unknown as StoryEvent[],
    heroes,
    firstBlood: isObject(fb) && hero(fb.heroId) && side(fb) && whole(fb.at, -600, 86_400) !== null
      ? (fb as unknown as NonNullable<GameStory["firstBlood"]>) : null,
  };
  return story.draft.length || story.gold.length ? story : null;
}

// ---- What the pages say about a story ---------------------------------------

/** 754 → "12:34"; a first blood before the creeps reads "-0:29". */
export function gameClock(seconds: number): string {
  const s = Math.abs(seconds);
  return `${seconds < 0 ? "-" : ""}${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

const MULTI = ["", "", "Double kill", "Triple kill", "Ultra kill", "Rampage"];
export const multiKillName = (size: number) => MULTI[Math.min(5, Math.max(0, size))] ?? "";

/** The most the winners were behind, and when. Null under 1,000 gold. */
export function comeback(story: Pick<GameStory, "gold">, radiantWin: boolean): { gold: number; minute: number } | null {
  let worst = 0;
  let minute = 0;
  story.gold.forEach((lead, i) => {
    const behind = radiantWin ? -lead : lead;
    if (behind > worst) { worst = behind; minute = i; }
  });
  return worst >= 1_000 ? { gold: worst, minute } : null;
}

export type LaneResult = {
  lane: "Top" | "Mid" | "Bottom";
  radiantHero: number;
  direHero: number;
  /** Radiant's best hero minus Dire's, in gold at 10:00. */
  lead: number;
};

/** Each lane's richest hero a side at ten minutes, top to bottom. */
export function laneResults(story: Pick<GameStory, "heroes">): LaneResult[] {
  return ([[3, "Top"], [2, "Mid"], [1, "Bottom"]] as const).flatMap(([lane, name]) => {
    const best = (radiant: boolean) => story.heroes
      .filter((h) => h.lane === lane && h.radiant === radiant && h.gold10 !== null)
      .sort((a, b) => b.gold10! - a.gold10! || a.heroId - b.heroId)[0];
    const [r, d] = [best(true), best(false)];
    return r && d ? [{ lane: name, radiantHero: r.heroId, direHero: d.heroId, lead: r.gold10! - d.gold10! }] : [];
  });
}

/** Under this much gold at ten minutes a lane is called even. */
export const LANE_EVEN = 300;

export type StoryMoment = { key: string; heroId: number; radiant: boolean; text: string };

/**
 * The handful of things people talk about afterwards, biggest first: multi
 * kills from a triple up, first blood, a long streak and the most wards.
 */
export function storyMoments(story: GameStory): StoryMoment[] {
  const moments: StoryMoment[] = [];
  const by = [...story.heroes].sort((a, b) => b.multi - a.multi || b.streak - a.streak || a.heroId - b.heroId);
  for (const h of by) {
    if (h.multi >= 3) moments.push({ key: `multi-${h.heroId}`, heroId: h.heroId, radiant: h.radiant, text: multiKillName(h.multi) });
  }
  if (story.firstBlood) {
    const { heroId, radiant, at } = story.firstBlood;
    moments.push({ key: "first-blood", heroId, radiant, text: `First blood ${at < 0 ? "before the horn" : `at ${gameClock(at)}`}` });
  }
  const streak = [...by].sort((a, b) => b.streak - a.streak || a.heroId - b.heroId)[0];
  if (streak && streak.streak >= 8) {
    moments.push({ key: "streak", heroId: streak.heroId, radiant: streak.radiant, text: `${streak.streak} kills in a row` });
  }
  const wards = (h: StoryHero) => h.observers + h.sentries;
  const warder = [...by].sort((a, b) => wards(b) - wards(a) || a.heroId - b.heroId)[0];
  if (warder && wards(warder) >= 10) {
    moments.push({ key: "wards", heroId: warder.heroId, radiant: warder.radiant, text: `${wards(warder)} wards placed` });
  }
  return moments;
}

// ---- When to ask OpenDota again ---------------------------------------------

/** After this many looks without a parsed replay, the draft alone stays. */
const RECHECK_MS = [30 * 60_000, 3 * 3_600_000, 24 * 3_600_000];
/** Valve deletes replays after about two weeks, so an older game won't gain one. */
const REPLAY_LIFE_MS = 14 * 86_400_000;

/** When to look again after `checks` unparsed answers, or null to stop. */
export function nextStoryCheck(checks: number, startTimeSecs: number, nowMs: number): Date | null {
  const wait = RECHECK_MS[checks - 1];
  return wait === undefined || nowMs - startTimeSecs * 1_000 > REPLAY_LIFE_MS ? null : new Date(nowMs + wait);
}
