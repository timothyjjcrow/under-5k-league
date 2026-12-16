import { describe, expect, it } from "vitest";
import { newAuction, practiceOffer, practiceStep, practiceTeams, validAuction } from "./practice-engine";
import type { Auction, PracticeConfig, PracticePlayer, PracticeStyle } from "./practice-types";

function player(id: string, mmr: number | null, roles: string): PracticePlayer {
  return { id, name: "Player " + id, mmr, roles };
}
function config(count = 2, teamSize = 3, poolSize = count * (teamSize - 1)): PracticeConfig {
  const styles: PracticeStyle[] = ["balanced", "roles", "value", "stars"];
  return {
    humanId: "t0", seed: 47, teamSize,
    teams: Array.from({ length: count }, (_, i) => ({
      id: "t" + i, name: "Team " + i, captain: player("c" + i, 3010 + i * 50, String(i % 5 + 1)),
      budget: 100, style: styles[i % styles.length],
    })),
    pool: Array.from({ length: poolSize }, (_, i) =>
      player("p" + i, i % 7 === 6 ? null : 4100 - i * 35, String((i + 1) % 5 + 1))),
  };
}

function open(c: PracticeConfig, amount = 1, playerId = "p0") {
  return practiceStep(c, newAuction(c), { type: "nominate", playerId, amount });
}

describe("practice auction rules", () => {
  it("skips only rival nominations, stopping at an unsold target or our seat without buying for us", () => {
    const c = { ...config(5), humanId: "t4" };
    const start = newAuction(c);
    const pass = (auction: Auction) => practiceStep(c, auction, { type: "pass" });
    const reveal = (auction: Auction) => practiceStep(c, auction, { type: "auto" });
    const third = reveal(pass(reveal(pass(reveal(start)))));
    const skip = { type: "skip" as const, targets: [third.lot!.playerId] };
    const paused = practiceStep(c, start, skip);
    expect(paused).toEqual(third);
    expect(validAuction(c, paused)).toBe(true);
    expect(practiceStep(c, paused, skip)).toBe(paused);
    const ours = practiceStep(c, pass(paused), skip);
    expect(ours).toEqual(pass(reveal(pass(third))));
    expect(ours.nominatorId).toBe(c.humanId);
    expect(practiceStep(c, ours, skip)).toBe(ours);
    expect(ours.sales.flatMap(s => s.bids).some(b => b.teamId === c.humanId)).toBe(false);
    expect(start.sales).toEqual([]);
  });

  it("ends a short practice pool cleanly when there is no next turn", () => {
    const c = { ...config(3, 3, 1), humanId: "t2" };
    const end = practiceStep(c, newAuction(c), { type: "skip", targets: [] });
    expect(end.done).toBe(true);
    expect(end.sales).toHaveLength(1);
    expect(validAuction(c, end)).toBe(true);
  });

  it("requires the correct turn, an available name and a whole bid leaving a reserve", () => {
    const c = config();
    const start = newAuction(c);
    expect(start).toEqual({ lot: null, sales: [], done: false, nominatorId: "t0" });
    for (const amount of [0, -1, 0.5, NaN, Infinity, 100]) {
      expect(practiceStep(c, start, { type: "nominate", playerId: "p0", amount })).toBe(start);
    }
    for (const playerId of ["c0", "p99", "__proto__"]) {
      expect(practiceStep(c, start, { type: "nominate", playerId, amount: 1 })).toBe(start);
    }
    expect(practiceStep(c, start, { type: "bid", amount: 1 })).toBe(start);
    expect(practiceStep(c, start, { type: "pass" })).toBe(start);
    expect(practiceStep(c, start, { type: "settle" })).toBe(start);
    const other = { ...c, humanId: "t1" };
    expect(practiceStep(other, start, { type: "nominate", playerId: "p0", amount: 1 })).toBe(start);
    const lot = open(c, 99);
    expect(lot.lot?.bids).toEqual([{ teamId: "t0", amount: 99 }]);
    expect(practiceOffer(c, lot)).toBeNull();
    expect(practiceStep(c, lot, { type: "nominate", playerId: "p1", amount: 1 })).toBe(lot);
    expect(practiceTeams(c, lot)[0].remaining).toBe(100);
    const sold = practiceStep(c, lot, { type: "settle" });
    expect(practiceTeams(c, sold)[0]).toMatchObject({ remaining: 1, budget: 100,
      members: [{ player: c.teams[0].captain, price: 0 }, { player: c.pool[0], price: 99 }] });
    expect(sold.nominatorId).toBe("t1");
  });

  it("does not skip a challenge, rebid on the leader or let a captain outbid themself", () => {
    const c = config();
    const initial = open(c);
    const before = structuredClone([initial, c]);
    const next = practiceOffer(c, initial);
    expect(next?.teamId).toBe("t1");
    expect(practiceStep(c, initial, { type: "settle" })).toBe(initial);
    expect(practiceStep(c, initial, { type: "bid", amount: 2 })).toBe(initial);
    const raised = practiceStep(c, initial, { type: "auto" });
    expect(raised.lot?.bids).toEqual([{ teamId: "t0", amount: 1 }, next]);
    expect(practiceOffer(c, raised)).toBeNull();
    for (const amount of [next!.amount - 1, next!.amount, next!.amount + 0.5, NaN, 100]) {
      expect(practiceStep(c, raised, { type: "bid", amount })).toBe(raised);
    }
    const counter = practiceStep(c, raised, { type: "bid", amount: 99 });
    expect(counter.lot?.bids.at(-1)).toEqual({ teamId: "t0", amount: 99 });
    expect(practiceStep(c, counter, { type: "pass" }).sales[0].bids.at(-1)?.teamId).toBe("t0");
    expect([initial, c]).toEqual(before);
  });

  it("passes only this lot, rotates from the nominator and skips a full team", () => {
    const c = config(2, 2);
    const sold = practiceStep(c, open(c), { type: "pass" });
    expect(sold.sales).toHaveLength(1);
    expect(sold.sales[0].bids.at(-1)?.teamId).toBe("t1");
    expect(sold.nominatorId).toBe("t0");
    expect(practiceStep(c, sold, { type: "nominate", amount: 1, playerId: "p0" })).toBe(sold);
    const final = practiceStep(c, sold, { type: "nominate", amount: 1, playerId: "p1" });
    expect(practiceOffer(c, final)).toBeNull();
    const done = practiceStep(c, final, { type: "auto" });
    expect(done).toMatchObject({ lot: null, done: true, nominatorId: null });
    expect(practiceStep(c, done, { type: "finish" })).toBe(done);
    const three = config(3, 4);
    three.teams[2].budget = 1;
    const first = practiceStep(three, open(three), { type: "pass" });
    expect(first.sales[0].bids.at(-1)?.teamId).toBe("t1");
    expect(first.nominatorId).toBe("t1");
  });

  it("ends cleanly with extra names, short supply, no teams or no affordable seats", () => {
    for (const c of [config(2, 5, 0), config(0, 5, 5), config(2, 1, 4)]) {
      expect(newAuction(c)).toMatchObject({ done: true, nominatorId: null, sales: [] });
    }
    const c = config(3, 5, 1);
    c.teams[0].budget = 3;
    c.teams[1].budget = 4;
    c.teams[2].budget = 0;
    c.pool.push(c.teams[0].captain, c.pool[0]);
    const start = newAuction(c);
    expect(start.nominatorId).toBe("t1");
    const end = practiceStep(c, start, { type: "finish" });
    expect(end.done).toBe(true);
    expect(end.sales).toEqual([{ playerId: "p0", nominatorId: "t1", bids: [{ teamId: "t1", amount: 1 }] }]);
    expect(practiceTeams(c, end).map(t => t.remaining)).toEqual([3, 3, 0]);
    const extra = config(2, 3, 50);
    expect(practiceStep(extra, newAuction(extra), { type: "finish" }).sales).toHaveLength(4);
  });
});

describe("computer captains", () => {
  it("uses exact flex-position coverage rather than counting one player twice", () => {
    const c = config(2, 2);
    c.pool[0].roles = "1";
    c.teams[1].captain.roles = "1";
    const lot = open(c, 50);
    expect(practiceOffer(c, lot)).toBeNull();
    c.teams[1].captain.roles = "1,2";
    expect(practiceOffer(c, lot)?.teamId).toBe("t1");
  });

  it("bids more for a top player with a stars strategy than with a value strategy", () => {
    const c = config(2, 5);
    c.pool[0].mmr = 5200;
    c.pool[0].roles = "4";
    const lot = open(c, 35);
    c.teams[1].style = "value";
    expect(practiceOffer(c, lot)).toBeNull();
    c.teams[1].style = "stars";
    expect(practiceOffer(c, lot)?.teamId).toBe("t1");
  });

  it("plays identical steps for pass and manual advance, with no automatic human bid", () => {
    const c = config(6, 5);
    const start = practiceStep(c, newAuction(c), { type: "auto" });
    expect(start.lot?.nominatorId).toBe(c.humanId);
    const fast = practiceStep(c, start, { type: "pass" });
    let slow = start;
    for (let i = 0; i < 80 && slow.lot; i++) slow = practiceStep(c, slow, { type: "auto" });
    expect(slow).toEqual(fast);
    expect(fast.sales[0].bids.slice(1).every(b => b.teamId !== c.humanId)).toBe(true);
  });

  it("finishes a 16-team league with 64 distinct purchases, feasible budgets and reproducible receipts", () => {
    const c = config(16, 5);
    for (const [i, team] of c.teams.entries()) team.budget = 75 + i * 3;
    const start = newAuction(c);
    const end = practiceStep(c, start, { type: "finish" });
    expect(end.done).toBe(true);
    expect(end.sales).toHaveLength(64);
    expect(new Set(end.sales.map(s => s.playerId)).size).toBe(64);
    expect(validAuction(c, end)).toBe(true);
    const teams = practiceTeams(c, end);
    for (const team of teams) {
      expect(team.members).toHaveLength(5);
      expect(team.members[0]).toMatchObject({ player: team.captain, price: 0 });
      expect(team.remaining).toBeGreaterThanOrEqual(0);
      expect(team.members.reduce((sum, p) => sum + p.price, team.remaining)).toBe(team.budget);
    }
    expect(practiceStep(structuredClone(c), start, { type: "finish" })).toEqual(end);
    expect(practiceStep({ ...c, seed: 89 }, start, { type: "finish" }).sales).not.toEqual(end.sales);
    let manual = start;
    for (let i = 0; i < 2000 && !manual.done; i++) {
      manual = practiceStep(c, manual, { type: "auto", withHuman: true });
    }
    expect(manual).toEqual(end);
    expect(start).toEqual(newAuction(c));
  });

  it("respects a human bid when simulating the rest, even with large league budgets", () => {
    const c = config(4, 5);
    c.teams.forEach(t => { t.budget = 150_000; });
    const first = open(c, 149_997);
    const end = practiceStep(c, first, { type: "finish" });
    expect(end.sales[0]).toEqual(first.lot);
    expect(end.sales).toHaveLength(16);
    expect(validAuction(c, end)).toBe(true);
  });
});

describe("browser resume and rewind", () => {
  it("accepts a legal prefix between sales and can reproduce every subsequent lot", () => {
    const c = config(8, 5);
    const full = practiceStep(c, newAuction(c), { type: "finish" });
    const prefix: Auction = {
      lot: null, done: false, sales: full.sales.slice(0, 8), nominatorId: full.sales[8].nominatorId,
    };
    expect(validAuction(c, JSON.parse(JSON.stringify(prefix)))).toBe(true);
    const next = practiceStep(c, prefix, { type: "auto" });
    expect(validAuction(c, next)).toBe(true);
    expect(practiceStep(c, next, { type: "finish" })).toEqual(full);
  });

  it("rejects corrupt or stale receipts before rebuilding an editable board", () => {
    const c = config();
    const lot = open(c, 99);
    const sale = lot.lot!;
    const state = practiceStep(c, lot, { type: "settle" });
    const bid = sale.bids[0];
    for (const invalid of [
      null, 1, {}, { ...state, lot: undefined }, { ...state, done: true },
      { ...state, nominatorId: "t0" }, { ...state, sales: [null] }, { ...state, lot: sale },
      { ...state, sales: [sale, { ...sale, nominatorId: "t1", bids: [{ teamId: "t1", amount: 1 }] }] },
      ...[[], [null], [bid, bid], [{ ...bid, amount: 100 }], [{ ...bid, teamId: "t1" }],
        [bid, { teamId: "t1", amount: 98 }], [bid, { teamId: "missing", amount: 100 }]]
        .map(bids => ({ ...state, sales: [{ ...sale, bids }] })),
    ]) {
      expect(validAuction(c, invalid)).toBe(false);
    }
    expect(validAuction({ ...c, pool: c.pool.slice(1) }, state)).toBe(false);
    expect(validAuction(c, state)).toBe(true);
  });
});
