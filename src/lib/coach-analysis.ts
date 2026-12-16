import { UTILITY } from "./coach-replay";
import type { CoachGame } from "./coach-types";
import { ITEMS } from "./item-catalogue";
import { GRADE } from "./player-grades";

// These count individual appearances with a reading for this exact measure.
const MIN_OWN = 3;
const MIN_PEERS = 5;
const utilityNames = new Intl.ListFormat("en", { type: "disjunction" }).format(
  ITEMS.filter(item => UTILITY.has(item.img)).map(item => item.name),
);

export type CoachMetric = {
  key: string;
  label: string;
  definition: string;
  /** Signed seconds for time, percentages already scaled, otherwise see label. */
  unit: "time" | "%" | "";
  lower: boolean;
  precision: number;
  drill: string;
  position: number | null;
  value: number;
  count: number;
  /** Indices into the player's selection only. Never expose any peer record. */
  examples: { index: number; value: number }[];
  recent: number | null;
  recentCount: number;
  previous: number | null;
  previousCount: number;
  baseline: number | null;
  sample: number;
  players: number;
  spread: number | null;
};

export type CoachReport = {
  metrics: CoachMetric[];
  focus: CoachMetric[];
  strengths: CoachMetric[];
};

type Reading = number | null | undefined;
type Measure = Pick<CoachMetric, "key" | "label" | "definition" | "drill" | "precision"> &
  Partial<Pick<CoachMetric, "lower" | "unit">> & {
    read: (game: CoachGame) => Reading;
    // A practical review prompt, never a grade or a significance test. Avoid
    // calling out tiny gaps, or treating several farm measures as separate goals.
    prompt?: { area: string; gap: number; role?: "core" | "support" };
  };

function valid(value: Reading): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function rate(game: CoachGame, value: Reading, seconds = 600) {
  return valid(value) && valid(game.durationSecs) && game.durationSecs > 0
    ? value * seconds / game.durationSecs : null;
}

function measures(position: number | null): Measure[] {
  const support = position === 4 || position === 5;
  return [
    {
      key: "participation", label: "Kill participation", unit: "%", precision: 1,
      definition: "Share of team kills you earned or assisted. Excludes games without a team kill.",
      drill: support
        ? "Watch two fights you missed. Pause 30 seconds before each and check your route and teleport cooldown."
        : "Pick one fight you missed and check the wave, your next item and whether you could have joined in time.",
      read: ({ kills, assists, teamKills }) =>
        valid(kills) && valid(assists) && valid(teamKills) && teamKills > 0 && kills + assists <= teamKills
          ? 100 * (kills + assists) / teamKills : null,
      prompt: { area: "fights", gap: 6 },
    },
    {
      key: "deaths10", label: "Early deaths", lower: true, precision: 2,
      definition: "Deaths credited to enemy heroes from the horn until just before 10:00.",
      drill: support
        ? "Rewatch the lane before your first death. Check where your lane partner was when you started the trade."
        : "Pause before your first lane death and identify the last creep you could safely contest.",
      read: g => g.durationSecs >= 600 ? g.replay?.deaths10 : null,
      prompt: { area: "survival", gap: 0.4 },
    },
    {
      key: "deathsPer10", label: "Deaths per 10 min", lower: true, precision: 2,
      definition: "All deaths over the full game, scaled to ten minutes.",
      drill: "Rewatch a death away from your team. Check the minimap 15 seconds earlier and find the safest exit.",
      read: g => rate(g, g.deaths),
      prompt: { area: "survival", gap: 0.25 },
    },
    {
      key: "deadSeconds", label: "Time dead", lower: true, unit: "%", precision: 1,
      definition: "Share of game time spent waiting to respawn.",
      drill: "Find the longest respawn and review which objective was contested while you were out.",
      read: g => {
        const seconds = g.replay?.deadSeconds;
        return valid(seconds) && seconds <= g.durationSecs ? rate(g, seconds, 100) : null;
      },
    },
    {
      key: "lastHits10", label: "Last hits at 10 min", precision: 1,
      definition: "Last hits recorded at the ten-minute mark.",
      drill: "Review the first three waves. Count uncontested creeps you missed, then repeat that lane in practice.",
      read: g => g.durationSecs >= 600 ? g.replay?.lastHits10 : null,
      prompt: { area: "farm", gap: 5, role: "core" },
    },
    {
      key: "gold10", label: "Gold at 10 min", precision: 0,
      definition: "Gold earned by the ten-minute mark.",
      drill: "Trace the first ten minutes for waves lost to long rotations or trips back to base.",
      read: g => g.durationSecs >= 600 ? g.replay?.gold10 : null,
    },
    {
      key: "laneEfficiency", label: "Lane efficiency", unit: "%", precision: 1,
      definition: "OpenDota’s lane gold efficiency over the first ten minutes. Extra income can push it above 100%.",
      drill: "Review how far the wave moved from your tower after each pull or rotation.",
      read: g => g.durationSecs >= 600 ? g.replay?.laneEfficiency : null,
    },
    {
      key: "gpm", label: "Gold per minute", precision: 0,
      definition: "Gold earned per minute across the whole game.",
      drill: "Map out two minutes after leaving your lane. Look for an extra safe wave or camp along that route.",
      read: g => g.gpm,
      prompt: { area: "farm", gap: 45, role: "core" },
    },
    {
      key: "xpm", label: "Experience per minute", precision: 0,
      definition: "Experience gained per minute across the whole game.",
      drill: support
        ? "Review your first rotation. Identify a wave you could cover while a core was away."
        : "Find a long gap between level gains and check which waves went uncollected.",
      read: g => g.xpm,
      prompt: { area: "levels", gap: 55 },
    },
    {
      key: "lastHits", label: "Last hits per min", precision: 1,
      definition: "Last hits over the full game, scaled to one minute.",
      drill: "Check the route between two fights and look for a safe camp or wave along the way.",
      read: g => rate(g, g.lastHits, 60),
    },
    {
      key: "heroDamage", label: "Hero damage per min", precision: 0,
      definition: "Damage to enemy heroes per minute. Hero and draft affect this number.",
      drill: "Watch a team fight from your perspective and check when you first had a clear target.",
      read: g => rate(g, g.heroDamage, 60),
    },
    {
      key: "towerDamage", label: "Building damage per min", precision: 1,
      definition: "Damage dealt to buildings per minute.",
      drill: "Look at the wave nearest the last fight you won. Could your team have pushed together?",
      read: g => rate(g, g.towerDamage, 60),
    },
    {
      key: "stuns", label: "Stun seconds per 10 min", precision: 1,
      definition: "Seconds of stun applied to enemies per ten minutes. Depends on your hero.",
      drill: "Watch a fight for overlapping disables and plan the next follow-up with a teammate.",
      read: g => rate(g, g.replay?.stuns),
    },
    {
      key: "observerWards", label: "Observers per 10 min", precision: 2,
      definition: "Observer wards placed per ten minutes. Placement quality also matters.",
      drill: "Choose the next objective and plan a safe route to ward its approaches before your team arrives.",
      read: g => rate(g, g.replay?.observerWards),
      prompt: { area: "vision", gap: 0.35, role: "support" },
    },
    {
      key: "sentryWards", label: "Sentries per 10 min", precision: 2,
      definition: "Sentry wards placed per ten minutes.",
      drill: "Check a recent sentry placement against the area your team actually needed to hold.",
      read: g => rate(g, g.replay?.sentryWards),
    },
    {
      key: "dewards", label: "Observers cleared per 10 min", precision: 2,
      definition: "Enemy observer wards you destroyed per ten minutes.",
      drill: "Watch from the enemy’s perspective to find one ward that revealed a rotation. Remember its placement.",
      read: g => rate(g, g.replay?.dewards),
      prompt: { area: "vision", gap: 0.2, role: "support" },
    },
    {
      key: "stacks", label: "Stacks per 10 min", precision: 2,
      definition: "Neutral camps stacked per ten minutes.",
      drill: "Look for a camp on your usual rotation route. Try stacking it on the way to the next play.",
      read: g => rate(g, g.replay?.stacks),
      prompt: { area: "stacks", gap: 0.2, role: "support" },
    },
    {
      key: "firstWard", label: "First observer", unit: "time", lower: true, precision: 0,
      definition: "First observer placement when recorded. Negative times are before the horn.",
      drill: "Check whether your opening ward covered the rune, lane or rotation your team planned for.",
      read: g => g.replay?.firstWard,
    },
    {
      key: "firstBoots", label: "First boots", unit: "time", lower: true, precision: 0,
      definition: "First recorded purchase of basic Boots of Speed. Excludes games without that purchase.",
      drill: "Compare the first time you needed extra movement speed with the moment you bought boots.",
      read: g => g.replay?.firstBoots,
    },
    {
      key: "firstUtility", label: "First utility item", unit: "time", lower: true, precision: 0,
      definition: `First purchase of ${utilityNames}. Only games with a purchase count. Costs vary by item.`,
      drill: "Pick the fight you wanted this item for. Check which purchases or rotations affected its timing.",
      read: g => {
        const item = g.replay?.firstUtility;
        return item && UTILITY.has(item.key) ? item.seconds : null;
      },
    },
  ];
}

function reading(measure: Measure, game: CoachGame): number | null {
  const n = measure.read(game);
  if (measure.unit === "time") {
    return typeof n === "number" && Number.isFinite(n) && n <= game.durationSecs ? n : null;
  }
  return valid(n) ? n : null;
}

function mean(values: number[]) {
  return values.reduce((sum, n) => sum + n, 0) / values.length;
}

function medianRating(games: CoachGame[]) {
  const sorted = games.map(g => g.mmr).filter(valid).filter(n => n > 0).sort((a, b) => a - b);
  if (!sorted.length) return null;
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

function distinctGames(games: CoachGame[]) {
  const seen = new Set<string>();
  return games.filter(g => {
    if (!g.userId || !g.id) return false;
    const key = JSON.stringify([g.id, g.userId]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function trends(values: (number | null)[]) {
  // Split the selected schedule BEFORE dropping missing observations. A new
  // replay feed should not make recent games look like an older baseline.
  const half = Math.floor(values.length / 2);
  const recent = values.slice(0, half).filter(n => n !== null);
  const previous = values.slice(values.length - half).filter(n => n !== null);
  const enough = recent.length >= MIN_OWN && previous.length >= MIN_OWN;
  return {
    recent: enough ? mean(recent) : null, recentCount: recent.length,
    previous: enough ? mean(previous) : null, previousCount: previous.length,
  };
}

// Start with the newest valid observation. Offer one contrast with a
// visibly different reading, without judging whether higher is better.
function examples(values: (number | null)[], precision: number, games: CoachGame[], selection: CoachGame[]) {
  const readings = values.flatMap((value, i) =>
    value === null ? [] : [{ index: selection.indexOf(games[i]), value }]);
  const [latest, ...older] = readings;
  const distance = (value: number) => Math.abs(latest.value - value);
  const contrast = older
    .filter(row => row.value.toFixed(precision) !== latest.value.toFixed(precision))
    .sort((a, b) => distance(b.value) - distance(a.value))[0];
  return contrast ? [latest, contrast] : [latest];
}

type Comparison = Pick<CoachMetric, "baseline" | "sample" | "players" | "spread">;
const unavailable: Comparison = { baseline: null, sample: 0, players: 0, spread: null };

function compare(measure: Measure, peers: CoachGame[], rating: number | null): Comparison {
  if (rating === null) return unavailable;
  // A parsed match can supply lane data but lack an item log. Test each
  // measure independently before deciding whether to widen the rating band.
  let comparison = unavailable;
  for (const spread of [GRADE.MMR_SPREAD, GRADE.MMR_SPREAD_WIDE]) {
    const values: number[] = [];
    const players = new Set<string>();
    for (const peer of peers) {
      if (!valid(peer.mmr) || peer.mmr === 0 || Math.abs(peer.mmr - rating) > spread) continue;
      const value = reading(measure, peer);
      if (value === null) continue;
      values.push(value);
      players.add(peer.userId);
    }
    comparison = { ...unavailable, sample: values.length, players: players.size };
    if (values.length >= GRADE.MMR_MIN_SAMPLE && players.size >= MIN_PEERS) {
      return { ...comparison, baseline: mean(values), spread };
    }
  }
  return comparison;
}

/**
 * mine is a single player's selected appearances, newest first. Peers are
 * league appearances from the comparison period. Only peer aggregates leave this function.
 */
export function analyzeCoach(mine: CoachGame[], peers: CoachGame[]): CoachReport {
  const metrics: CoachMetric[] = [];
  const focus: CoachMetric[] = [];
  const strengths: CoachMetric[] = [];
  const games = distinctGames(mine);
  if (!games.length || games.some(g => g.userId !== games[0].userId)) return { metrics, focus, strengths };

  const first = games[0].position;
  const position = first !== null && Number.isInteger(first) && first >= 1 && first <= 5 &&
    games.every(g => g.position === first) ? first : null;
  const rating = position === null ? null : medianRating(games);
  const role = position === null ? null : position <= 3 ? "core" : "support";
  const candidates = rating === null ? [] : distinctGames(peers.filter(g =>
    g.userId !== games[0].userId && g.position === position));
  const prompts: { area: string; difference: number; metric: CoachMetric }[] = [];

  for (const measure of measures(position)) {
    const values = games.map(g => reading(measure, g));
    const observed = values.filter(n => n !== null);
    if (!observed.length) continue;
    const { key, label, definition, precision, unit = "", lower = false, drill, prompt } = measure;
    const metric: CoachMetric = {
      key, label, definition, precision, unit, lower, drill, position,
      value: mean(observed), count: observed.length, examples: examples(values, precision, games, mine),
      ...trends(values),
      ...(observed.length >= MIN_OWN ? compare(measure, candidates, rating) : unavailable),
    };
    metrics.push(metric);
    if (metric.baseline === null || !prompt || (prompt.role && prompt.role !== role)) continue;
    const difference = (metric.value - metric.baseline) * (lower ? -1 : 1) / prompt.gap;
    if (Math.abs(difference) >= 1) prompts.push({ area: prompt.area, difference, metric });
  }

  const discussed = new Set<string>();
  for (const { area, difference, metric } of prompts.sort((a, b) => Math.abs(b.difference) - Math.abs(a.difference))) {
    const list = difference > 0 ? strengths : focus;
    if (discussed.has(area) || list.length >= 3) continue;
    discussed.add(area);
    list.push(metric);
  }
  return { metrics, focus, strengths };
}
