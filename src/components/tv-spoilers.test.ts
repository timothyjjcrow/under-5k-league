import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SiteResult, SiteResultsNotice, SiteResultsProvider, SpoilerGuard } from "./tv-spoilers";
import { Bracket } from "./bracket";

describe("sitewide result visibility", () => {
  it("keeps the pre-hydration page free of scores and winner labels", () => {
    const bracket = createElement(Bracket, {
      championTeamId: "home",
      rounds: [{
        name: "Final", slots: [{
          id: "decider", home: { teamId: "home", name: "Home Team", seed: 1 }, away: { teamId: "away", name: "Away Team", seed: 2 },
          bestOf: 3, status: "COMPLETED", completed: true, winnerTeamId: "home",
          homeScore: 2, awayScore: 0, when: null, whenTs: null,
        }],
      }],
    });
    const html = renderToStaticMarkup(createElement(
      SiteResultsProvider, null,
      createElement(SiteResultsNotice),
      createElement(SiteResult, null, "Home Team won"),
      createElement(SpoilerGuard, null, "2–0"),
      bracket,
    ));
    expect(html).toContain('href="/matches/decider"');
    expect(html).toContain("Home Team versus Away Team");
    expect(html).not.toMatch(/Home Team won|2–0|2 to 0|score 2|match winner|Home Team, champion|Reveal results/);
  });
});
