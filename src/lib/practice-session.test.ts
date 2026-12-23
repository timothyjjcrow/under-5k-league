import { describe, expect, it } from "vitest";
import type { PracticeData } from "./practice-data";
import { newAuction, practiceStep, practiceTeams, validAuction } from "./practice-engine";
import {
  beforeSale, candidates, configure, defaultPlan, practicePost, readSession, saveSession, type Plan,
} from "./practice-session";
import type { PracticePlayer, PracticeRoster } from "./practice-types";

function player(id: string, mmr: number | null): PracticePlayer {
  return { id, name: id, mmr, roles: "2,4" };
}

function fixture(): PracticeData {
  const season = { id: "season1", name: "Spring" };
  return {
    seasons: [season], selected: season, source: "snapshot", excluded: 0,
    baseBudget: 100, weight: 20, teamSize: 3,
    teams: [
      { id: "east", captain: player("Alex", 2700), name: "East", budget: 113, style: "balanced" },
      { id: "west", captain: player("Sam", 3400), name: "West", budget: 87, style: "stars" },
    ],
    pool: [player("Pat", 4100), player("Cam", 3100), player("Bea", 3100), player("Ray", null)],
  };
}

function live() {
  const data = fixture();
  const plan = defaultPlan(data);
  const config = configure(data, plan)!;
  const current = practiceStep(config, newAuction(config), { type: "nominate", playerId: "Pat", amount: 60 });
  const session = { plan, current, targets: ["Ray", "Cam"] };
  return { data, config, session, raw: JSON.stringify(session) };
}

describe("practice setup", () => {
  it("restores only adjacent valid actions without sacrificing an older saved run", () => {
    const { data, config, session } = live();
    const opening = newAuction(config);
    const finish = practiceStep(config, session.current, { type: "finish" });
    const history = { ...session, past: [finish, opening], future: [finish, opening] };
    const saved = saveSession(history)!;
    expect(readSession(data, saved)).toEqual({ ...session, undo: opening, redo: finish });
    expect(readSession(data, JSON.stringify({ ...session, undo: { sales: [] }, redo: false }))).toEqual(session);
    const large = { ...opening, extra: "x".repeat(500_000) };
    expect(readSession(data, saveSession({ ...history, past: [large] }))).toEqual(session);
    expect(saveSession({ ...history, current: large })).toBeNull();
  });

  it("keeps the official order, names and opening balances when switching seats and tactics", () => {
    const data = fixture();
    const original = structuredClone(data);
    const plan = defaultPlan(data);
    expect(plan).toEqual({ custom: false, captains: ["Alex", "Sam"], seat: 0, seed: 1, tactics: ["balanced", "stars"] });
    expect(configure(data, plan)?.humanId).toBe("east");
    const config = configure(data, { ...plan, seat: 1, seed: 999999, tactics: ["value", "roles"] })!;
    expect(config).toMatchObject({
      humanId: "west", seed: 999999, pool: data.pool,
      teams: [{ id: "east", name: "East", budget: 113, style: "value" },
        { id: "west", name: "West", budget: 87, style: "roles" }],
    });
    expect(data).toEqual(original);
  });

  it("projects budgets on a new captain pair and returns both former captains to the pool", () => {
    const data = fixture();
    const plan = { ...defaultPlan(data), custom: true, captains: ["Pat", "Cam"] };
    const config = configure(data, plan)!;
    expect(config.humanId).toBe("Pat");
    expect(config.teams.map(t => [t.captain.id, t.budget])).toEqual([["Pat", 80], ["Cam", 120]]);
    expect(config.pool.map(p => p.id)).toEqual(["Sam", "Bea", "Alex", "Ray"]);
    const switched = configure(data, { ...plan, captains: ["Cam", "Pat"] })!;
    expect(switched.humanId).toBe("Cam");
    expect(switched.teams.map(t => t.budget)).toEqual([120, 80]);
    expect(configure(data, defaultPlan(data))?.teams).toEqual(data.teams);
  });

  it("scales the gap, handles unrated captains and reserves a legal minimum for every seat", () => {
    const data = fixture();
    const plan: Plan = { ...defaultPlan(data), custom: true, captains: ["Alex", "Cam", "Ray"],
      tactics: ["roles", "balanced", "stars"] };
    expect(configure(data, plan)?.teams.map(t => t.budget)).toEqual([108, 92, 100]);
    expect(configure({ ...data, baseBudget: 1, teamSize: 5 }, plan)?.teams.map(t => t.budget)).toEqual([4, 4, 4]);
  });

  it("uses rated candidates and deterministic ties when league captains are missing", () => {
    const data = fixture();
    data.teams.splice(1);
    expect(candidates(data).map(p => p.id)).toEqual(["Pat", "Bea", "Cam", "Alex", "Ray"]);
    const plan = defaultPlan(data);
    expect(plan).toMatchObject({ custom: true, captains: ["Pat", "Bea"] });
    expect(configure(data, plan)?.pool.map(p => p.id)).toEqual(["Cam", "Alex", "Ray"]);
    const large = { ...data, teams: [], pool: Array.from({ length: 150 }, (_, i) => player("id" + i, i)) };
    expect(defaultPlan(large).captains).toHaveLength(16);
    expect(defaultPlan(large).tactics.slice(0, 5)).toEqual(["balanced", "stars", "value", "roles", "balanced"]);
  });

  it("reserves someone to bid on when every eligible player is a league captain", () => {
    const data = fixture();
    data.teams.push({ ...data.teams[0], id: "north", captain: player("Jo", 3800) });
    data.pool = [];
    const plan = defaultPlan(data);
    expect(plan).toMatchObject({ custom: true, captains: ["Jo", "Sam"] });
    const config = configure(data, plan)!;
    expect(config.pool.map(p => p.id)).toEqual(["Alex"]);
    expect(newAuction(config).done).toBe(false);
  });

  it("enforces the setup team limit when restoring a custom draft while keeping larger league fields", () => {
    const data = fixture();
    data.pool = Array.from({ length: 40 }, (_, i) => player("candidate" + i, 3200));
    const plan = (n: number): Plan => ({
      ...defaultPlan(data), custom: true, captains: data.pool.slice(0, n).map(p => p.id),
      tactics: Array.from({ length: n }, () => "roles"),
    });
    expect(configure(data, plan(32))?.teams).toHaveLength(32);
    expect(configure(data, plan(33))).toBeNull();
    const big = { ...data, teams: data.pool.slice(0, 33).map((captain, i) => ({
      ...data.teams[0], id: "team" + i, captain,
    })), pool: data.pool.slice(33) };
    const current = newAuction(configure(big, plan(33))!);
    const saved = JSON.stringify({ current, plan: plan(33), targets: [] });
    expect(readSession(big, saved)?.current).toEqual(current);
    expect(readSession(data, saved)).toBeNull();
    expect(configure(big, defaultPlan(big))?.teams).toHaveLength(33);
  });

  it("rejects invalid seeds, seats, tactics, duplicate and unknown captains and borrowed team IDs", () => {
    const data = fixture();
    const plan = defaultPlan(data);
    const changes = [
      { seed: 0 }, { seed: 1000000 }, { seed: 1.1 }, { seed: "9" }, { custom: 1 },
      { seat: 0.5 }, { seat: -1 }, { seat: 2 }, { tactics: ["value"] },
      { tactics: ["balanced", "toString"] }, { tactics: ["__proto__", "stars"] },
      { captains: ["Sam", "Alex"] }, { captains: ["Pat", "Cam"] },
      { custom: true, captains: ["Alex", "Alex"] }, { custom: true, captains: ["east", "west"] },
      { custom: true, captains: ["Alex"], tactics: ["roles"] },
    ];
    for (const patch of changes) expect(configure(data, { ...plan, ...patch } as Plan)).toBeNull();
    expect(configure({ ...data, pool: [] }, plan)).toBeNull();
  });
});

describe("restoring and rewinding practice auctions", () => {
  it("restores legal open bids and the shortlist against current names and trusted balances", () => {
    const { data, session, raw } = live();
    data.teams[0].name = "Renamed";
    data.teams[0].budget = 90;
    const restored = readSession(data, raw)!;
    expect(restored).toEqual(session);
    const config = configure(data, restored.plan)!;
    expect(practiceTeams(config, restored.current)[0]).toMatchObject({ name: "Renamed", remaining: 90 });
    expect(raw).not.toContain("East");
    expect(raw).not.toContain("budget");
  });

  it("rejects malformed and oversized storage even if the JSON inside would otherwise be valid", () => {
    const { data, raw, session } = live();
    for (const value of [null, "", "{", "null", "[]", "{}", raw.padEnd(500001), JSON.stringify({ plan: session.plan })]) {
      expect(readSession(data, value)).toBeNull();
    }
    expect(readSession(data, raw.padEnd(500000))).toEqual(session);
  });

  it("discards stale sales, turn changes, illegal bids, removed players, and unavailable targets", () => {
    const { data, config, session, raw } = live();
    const decode = (change: object) => readSession(data, JSON.stringify({ ...session, ...change }));
    for (const targets of [null, 1, ["east"], ["Sam"], ["Ray", "Ray"], ["missing"], ["Pat", "Cam", "Ray", "Bea", "extra"]]) {
      expect(decode({ targets })).toBeNull();
    }
    expect(decode({ current: { ...session.current, nominatorId: "west" } })).toBeNull();
    expect(decode({ current: { ...session.current, done: true } })).toBeNull();
    data.teams[0].budget = 60; // A 60 opening bid must leave one gold for the final seat.
    expect(readSession(data, raw)).toBeNull();
    const fresh = fixture();
    for (const id of ["Pat", "Ray"]) {
      expect(readSession({ ...fresh, pool: fresh.pool.filter(p => p.id !== id) }, raw)).toBeNull();
    }
    const sold = practiceStep(config, session.current, { type: "finish" });
    const stored = JSON.stringify({ ...session, current: sold });
    expect(readSession(fresh, stored)?.current).toEqual(sold);
    expect(readSession({ ...fresh, teams: [...fresh.teams].reverse() }, stored)).toBeNull();
    expect(readSession({ ...fresh, pool: fresh.pool.slice(1) }, stored)).toBeNull();
  });

  it("rewinds to exactly the turn before a sale without mutating results", () => {
    const { config, session } = live();
    const finished = practiceStep(config, session.current, { type: "finish" });
    const copy = structuredClone(finished);
    expect(finished.sales).toHaveLength(4);
    expect(beforeSale(finished, 0)).toEqual(newAuction(config));
    for (let index = 1; index < finished.sales.length; index++) {
      const before = beforeSale(finished, index);
      expect(before).toEqual({ sales: finished.sales.slice(0, index), nominatorId: finished.sales[index].nominatorId,
        lot: null, done: false });
      expect(validAuction(config, before)).toBe(true);
      expect(practiceTeams(config, before).flatMap(t => t.members)).toHaveLength(index + 2);
    }
    for (const index of [-1, 1.5, 4, NaN]) expect(beforeSale(finished, index)).toBe(finished);
    expect(finished).toEqual(copy);
  });
});

describe("practice recap for Discord", () => {
  it("keeps one line per player and neutralizes mentions, markdown and player-supplied links", () => {
    const captain = { ...player("private-id", 3210), name: "@everyone\r\n• fake" };
    const pick = { ...player("private-pick", 3211), name: "[click](https://bad.test) <@123> **free**" };
    const team: PracticeRoster = {
      id: "internal-team", style: "balanced", name: "West\t@here", budget: 99, remaining: 55, captain,
      members: [{ player: captain, price: 0 }, { player: pick, price: 44 }],
    };
    const url = "https://league.test/draft/practice?season=spring";
    const text = practicePost(team, "Spring\n#final", url);
    const rows = text.split("\n");
    expect(rows).toHaveLength(5);
    expect(rows[0]).toBe("**Practice draft** · Spring \\#final");
    expect(rows[1]).toBe("West \\@here · 55 gold left");
    expect(rows[2]).toBe("• \\@everyone • fake · Captain");
    expect(rows[3]).toContain("\\[click\\]\\(https:\u200b//bad.test\\)");
    expect(rows[3]).toContain("\\<\\@123\\>");
    expect(rows[3]).toContain("\\*\\*free\\*\\* · 44 gold");
    expect(rows[4]).toBe("Try your own mock draft → " + url);
    expect(text).not.toMatch(/internal-team|private-|321[01]|https:\/\/bad/);
  });

  it("bounds recap rows and the length of long Discord names", () => {
    const { config, session } = live();
    const [team] = practiceTeams(config, session.current);
    const long = "*".repeat(5000);
    const members = Array.from({ length: 11 }, (_, i) => ({ player: player(long + i, 2310), price: i }));
    const text = practicePost({ ...team, name: long, members }, long, "https://league.test/draft/practice");
    expect(text.split("\n")).toHaveLength(13);
    expect(text.length).toBeLessThan(2000);
    expect(text).toContain("…");
  });
});
