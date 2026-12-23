import { describe, expect, it } from "vitest";
import { practicePool } from "./practice-pool";

const entry = (id: string, mmr: number, roles = "4,1") => ({
  userId: id, mmr, roles, user: { name: "Player " + id, privateNote: "never expose" },
});
const teams = [
  { id: "low", name: "Low", captainId: "a", budget: 2 },
  { id: "high", name: "High", captainId: "b", budget: 1 },
];
const input = {
  teams, projected: true, draftable: null, opening: null,
  teamSize: 5, baseBudget: 100, weight: 20,
  registrations: [entry("a", 2500), entry("b", 3900), entry("c", 0), entry("d", 3100), entry("e", 3700)],
};
const opening = {
  rulesSnapshot: JSON.stringify({ version: 1, teamSize: 4, draftBudget: 150, budgetMmrWeight: 10, minimumBid: 1 }),
  openingTeamsSnapshot: JSON.stringify({ version: 1, teams: [
    { id: "low", name: "old name", captainId: "a", draftOrder: 1, budget: 165 },
    { id: "high", name: "old name", captainId: "b", draftOrder: 0, budget: 135 },
  ] }),
  poolSnapshot: JSON.stringify({ version: 1, players: [
    entry("a", 2100), entry("b", 3400), entry("c", 1900, "5"), entry("d", 2500), entry("withdrawn", 2200),
  ] }),
};

describe("practice pool", () => {
  it("projects the same weighted starting money as Start, never remaining balances", () => {
    const data = practicePool(input)!;
    expect(data).toMatchObject({ source: "projected", excluded: 0 });
    expect(data.teams.map(t => [t.captain.id, t.budget])).toEqual([["a", 120], ["b", 80]]);
    expect(data.pool.map(p => p.id)).toEqual(["e", "d", "c"]);
    expect(data.pool[2]).toEqual({ id: "c", name: "Player c", roles: "1,4", mmr: null });
    expect(JSON.stringify(data)).not.toContain("privateNote");
  });

  it("keeps a closed auction line distinct from an empty eligible list", () => {
    const waiting = practicePool({ ...input, draftable: new Set<string>() })!;
    expect(waiting).toMatchObject({ pool: [], excluded: 3 });
    expect(waiting.teams).toHaveLength(2);
    const ready = practicePool({ ...input, draftable: new Set(["a", "c", "not signed up"]) })!;
    expect(ready.pool.map(p => p.id)).toEqual(["c"]);
    expect(ready.excluded).toBe(2);
  });

  it("allows selecting captains from the real signup list before teams exist", () => {
    const data = practicePool({ ...input, teams: [] })!;
    expect(data.teams).toEqual([]);
    expect(data.pool).toHaveLength(5);
    expect(data.excluded).toBe(0);
  });

  it("reconstructs older seasons and gives captains with unknown ratings the base budget", () => {
    const data = practicePool({ ...input, projected: false,
      registrations: [entry("a", 0), entry("b", 3500), entry("c", 3600)],
    })!;
    expect(data.source).toBe("reconstructed");
    expect(data.teams.map(t => t.budget)).toEqual([100, 100]);
    expect(data.pool.map(p => p.id)).toEqual(["c"]);
  });

  it("restores the frozen pool, budgets, roles and original captains after a transfer", () => {
    const data = practicePool({ ...input, projected: false,
      teams: [{ ...teams[0], captainId: "c" }, teams[1]], opening,
      draftable: new Set(["c", "withdrawn"]),
    })!;
    expect(data).toMatchObject({ teamSize: 4, baseBudget: 150, weight: 10, source: "snapshot", excluded: 2 });
    expect(data.teams.map(t => [t.name, t.captain.id, t.captain.mmr, t.budget]))
      .toEqual([["High", "b", 3400, 135], ["Low", "a", 2100, 165]]);
    expect(data.pool).toEqual([{ id: "c", name: "Player c", mmr: 1900, roles: "5" }]);
    expect(JSON.stringify(data)).not.toMatch(/old name|withdrawn|privateNote/);
  });

  it("excludes withdrawn captains, withdrawn teams and later signups even with no frozen line", () => {
    const data = practicePool({
      ...input, projected: false, teams: [teams[0]], opening,
      registrations: input.registrations.slice(1),
    })!;
    expect(data.teams).toHaveLength(0);
    expect(data.pool.map(p => p.id)).toEqual(["d", "c"]);
    expect(data.excluded).toBe(2);
  });

  it("fails closed on invalid opening records instead of widening to all registrations", () => {
    for (const invalid of [
      { poolSnapshot: "{" }, { rulesSnapshot: null }, { openingTeamsSnapshot: "[]" },
      { poolSnapshot: JSON.stringify({ version: 2, players: [] }) },
      { poolSnapshot: JSON.stringify({ version: 1, players: [entry("a", 1), entry("a", 1)] }) },
      { openingTeamsSnapshot: JSON.stringify({ version: 1, teams: [{ ...teams[0], draftOrder: 1, budget: -1 }] }) },
    ]) {
      expect(practicePool({ ...input, projected: false, opening: { ...opening, ...invalid } })).toBeNull();
    }
  });
});
