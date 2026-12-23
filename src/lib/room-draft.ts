import { roomId } from "./team-room";
import { heroById } from "./heroes";
import { DOTA_ROLES, parseRoleKeys } from "./roles";

// Fixed slots make it possible to discuss e.g. the fourth pick without filling
// the whole draft first. Positions are always ordered by farm priority.
export const LANES = [
  { key: "safe", label: "Safe lane" },
  { key: "mid", label: "Mid lane" },
  { key: "off", label: "Offlane" },
  { key: "roam", label: "Roam" },
] as const;
export type Lane = typeof LANES[number]["key"];
export const POOL_LIMIT = 24;
export const MEMBER_LIMIT = 32;
export const BAN_SLOTS = 7;
export type PoolMember = { userId: string; positions: string[]; lanes: Lane[]; heroes: number[] };
export type RoomPool = { members: PoolMember[] };
export type DraftTeam = "us" | "them";
export type HeroSlot = { side: DraftTeam; kind: "picks" | "bans"; index: number };
type Board = Record<HeroSlot["kind"], (number | null)[]>;
export type RoomDraft = {
  side: "radiant" | "dire";
  first: DraftTeam;
  us: Board;
  them: Board;
  players: (string | null)[];
  lanes: Lane[];
};
export function emptyPool(): RoomPool {
  return { members: [] };
}
export function emptyDraft(): RoomDraft {
  const board = () => ({ picks: DOTA_ROLES.map(() => null), bans: Array<null>(BAN_SLOTS).fill(null) });
  return {
    side: "radiant", first: "us", us: board(), them: board(),
    players: DOTA_ROLES.map(() => null), lanes: ["safe", "mid", "off", "off", "safe"],
  };
}

function shape(value: unknown, fields: string[]): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value) &&
    Object.keys(value).length === fields.length && fields.every(k => Object.hasOwn(value, k));
}
function distinct<T>(items: T[]) {
  return new Set(items).size === items.length;
}
// Roster IDs can be historical. Only the current room roster may supply a
// display name, imported pool or assignment suggestion for an ID.
function isUser(id: unknown): id is string {
  return typeof id === "string" && roomId.test(id);
}
function isHero(id: unknown): id is number {
  return typeof id === "number" && heroById(id) !== null;
}
function isLane(key: unknown): key is Lane {
  return LANES.some(lane => lane.key === key);
}

export function parseRoomPool(raw: unknown): RoomPool | null {
  if (!shape(raw, ["members"]) || !Array.isArray(raw.members) || raw.members.length > MEMBER_LIMIT) return null;
  const members: PoolMember[] = [];
  for (const member of raw.members) {
    if (!shape(member, ["userId", "positions", "lanes", "heroes"])) return null;
    const { userId, positions, lanes, heroes } = member;
    if (!isUser(userId) || members.some(m => m.userId === userId) ||
        !Array.isArray(positions) || positions.length > DOTA_ROLES.length ||
        parseRoleKeys([...positions]) === null ||
        !Array.isArray(lanes) || lanes.length > LANES.length ||
        !Array.isArray(heroes) || heroes.length > POOL_LIMIT) return null;
    const routes = [...lanes];
    const picks = [...heroes];
    if (!routes.every(isLane) || !distinct(routes) || !picks.every(isHero) || !distinct(picks)) return null;
    members.push({ userId, positions: [...positions], lanes: routes, heroes: picks });
  }
  return { members };
}

function parseBoard(raw: unknown): Board | null {
  if (!shape(raw, ["picks", "bans"]) ||
      !Array.isArray(raw.picks) || raw.picks.length !== DOTA_ROLES.length ||
      !Array.isArray(raw.bans) || raw.bans.length !== BAN_SLOTS) return null;
  const board = { picks: [...raw.picks], bans: [...raw.bans] };
  return [...board.picks, ...board.bans].every(id => id === null || isHero(id)) ? board : null;
}

export function parseRoomDraft(raw: unknown): RoomDraft | null {
  if (!shape(raw, ["side", "first", "us", "them", "players", "lanes"])) return null;
  const { side, first } = raw;
  if ((side !== "radiant" && side !== "dire") || (first !== "us" && first !== "them") ||
      !Array.isArray(raw.players) || raw.players.length !== DOTA_ROLES.length ||
      !Array.isArray(raw.lanes) || raw.lanes.length !== DOTA_ROLES.length) return null;
  const us = parseBoard(raw.us);
  const them = parseBoard(raw.them);
  const players = [...raw.players];
  const lanes = [...raw.lanes];
  if (!us || !them || !lanes.every(isLane) || !players.every(id => id === null || isUser(id)) ||
      !distinct(players.filter(id => id !== null)) ||
      !distinct([...us.picks, ...them.picks, ...us.bans, ...them.bans].filter(id => id !== null))) return null;
  return { side, first, us, them, players, lanes };
}

export function occupiedSlots(draft: RoomDraft): Map<number, HeroSlot> {
  const used = new Map<number, HeroSlot>();
  for (const side of ["us", "them"] as const) {
    for (const kind of ["picks", "bans"] as const) {
      draft[side][kind].forEach((heroId, index) => {
        if (heroId != null) used.set(heroId, { side, kind, index });
      });
    }
  }
  return used;
}

export function setDraftHero(draft: RoomDraft, slot: HeroSlot, id: number | null): RoomDraft {
  const { side, kind, index } = slot;
  const slots = [...draft[side][kind]];
  if (!Number.isInteger(index) || index < 0 || index >= slots.length || id === slots[index]) return draft;
  if (id !== null) {
    if (!isHero(id)) return draft;
    const occupied = occupiedSlots(draft).get(id);
    // Allow a deliberate role swap without silently undoing picks or bans.
    if (occupied) {
      if (kind !== "picks" || occupied.side !== side || occupied.kind !== kind) return draft;
      slots[occupied.index] = slots[index];
    }
  }
  slots[index] = id;
  return { ...draft, [side]: { ...draft[side], [kind]: slots } };
}

export function assignPlayer(draft: RoomDraft, index: number, id: string | null): RoomDraft {
  if (!Number.isInteger(index) || index < 0 || index >= draft.players.length ||
    draft.players[index] === id || (id !== null && !isUser(id))) return draft;
  const players = [...draft.players];
  const previous = id ? players.indexOf(id) : -1;
  if (previous !== -1) players[previous] = players[index];
  players[index] = id;
  return { ...draft, players };
}

// A five-bit role mask makes this exact even with a dozen candidates. Keep
// manual assignments. Maximize coverage first, then favor known picks, ranked
// roles and lanes. No player is suggested without a matching role or hero.
export function fillOpenRoles(draft: RoomDraft, pool: RoomPool, rosterIds: string[]): RoomDraft {
  const roster = new Set(rosterIds);
  const options = new Map([[0, { score: 0, players: draft.players }]]);
  for (const member of pool.members) {
    if (!roster.has(member.userId) || draft.players.includes(member.userId)) continue;
    for (const [mask, plan] of [...options]) {
      DOTA_ROLES.forEach((role, i) => {
        if (plan.players[i]) return;
        const next = mask | (1 << i);
        const position = member.positions.indexOf(role.key);
        const lane = member.lanes.indexOf(draft.lanes[i]);
        const hero = draft.us.picks[i];
        const fits = hero !== null && member.heroes.includes(hero);
        if (!fits && position < 0) return;
        const score = plan.score + 1000 + (fits ? 60 : 0) +
          (position < 0 ? 0 : 25 - position * 5) + (lane < 0 ? 0 : 4 - lane);
        if ((options.get(next)?.score ?? -1) >= score) return;
        const players = [...plan.players];
        players[i] = member.userId;
        options.set(next, { score, players });
      });
    }
  }
  const best = [...options.values()].reduce((a, b) => a.score >= b.score ? a : b);
  return best.score > 0 ? { ...draft, players: best.players } : draft;
}
