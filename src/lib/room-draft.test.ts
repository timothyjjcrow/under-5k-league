import { describe, expect, it } from "vitest";
import { HEROES } from "./heroes";
import {
  MEMBER_LIMIT, POOL_LIMIT, assignPlayer, emptyDraft, emptyPool, fillOpenRoles, occupiedSlots,
  parseRoomDraft, parseRoomPool, setDraftHero, type HeroSlot, type PoolMember,
} from "./room-draft";

function player(userId: string, extra: Partial<PoolMember> = {}): PoolMember {
  return { userId, positions: [], lanes: [], heroes: [], ...extra };
}
const carry: HeroSlot = { side: "us", kind: "picks", index: 0 };
const mid: HeroSlot = { ...carry, index: 1 };
const theirBan: HeroSlot = { side: "them", kind: "bans", index: 0 };

describe("Private team room saves", () => {
  it("starts with fresh independent boards, ban slots, preferences and seats", () => {
    const draft = emptyDraft();
    draft.us.picks[0] = 1;
    draft.us.bans[0] = 2;
    draft.players[0] = "id";
    expect(draft.them).toEqual(emptyDraft().us);
    expect(emptyDraft().players[0]).toBeNull();
    expect(parseRoomDraft(emptyDraft())).toEqual(emptyDraft());
    const pool = emptyPool();
    pool.members.push(player("id"));
    expect(parseRoomPool(emptyPool())).toEqual({ members: [] });
  });
  it("round trips full ordered pools including shared heroes within the save budget", () => {
    const members = Array.from({ length: MEMBER_LIMIT }, (_, i) => player(String(i).padStart(128, "x"), {
      positions: ["3", "5", "1", "4", "2"], lanes: ["mid", "safe", "roam", "off"],
      heroes: HEROES.slice(0, POOL_LIMIT).map(h => h.id),
    }));
    const pool = { members };
    expect(parseRoomPool(pool)).toEqual(pool);
    expect(JSON.stringify(pool).length).toBeLessThan(48 * 1024);
    expect(parseRoomPool({ members: [...members, player("extra")] })).toBeNull();
  });
  it("rejects unexpected fields, bad identifiers, invalid ranks and invalid or repeated heroes", () => {
    const p = player("id");
    for (const malformed of [null, [], {}, { members: null }, { members: [p, p] }, { members: [], private: true },
      JSON.parse('{"members":[],"__proto__":true}')]) {
      expect(parseRoomPool(malformed)).toBeNull();
    }
    for (const invalid of [
      {}, null, { ...p, name: "x" }, { ...p, userId: "../bad" }, { ...p, userId: "x".repeat(129) },
      { ...p, positions: [1] }, { ...p, positions: ["6"] }, { ...p, positions: ["2", "2"] },
      { ...p, positions: Array(1) }, { ...p, lanes: ["safe", "safe"] }, { ...p, lanes: ["middle"] },
      { ...p, heroes: [0] }, { ...p, heroes: [2, 2] }, { ...p, heroes: ["1"] },
      { ...p, heroes: HEROES.slice(0, POOL_LIMIT + 1).map(h => h.id) },
    ]) expect(parseRoomPool({ members: [invalid] })).toBeNull();
  });
  it("keeps historic IDs but rejects duplicate seats, invalid slots and cross-board hero conflicts", () => {
    const draft = emptyDraft();
    draft.players[2] = "former-player";
    draft.us.picks[0] = 1;
    draft.them.bans[0] = 2;
    expect(parseRoomDraft(draft)).toEqual(draft);
    for (const invalid of [
      null, [], {}, { ...draft, extra: true }, { ...draft, first: "radiant" }, { ...draft, side: "us" },
      { ...draft, players: ["a", null, "a", null, null] }, { ...draft, players: Array(5) },
      { ...draft, players: [null, null, null, null, "<x>"] }, { ...draft, lanes: Array(5).fill("jungle") },
      { ...draft, lanes: [] }, { ...draft, them: { ...draft.them, bans: [null] } },
      { ...draft, us: { ...draft.us, unexpected: null } }, { ...draft, us: { ...draft.us, picks: Array(5) } },
      ...[1, 2, 99999, "2"].map(id => ({ ...draft, them: { ...draft.them, picks: [id, null, null, null, null] } })),
    ]) expect(parseRoomDraft(invalid)).toBeNull();
  });
});

describe("Draft changes", () => {
  it("swaps or moves our heroes without taking opposing picks or changing bans", () => {
    const initial = emptyDraft();
    const draft = setDraftHero(setDraftHero(setDraftHero(initial, carry, 1), mid, 2), theirBan, 3);
    const swapped = setDraftHero(draft, carry, 2);
    expect(swapped.us.picks).toEqual([2, 1, null, null, null]);
    expect(draft.us.picks).toEqual([1, 2, null, null, null]);
    expect(initial).toEqual(emptyDraft());
    expect(occupiedSlots(swapped).get(3)).toEqual(theirBan);
    expect(setDraftHero(draft, carry, 3)).toBe(draft);
    expect(setDraftHero(draft, { ...carry, side: "them" }, 2)).toBe(draft);
    expect(setDraftHero(draft, theirBan, 1)).toBe(draft);
    expect(setDraftHero(draft, mid, 9999)).toBe(draft);
    expect(setDraftHero(draft, { ...mid, index: -1 }, 4)).toBe(draft);
    const free = setDraftHero(swapped, mid, null);
    expect(setDraftHero(free, mid, 2).us.picks).toEqual([null, 2, null, null, null]);
  });
  it("swaps seats without duplicating players and allows clearing a seat", () => {
    const draft = assignPlayer(assignPlayer(emptyDraft(), 0, "a"), 1, "b");
    const swapped = assignPlayer(draft, 0, "b");
    expect(draft.players).toEqual(["a", "b", null, null, null]);
    expect(swapped.players).toEqual(["b", "a", null, null, null]);
    expect(assignPlayer(swapped, 1, null).players[1]).toBeNull();
    expect(assignPlayer(swapped, 0, "bad id")).toBe(swapped);
  });
  it("maximizes coverage even when a flexible player wants a specialist's position first", () => {
    const pool = { members: [
      player("flex", { positions: ["1", "2"] }), player("carry", { positions: ["1"] }),
      player("gone", { positions: ["3"] }), player("manual", { positions: ["3"] }),
      player("noMatch", { lanes: ["off"] }),
    ] };
    const draft = assignPlayer(emptyDraft(), 4, "manual");
    const ids = ["manual", "flex", "carry", "noMatch"];
    const filled = fillOpenRoles(draft, pool, ids);
    expect(filled.players).toEqual(["carry", "flex", null, null, "manual"]);
    expect(draft.players[0]).toBeNull();
    expect(fillOpenRoles(filled, pool, ids)).toBe(filled);
  });
  it("uses ranked preferences and breaks ties by lane, favoring a comfort pick", () => {
    const members = [
      player("flex", { positions: ["2", "1"] }), player("off", { positions: ["1"], lanes: ["off", "safe"] }),
      player("safe", { positions: ["1"], lanes: ["safe", "off"] }), player("hero", { heroes: [1] }),
    ];
    const ids = members.map(m => m.userId);
    expect(fillOpenRoles(emptyDraft(), { members: [members[0]] }, ids).players[1]).toBe("flex");
    expect(fillOpenRoles(emptyDraft(), { members }, ids).players[0]).toBe("safe");
    expect(fillOpenRoles(setDraftHero(emptyDraft(), carry, 1), { members }, ids).players[0]).toBe("hero");
  });
});
