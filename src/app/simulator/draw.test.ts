import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { SimBracket, SimBracketRow } from "@/lib/sim-bracket";
import { SimDraw } from "./draw";

const teams = [
  { id: "A", name: "Radiant", groupKey: null, logoUrl: null, withdrawn: false },
  { id: "B", name: "Dire", groupKey: null, logoUrl: null, withdrawn: false },
];
const homeWin = { homeScore: 2, awayScore: 1 };
const awayWin = { homeScore: 1, awayScore: 2 };
const game: SimBracketRow = {
  slot: "R0M0", round: 0, roundLabel: "Grand final", label: "Grand final",
  home: { teamId: "A", label: "Seed 1", from: null },
  away: { teamId: "B", label: "Seed 2", from: null },
  bestOf: 3, matchId: null, official: null, live: null,
  key: "a-b", options: [awayWin, homeWin], pick: null, winnerId: null, loserId: null,
};

function render(rows: SimBracketRow[], patch: Partial<SimBracket> = {}) {
  return renderToStaticMarkup(createElement(SimDraw, {
    bracket: { double: false, reset: false, championId: null, provisional: false, blocker: null, rows, ...patch },
    teams, focus: "A",
    scoreHref: (key, score) => "/simulator?" + key + "=" + (score ? score.homeScore + "-" + score.awayScore : "clear"),
  }));
}

describe("projected bracket", () => {
  it("shows the focused path, both crests and links only for legal scores", () => {
    const html = render([game], { provisional: true });
    expect(html).toContain("Seeds may change");
    expect(html).toContain('aria-label="Playoff path for Radiant"');
    expect(html).toContain('href="#sim-slot-R0M0"');
    expect(html).toContain('data-team-hue="A"');
    expect(html).toContain('data-team-hue="B"');
    expect(html).toContain('href="/simulator?a-b=2-1"');
    expect(html).toContain('aria-label="2–1 · Radiant vs Dire"');
    expect(html).toContain('href="/simulator?a-b=1-2"');
    expect(html).not.toContain("data-sim-clear");
    expect(html).not.toContain("data-sim-champion");
    expect(html).not.toContain("<form");
  });

  it("distinguishes live game wins from a removable projected result", () => {
    const html = render([{ ...game, matchId: "f", live: { homeScore: 1, awayScore: 0 },
      pick: homeWin, winnerId: "A", loserId: "B" }], { championId: "A" });
    expect(html).toContain("Live 1–0");
    expect(html).toContain("Your pick");
    expect(html).toContain('aria-current="true"');
    expect(html).toContain('href="/simulator?a-b=clear"');
    expect(html).toContain("Projected champion");
    expect(html).toContain('data-sim-champion="A"');
    expect(html).not.toContain("Official result");
  });

  it("never offers speculative scoring on an official result", () => {
    const html = render([{ ...game, matchId: "f", official: awayWin, winnerId: "B", loserId: "A" }],
      { championId: "B" });
    expect(html).toContain('href="/matches/f"');
    expect(html).toContain("Official result");
    expect(html).toContain("League champion");
    expect(html).not.toContain("data-sim-score");
  });

  it("leaves blocked qualifiers open and makes unresolved feeders navigable", () => {
    const semi = { ...game, label: "Semifinal 1", away: { teamId: null, label: "Tiebreaker · 4", from: null },
      options: [], key: null };
    const final = { ...game, slot: "R1M0", round: 1, home: { teamId: null, label: "Winner of Semifinal 1", from: semi.slot },
      options: [], key: null };
    const html = render([semi, final], { blocker: "Decide the tied seeds first." });
    expect(html).toContain("Decide the tied seeds first.");
    expect(html).toContain("Tiebreaker · 4");
    expect(html).toContain("Winner of Semifinal 1");
    expect(html).not.toContain("data-sim-score");
  });

  it("separates upper and lower runs and waits for a forced reset", () => {
    const final = { ...game, slot: "R5M0:GF!", round: 5, pick: awayWin, winnerId: "B", loserId: "A" };
    const html = render([
      { ...game, slot: "R0M0:UQF1!", label: "Upper quarterfinal 1" },
      { ...game, slot: "R1M2:LR1!", round: 1, label: "Lower round 1" },
      final, { ...game, slot: "R6M0:RESET!", round: 6, label: "Grand final reset" },
    ], { double: true, reset: true });
    expect(html).toContain("Upper bracket");
    expect(html).toContain("Lower bracket");
    expect(html).toContain("Finals");
    expect(html).toContain("Grand final reset");
    expect(html).not.toContain("data-sim-champion");
  });
});
