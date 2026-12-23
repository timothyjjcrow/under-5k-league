import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { PracticeRoster } from "@/lib/practice-types";
import { PracticeRosters } from "./practice-rosters";

function roster(id: string, budget: number, roles: string[], price = 20): PracticeRoster {
  const members = roles.map((positions, i) => ({
    player: { id: id + i, name: id + " Player " + i, roles: positions, mmr: i ? 3900 : null },
    price: i ? price : 0,
  }));
  return {
    id, name: id + " Team", captain: members[0].player, budget, style: "value",
    remaining: budget - price * (members.length - 1), members,
  };
}

function render(teams: PracticeRoster[], done = false) {
  return renderToStaticMarkup(createElement(PracticeRosters, { teams, done, teamSize: 5, humanId: "Home" }));
}

describe("practice roster comparisons", () => {
  it("offers every rival, keeps my team pinned and shows legal reserve-adjusted bids", () => {
    const html = render([
      roster("Red", 90, ["2", "3", "4"]),
      roster("Home", 100, ["1,2", "5"]),
      roster("Green", 100, ["3"]),
    ]);
    for (const id of ["Red", "Home", "Green"]) expect(html).toContain('data-practice-roster="' + id + '"');
    expect(html).toContain("data-practice-compare");
    expect(html).toContain('data-practice-detail="Red"');
    expect(html).toContain('data-practice-detail="Home"');
    expect(html).not.toContain('data-practice-detail="Green"');
    expect(html).not.toContain('<option value="Home"');
    expect(html).toContain("Your maximum bid is 29 gold higher");
    expect(html).toContain("MMR available for 1 of 2 players");
    expect(html).toContain("A flex player can move");
  });

  it("compares finished purchase prices and flags unlisted positions without grading players", () => {
    const html = render([
      roster("Home", 100, ["1", "1", "3", "4", "5"]),
      roster("Red", 110, ["1", "2", "3", "4", "5"], 25),
    ], true);
    expect(html).toContain("Unlisted · Mid");
    expect(html).toContain("Unassigned");
    expect(html).toContain("Average gold per purchase · You 20 · Red Team 25");
    expect(html).not.toMatch(/Max bid|Look for|per open seat|prediction/);
  });

  it("shows stand-in advice on early completion, escapes names and tolerates missing data", () => {
    const solo = roster("Home", 100, [""]);
    solo.captain.name = "<script>example</script>";
    const html = render([solo], true);
    expect(html).toContain("Short by 4 players");
    expect(html).toContain("MMR unknown");
    expect(html).toContain("&lt;script&gt;");
    expect(html).not.toMatch(/<script|<select|NaN|undefined|Infinity/);
    expect(render([])).toBe("");
  });
});
