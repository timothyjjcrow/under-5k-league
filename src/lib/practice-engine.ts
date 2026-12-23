// No draft-room actions, mutable clock or global RNG. Each command builds a
// scratch board from the sale receipts, so undo also restores the exact bids
// the other captains would make from there.
import { DEFAULTS } from "./constants";
import { canBid, maxBid, nextNominatorIndex, type DraftTeam } from "./draft";
import { parseRoles } from "./roles";
import type {
  Auction, PracticeAction, PracticeBid, PracticeConfig, PracticeLot,
  PracticePlayer, PracticeRoster, PracticeStyle,
} from "./practice-types";

type Board = {
  config: PracticeConfig;
  rosters: PracticeRoster[];
  teams: DraftTeam[];
  byId: Map<string, DraftTeam>;
  pool: Map<string, PracticePlayer>;
  turn: number;
};

function setup(config: PracticeConfig): Board {
  const rosters = config.teams.map(team => ({
    ...team, remaining: team.budget, members: [{ player: team.captain, price: 0 }],
  }));
  const teams = rosters.map(({ id, budget }) => ({ id, budget, rosterCount: 1 }));
  const captains = new Set(rosters.map(t => t.captain.id));
  const pool = new Map<string, PracticePlayer>();
  for (const p of config.pool) {
    if (!captains.has(p.id) && !pool.has(p.id)) pool.set(p.id, p);
  }
  const byId = new Map(teams.map(t => [t.id, t]));
  const usable = byId.size === teams.length && captains.size === teams.length &&
    Number.isSafeInteger(config.teamSize) && config.teamSize > 0 &&
    teams.every(t => Number.isSafeInteger(t.budget) && t.budget >= 0);
  const turn = usable && pool.size ? nextNominatorIndex(teams, config.teamSize, -1) : -1;
  return { config, rosters, teams, byId, pool, turn };
}

function betweenLots(board: Board, sales: PracticeLot[]): Auction {
  const nominatorId = board.teams[board.turn]?.id ?? null;
  return { nominatorId, sales, lot: null, done: nominatorId === null };
}

export function newAuction(config: PracticeConfig): Auction {
  return betweenLots(setup(config), []);
}

// Only the scratch data is changed here. Never mutate a historical bid, sale,
// opening team or player shared with a previous version of the auction.
function award(board: Board, lot: PracticeLot) {
  const won = lot.bids[lot.bids.length - 1];
  const team = board.byId.get(won.teamId)!;
  const roster = board.rosters.find(r => r.id === won.teamId)!;
  const player = board.pool.get(lot.playerId)!;
  board.pool.delete(player.id);
  team.budget -= won.amount;
  team.rosterCount++;
  roster.remaining = team.budget;
  roster.members.push({ player, price: won.amount });
  board.turn = board.pool.size ? nextNominatorIndex(board.teams, board.config.teamSize, board.turn) : -1;
}

function legalBid(board: Board, high: PracticeBid | undefined, bid: PracticeBid) {
  if (!bid || high?.teamId === bid.teamId || !Number.isSafeInteger(bid.amount)) return false;
  const team = board.byId.get(bid.teamId);
  return !!team && canBid(team, board.config.teamSize, bid.amount, high?.amount ?? 0);
}

function legalLot(board: Board, lot: PracticeLot) {
  if (!lot || board.turn < 0 || lot.nominatorId !== board.teams[board.turn].id ||
    !board.pool.has(lot.playerId) || !Array.isArray(lot.bids) ||
    lot.bids[0]?.teamId !== lot.nominatorId) return false;
  for (let i = 0; i < lot.bids.length; i++) {
    if (!legalBid(board, lot.bids[i - 1], lot.bids[i])) return false;
  }
  return true;
}

/** Restored browser snapshots must agree with this opening pool and order.
 * Recheck legal prices and rotation without simulating any bot decisions. */
function restore(config: PracticeConfig, value: unknown): Board | null {
  if (!value || typeof value !== "object") return null;
  const state = value as Auction;
  if (!Array.isArray(state.sales) || state.sales.length > config.pool.length) return null;
  const board = setup(config);
  for (const sale of state.sales) {
    if (!legalLot(board, sale)) return null;
    award(board, sale);
  }
  const next = betweenLots(board, state.sales);
  if (state.nominatorId !== next.nominatorId || state.done !== next.done) return null;
  if (state.lot !== null && !legalLot(board, state.lot)) return null;
  return board;
}

export function validAuction(config: PracticeConfig, value: unknown): value is Auction {
  return restore(config, value) !== null;
}

export function practiceTeams(config: PracticeConfig, state: Auction): PracticeRoster[] {
  return (restore(config, state) ?? setup(config)).rosters;
}

// Hash each matchup independently so rendering a preview never consumes a roll.
function roll(seed: number, teamId: string, playerId: string) {
  let h = seed | 0;
  const key = teamId + "\0" + playerId;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d);
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function roleMask(player: PracticePlayer) {
  return parseRoles(player.roles).reduce((mask, key) => mask | (1 << (Number(key) - 1)), 0);
}

const positions = 31;
const counts = Array.from({ length: positions + 1 }, (_, i) => i.toString(2).replaceAll("0", "").length);

/** Enumerate at most 32 position sets. A flex player can cover either of
 * their roles, never both. Keep every tied assignment so a new specialist
 * can move that flex player without looking like a duplicate. */
function openRoles(roster: PracticeRoster) {
  const possible = new Set([0]);
  for (const { player } of roster.members) {
    const mask = roleMask(player);
    if (!mask) continue;
    for (const used of [...possible]) {
      for (let free = mask & ~used; free; free &= free - 1) possible.add(used | (free & -free));
    }
  }
  const best = Math.max(...[...possible].map(mask => counts[mask]));
  let open = 0;
  for (const mask of possible) if (counts[mask] === best) open |= positions ^ mask;
  return open;
}

type Candidate = { player: PracticePlayer; rating: number; roles: number };
function market(board: Board) {
  // Use the original pool, not just the unsold names. A mid-ranked player
  // keeps the same value when the stars have already been sold. Ties are
  // equal and small differences in a tight pool have a smaller effect.
  const known = board.config.pool.map(p => p.mmr).filter((n): n is number =>
    n !== null && Number.isFinite(n) && n > 0).sort((a, b) => a - b);
  const ratings = new Map<number, number>();
  if (known.length > 1) {
    const spread = Math.min(1, (known[known.length - 1] - known[0]) / 1000);
    for (let i = 0; i < known.length;) {
      let end = i + 1;
      while (known[end] === known[i]) end++;
      ratings.set(known[i], spread * ((i + end - 1) / (known.length - 1) - 1));
      i = end;
    }
  }
  return (player: PracticePlayer): Candidate => ({
    player, rating: ratings.get(player.mmr ?? 0) ?? 0, roles: roleMask(player),
  });
}

// Approximate willingness to pay as a multiple of the money left per seat.
// Stars concentrate the budget at the top. Bargain hunters avoid a premium.
// Position-first captains can bid hard on the last missing role.
function appetite(style: PracticeStyle, candidate: Candidate, open: number, seats: number) {
  const r = candidate.rating;
  const fits = !candidate.roles || !open ? 0 : open & candidate.roles ? 1 : -1;
  const urgency = seats === 1 ? 1 : 0.65;
  switch (style) {
    case "stars": return (0.84 + 0.62 * r + 1.12 * Math.max(0, r) ** 2) * (1 + 0.13 * fits);
    case "value": return (0.74 + 0.29 * r) * (1 + 0.25 * urgency * fits);
    case "roles": return (0.92 + 0.32 * r) * (1 + 0.7 * urgency * fits);
    case "balanced": return (1 + 0.62 * r + 0.16 * Math.max(0, r) ** 2) * (1 + 0.35 * urgency * fits);
  }
}

function nominate(board: Board, quote: ReturnType<typeof market>): PracticeLot {
  const { config, turn, rosters } = board;
  const team = rosters[turn];
  const open = openRoles(team);
  const seats = config.teamSize - team.members.length;
  let playerId = "";
  let best = -Infinity;
  for (const player of board.pool.values()) {
    const candidate = quote(player);
    const interest = appetite(team.style, candidate, open, seats);
    // A value captain targets a less contested player before the top tier.
    const premium = team.style === "value" ? 0.5 * Math.max(0, candidate.rating) : 0;
    const score = interest * (0.83 + 0.34 * roll(config.seed, team.id, player.id)) - premium;
    if (score > best) { best = score; playerId = player.id; }
  }
  return {
    nominatorId: team.id, playerId,
    bids: [{ teamId: team.id, amount: DEFAULTS.MIN_BID }],
  };
}

type Bidder = { teamId: string; limit: number; stride: number };
function bidders(board: Board, lot: PracticeLot, quote: ReturnType<typeof market>, withHuman: boolean) {
  const { config } = board;
  const candidate = quote(board.pool.get(lot.playerId)!);
  const offers: Bidder[] = [];
  for (const [i, roster] of board.rosters.entries()) {
    if (!withHuman && roster.id === config.humanId) continue;
    const cap = maxBid(board.teams[i], config.teamSize);
    if (cap <= DEFAULTS.MIN_BID) continue;
    const seats = config.teamSize - roster.members.length;
    const interest = appetite(roster.style, candidate, openRoles(roster), seats);
    const luck = roll(config.seed, roster.id, candidate.player.id);
    const target = roster.remaining / seats * interest * (0.83 + 0.34 * luck);
    const limit = board.pool.size === 1 ? cap : Math.min(cap, Math.round(target));
    offers.push({ teamId: roster.id, limit, stride: 0.18 + 0.17 * luck });
  }
  return offers;
}

function challenge(offers: Bidder[], high: PracticeBid): PracticeBid | null {
  let best: PracticeBid | null = null;
  let bestLimit = 0;
  for (const { teamId, limit, stride } of offers) {
    if (teamId === high.teamId || limit <= high.amount) continue;
    // Advance a fraction of the remaining gap. Even very large budgets
    // converge quickly, with smaller steps near the captain's ceiling.
    const amount = high.amount + Math.ceil((limit - high.amount) * stride);
    if (!best || amount > best.amount || (amount === best.amount && limit > bestLimit)) {
      best = { teamId, amount };
      bestLimit = limit;
    }
  }
  return best;
}

export function practiceOffer(config: PracticeConfig, state: Auction): PracticeBid | null {
  const lot = state.lot;
  if (!lot || state.done) return null;
  const board = restore(config, state);
  return board ? challenge(bidders(board, lot, market(board), false), lot.bids[lot.bids.length - 1]) : null;
}

function closeLot(lot: PracticeLot, offers: Bidder[]): PracticeLot {
  const bids = lot.bids.slice();
  for (let next = challenge(offers, bids[bids.length - 1]); next; next = challenge(offers, next)) {
    bids.push(next);
  }
  return { ...lot, bids };
}

export function practiceStep(config: PracticeConfig, state: Auction, action: PracticeAction): Auction {
  if (state.done) return state;
  const board = restore(config, state);
  if (!board) return state;
  const { lot } = state;
  const high = lot?.bids[lot.bids.length - 1];
  if (action.type === "nominate") {
    const bid = { teamId: config.humanId, amount: action.amount };
    if (lot || board.turn < 0 || state.nominatorId !== config.humanId ||
      !board.pool.has(action.playerId) || !legalBid(board, undefined, bid)) return state;
    return { ...state, lot: { playerId: action.playerId, nominatorId: config.humanId, bids: [bid] } };
  }
  if (action.type === "bid") {
    const bid = { teamId: config.humanId, amount: action.amount };
    if (!lot || !legalBid(board, high, bid)) return state;
    return { ...state, lot: { ...lot, bids: [...lot.bids, bid] } };
  }

  const quote = market(board);
  if (action.type === "skip") {
    // Equivalent to revealing and passing rival nominations one by one.
    // Do not settle an open lot or let a bot bid on the captain's behalf.
    if (lot || state.nominatorId === config.humanId) return state;
    const targets = new Set(action.targets);
    const sales = state.sales.slice();
    while (board.turn >= 0 && board.teams[board.turn].id !== config.humanId) {
      const current = nominate(board, quote);
      if (targets.has(current.playerId)) return { ...betweenLots(board, sales), lot: current };
      const sold = closeLot(current, bidders(board, current, quote, false));
      sales.push(sold);
      award(board, sold);
    }
    return betweenLots(board, sales);
  }
  if (action.type === "finish") {
    const sales = state.sales.slice();
    let pending = lot;
    while (board.turn >= 0) {
      const current = pending ?? nominate(board, quote);
      const sold = closeLot(current, bidders(board, current, quote, true));
      sales.push(sold);
      award(board, sold);
      pending = null;
    }
    return betweenLots(board, sales);
  }
  if (!lot || !high) {
    return action.type === "auto" ? { ...state, lot: nominate(board, quote) } : state;
  }
  const offers = bidders(board, lot, quote, action.type === "auto" && !!action.withHuman);
  if (action.type === "pass") {
    const sold = closeLot(lot, offers);
    award(board, sold);
    return betweenLots(board, [...state.sales, sold]);
  }
  const next = challenge(offers, high);
  if (next) {
    return action.type === "auto" ? { ...state, lot: { ...lot, bids: [...lot.bids, next] } } : state;
  }
  if (action.type !== "settle" && action.type !== "auto") return state;
  award(board, lot);
  return betweenLots(board, [...state.sales, lot]);
}
