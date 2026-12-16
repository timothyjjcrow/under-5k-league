import type { PracticeData } from "./practice-data";
import { mmrWeightedBudgets } from "./draft";
import { DEFAULTS } from "./constants";
import { escapeDiscordText } from "./discord-escape";
import { validAuction } from "./practice-engine";
import { styles, type PracticeTeam, type PracticeConfig, type PracticeRoster, type PracticeStyle, type Auction } from "./practice-types";

export type Plan = {
  custom: boolean;
  captains: string[];
  tactics: PracticeStyle[];
  seat: number;
  seed: number;
};
export type PracticeSession = { plan: Plan; current: Auction; targets: string[] };
const choices = Object.keys(styles) as PracticeStyle[];

export function candidates(data: PracticeData) {
  return [...data.teams.map(t => t.captain), ...data.pool].sort((a, b) => (b.mmr ?? 0) - (a.mmr ?? 0) || a.name.localeCompare(b.name));
}
export function defaultPlan(data: PracticeData): Plan {
  const custom = data.teams.length < 2 || !data.pool.length;
  const sorted = candidates(data);
  const count = custom ? Math.max(2, Math.min(16, Math.floor(sorted.length / data.teamSize))) : data.teams.length;
  const captains = custom ? sorted.slice(0, count).map(p => p.id) : data.teams.map(t => t.captain.id);
  return { custom, captains, seat: 0, seed: 1, tactics: captains.map((_, i) => choices[i % choices.length]) };
}

/** Reconstruct the setup from this season's pool. A saved tab can contain
 * references and bids, never trusted player names or opening balances. */
export function configure(data: PracticeData, plan: Plan): PracticeConfig | null {
  if (!plan || !Number.isSafeInteger(plan.seed) || plan.seed < 1 || plan.seed > 999999 ||
      typeof plan.custom !== "boolean" || !Array.isArray(plan.captains) || !Array.isArray(plan.tactics) ||
      !Number.isInteger(plan.seat) || plan.seat < 0 || plan.seat >= plan.captains.length ||
      plan.tactics.length !== plan.captains.length || plan.captains.length < 2 ||
      plan.tactics.some(s => typeof s !== "string" || !Object.hasOwn(styles, s))) return null;
  const all = candidates(data);
  const byId = new Map(all.map(p => [p.id, p]));
  const ids = new Set(plan.captains);
  if (ids.size > Math.max(32, data.teams.length) || ids.size !== plan.captains.length || ids.size >= all.length || plan.captains.some(id => !byId.has(id))) return null;
  const pool = plan.custom ? all.filter(p => !ids.has(p.id)) : data.pool;
  let teams: PracticeTeam[];
  if (plan.custom) {
    const starting = mmrWeightedBudgets(data.baseBudget, data.weight,
      plan.captains.map(teamId => ({ teamId, mmr: byId.get(teamId)!.mmr })), (data.teamSize - 1) * DEFAULTS.MIN_BID);
    teams = plan.captains.map((id, i) => {
      const captain = byId.get(id)!;
      return { id, name: captain.name + "’s team", captain, budget: starting.get(id)!, style: plan.tactics[i] };
    });
  } else {
    if (data.teams.length !== ids.size || data.teams.some((t, i) => t.captain.id !== plan.captains[i])) return null;
    teams = data.teams.map((team, i) => ({ ...team, style: plan.tactics[i] }));
  }
  return { teams, pool, teamSize: data.teamSize, seed: plan.seed, humanId: teams[plan.seat].id };
}

const maxSessionSize = 500_000;
export type PracticeHistory = PracticeSession & { past: Auction[]; future: Auction[] };

// Save just the adjacent actions. Serializing the full history on every
// keystroke or bid would duplicate most of a large draft up to 80 times.
export function saveSession({ plan, current, targets, past, future }: PracticeHistory): string | null {
  const snapshot = { plan, current, targets };
  const encoded = JSON.stringify({ ...snapshot, undo: past.at(-1), redo: future[0] });
  if (encoded.length <= maxSessionSize) return encoded;
  const compact = JSON.stringify(snapshot);
  return compact.length <= maxSessionSize ? compact : null;
}

export function readSession(data: PracticeData, raw: string | null):
  (PracticeSession & { undo?: Auction; redo?: Auction }) | null {
  if (!raw || raw.length > maxSessionSize) return null;
  try {
    const session = JSON.parse(raw);
    const config = configure(data, session.plan);
    if (!config || !validAuction(config, session.current) || !Array.isArray(session.targets) ||
      session.targets.length > config.pool.length || new Set(session.targets).size !== session.targets.length ||
      !session.targets.every((id: string) => config.pool.some(p => p.id === id))) return null;
    return {
      plan: session.plan, current: session.current, targets: session.targets,
      ...(validAuction(config, session.undo) ? { undo: session.undo } : {}),
      ...(validAuction(config, session.redo) ? { redo: session.redo } : {}),
    };
  } catch { return null; }
}

export function beforeSale(current: Auction, index: number): Auction {
  if (!Number.isInteger(index) || !current.sales[index]) return current;
  return { sales: current.sales.slice(0, index), done: false, lot: null, nominatorId: current.sales[index].nominatorId };
}

export function practicePost(team: PracticeRoster, seasonName: string, url: string) {
  const rows = team.members.slice(0, 10).map(({ player, price }) =>
    "• " + escapeDiscordText(player.name, 54) + " · " + (price ? price + " gold" : "Captain"));
  return [
    "**Practice draft** · " + escapeDiscordText(seasonName, 48),
    escapeDiscordText(team.name, 60) + " · " + team.remaining + " gold left", ...rows,
    "Try your own mock draft → " + url,
  ].join("\n");
}
