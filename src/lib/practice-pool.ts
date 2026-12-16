import { DEFAULTS } from "./constants";
import { mmrWeightedBudgets } from "./draft";
import type { PracticePlayer, PracticeStyle, PracticeTeam } from "./practice-types";
import { parseRoles } from "./roles";

type Registration = { userId: string; mmr: number; roles: string; user: { name: string } };
type PublicTeam = { id: string; name: string; captainId: string };
type Opening = {
  rulesSnapshot: string | null;
  openingTeamsSnapshot: string | null;
  poolSnapshot: string | null;
};
type Rules = { teamSize: number; baseBudget: number; weight: number };
type PracticeInput = Rules & {
  projected: boolean;
  // Both lists are restricted to public teams and active PLAYER registrations.
  teams: PublicTeam[];
  registrations: Registration[];
  // Null means all eligible players. An empty set is a real empty line.
  draftable: ReadonlySet<string> | null;
  opening: Opening | null;
};
export type PracticePool = Rules & {
  teams: PracticeTeam[];
  pool: PracticePlayer[];
  source: "projected" | "snapshot" | "reconstructed";
  excluded: number;
};

const styles: PracticeStyle[] = ["balanced", "stars", "value", "roles"];

function obj(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

function receipt(raw: string | null) {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    return obj(value) && value.version === 1 ? value : null;
  } catch {
    return null;
  }
}

function integer(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
}

function player(id: string, name: string, mmr: number, roles: string): PracticePlayer {
  return { id, name, mmr: mmr > 0 ? mmr : null, roles: parseRoles(roles).join(",") };
}

// A receipt can narrow eligibility, never add a name. Check the original
// opening roster against today's public players and teams even for archives.
// Keep the recorded captain after a handover, but prefer current public names.
function openingPool(opening: Opening, allowed: Map<string, PracticePlayer>, publicTeams: PublicTeam[]) {
  const rules = receipt(opening.rulesSnapshot);
  const buyers = receipt(opening.openingTeamsSnapshot);
  const pool = receipt(opening.poolSnapshot);
  if (!rules || !Array.isArray(buyers?.teams) || !Array.isArray(pool?.players)) return null;
  const { teamSize, draftBudget: baseBudget, budgetMmrWeight: weight, minimumBid } = rules;
  if (!integer(teamSize, 2, 10) || !integer(baseBudget, 1, 100_000) ||
    !integer(weight, 0, 50) || minimumBid !== DEFAULTS.MIN_BID) return null;
  const players = new Map<string, PracticePlayer>();
  const seen = new Set<string>();
  for (const p of pool.players) {
    if (!obj(p) || typeof p.userId !== "string" || !p.userId || seen.has(p.userId) ||
      !integer(p.mmr, 0, 100_000) || typeof p.roles !== "string") return null;
    seen.add(p.userId);
    const signedUp = allowed.get(p.userId);
    if (signedUp) players.set(p.userId, player(p.userId, signedUp.name, p.mmr, p.roles));
  }

  const names = new Map(publicTeams.map(t => [t.id, t.name]));
  const ids = new Set<string>();
  const captains = new Set<string>();
  const order = new Set<number>();
  const teams: (PublicTeam & { budget: number; draftOrder: number })[] = [];
  for (const team of buyers.teams) {
    if (!obj(team) || typeof team.id !== "string" || ids.has(team.id) ||
      typeof team.captainId !== "string" || captains.has(team.captainId) || !seen.has(team.captainId) ||
      !integer(team.draftOrder, 0, 100_000) || order.has(team.draftOrder) ||
      !integer(team.budget, (teamSize - 1) * DEFAULTS.MIN_BID, 150_000)) return null;
    ids.add(team.id);
    captains.add(team.captainId);
    order.add(team.draftOrder);
    const name = names.get(team.id);
    if (name !== undefined && players.has(team.captainId)) {
      teams.push({ id: team.id, name, captainId: team.captainId, budget: team.budget, draftOrder: team.draftOrder });
    }
  }
  teams.sort((a, b) => a.draftOrder - b.draftOrder);
  return { teamSize, baseBudget, weight, players, teams, captains };
}

/** Seed an auction from its opening, never the current balances or bids.
 * Older runs lack a receipt. Rebuild those with the league's Start formula
 * and label them as estimates. An unreadable receipt cannot widen a pool. */
export function practicePool(input: PracticeInput): PracticePool | null {
  const allowed = new Map(input.registrations.map(r => [r.userId, player(r.userId, r.user.name, r.mmr, r.roles)]));
  const frozen = input.opening && openingPool(input.opening, allowed, input.teams);
  if (input.opening && !frozen) return null;
  const { teamSize, baseBudget, weight } = frozen ?? input;
  const players = frozen?.players ?? allowed;
  const buyers = frozen?.teams ?? input.teams.filter(t => allowed.has(t.captainId));
  const captains = frozen?.captains ?? new Set(buyers.map(t => t.captainId));
  const budgets = frozen
    ? new Map(frozen.teams.map(team => [team.id, team.budget]))
    : mmrWeightedBudgets(baseBudget, weight, buyers.map(team => ({
      teamId: team.id, mmr: players.get(team.captainId)?.mmr ?? null,
    })), (teamSize - 1) * DEFAULTS.MIN_BID);
  const teams = buyers.map((t, i) => ({
    id: t.id, name: t.name, captain: players.get(t.captainId)!,
    budget: budgets.get(t.id)!, style: styles[i % styles.length],
  }));
  const pool = Array.from(players.values())
    .filter(p => !captains.has(p.id) && (!input.draftable || input.draftable.has(p.id)))
    .sort((a, b) => (b.mmr ?? 0) - (a.mmr ?? 0) || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  return {
    teams, pool, teamSize, baseBudget, weight,
    source: frozen ? "snapshot" : input.projected ? "projected" : "reconstructed",
    excluded: allowed.size - teams.length - pool.length,
  };
}
