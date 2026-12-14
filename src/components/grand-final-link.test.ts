import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { resolveChampionPresentation } from "@/lib/champion-presentation";
import { GrandFinalLink } from "./grand-final-link";

const final = {
  id: "final", phase: "FINAL", bracketSlot: "R1M1", status: "COMPLETED",
  winnerTeamId: "away", homeTeamId: "home", awayTeamId: "away",
  homeScore: 1, awayScore: 2, forfeit: false,
};

const render = (matches: typeof final[], championTeamId = "away") =>
  renderToStaticMarkup(createElement(GrandFinalLink, {
    presentation: resolveChampionPresentation({ status: "COMPLETE", championTeamId }, matches),
    matches,
    teamName: new Map([["home", "Runners-up"]]),
  }));

describe("season and Hall of Fame finals", () => {
  it("links a verified final from the champion's perspective", () => {
    const result = render([final]);
    expect(result).toContain('href="/matches/final"');
    expect(result).toContain("2–1");
    expect(result).toContain("vs Runners-up");
    expect(render([{ ...final, forfeit: true }])).toContain("(forfeit)");
  });

  it("omits the link for legacy archives and unverified finals", () => {
    expect(render([])).toBe("");
    expect(render([final], "home")).toBe("");
  });
});
