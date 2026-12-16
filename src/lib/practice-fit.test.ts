import { describe, expect, it } from "vitest";
import { practiceFit } from "./practice-fit";
import type { PracticeRoster } from "./practice-types";

function team(...positions: string[]): PracticeRoster {
  const members = positions.map((roles, i) => ({
    player: { id: "p" + i, name: "Player " + i, mmr: 3000, roles },
    price: i === 0 ? 0 : 15,
  }));
  return {
    id: "t", name: "Test", captain: members[0].player, budget: 100,
    style: "balanced", members, remaining: 100 - (positions.length - 1) * 15,
  };
}

describe("practice auction roster fit", () => {
  it("can move several flexible players at once to match the whole team", () => {
    const roster = team("1,2", "2,3", "3,4", "4,5", "1");
    const copy = structuredClone(roster);
    const fit = practiceFit(roster, 5);
    expect(fit.assignments.map(a => a.member?.player.id)).toEqual(["p4", "p0", "p1", "p2", "p3"]);
    expect(fit.unmatched).toEqual([]);
    expect(fit.covered).toBe(5);
    expect(fit.nextRoles).toEqual([]);
    expect(fit.ceiling).toBe(0);
    expect(fit.perSeat).toBeNull();
    expect(roster).toEqual(copy);
  });

  it("finds every role that could improve coverage through a swap, excluding blocked ones", () => {
    const fit = practiceFit(team("1", "2", "3,4", "4,5"), 5);
    expect(fit.nextRoles).toEqual(["3", "4", "5"]);
    expect(fit.missing).toEqual([]);
    expect(fit.covered).toBe(4);
    expect(fit.vacancies).toBe(1);
    expect(fit.ceiling).toBe(55);
  });

  it("distinguishes missing preferences, clashes, and roles nobody listed", () => {
    const fit = practiceFit(team("1,2,2,6", "1", "1", "", "5"), 5);
    expect(fit.covered).toBe(3);
    expect(fit.missing.map(r => r.key)).toEqual(["3", "4"]);
    expect(fit.assignments[0].member?.player.id).toBe("p1");
    expect(fit.unmatched.map(m => m.player.id)).toEqual(["p2", "p3"]);
    expect(fit.nextRoles).toEqual([]);
  });

  it("counts rated captains in MMR and purchased players in spending", () => {
    const roster = team("4", "1", "3", "2");
    roster.captain.mmr = 4001;
    roster.members[1].player.mmr = null;
    roster.members[2].player.mmr = 0;
    expect(practiceFit(roster, 5)).toMatchObject({
      known: 2, average: 3501, perPurchase: 15, spent: 45,
    });
    expect(practiceFit(team("4"), 5)).toMatchObject({ perSeat: 25, perPurchase: null, ceiling: 97 });
  });

  it("respects nonstandard team sizes and never invents unknown MMR or positions", () => {
    const small = team("", "4,5");
    for (const member of small.members) member.player.mmr = null;
    expect(practiceFit(small, 2)).toMatchObject({
      average: null, known: 0, target: 2, covered: 1, vacancies: 0, nextRoles: [],
    });
    expect(practiceFit(team("1", "2", "3", "4", "5"), 6)).toMatchObject({
      covered: 5, target: 5, nextRoles: [], vacancies: 1,
    });
  });
});
