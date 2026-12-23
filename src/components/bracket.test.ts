import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Bracket } from "./bracket";
import type { BracketMatchView, BracketRound } from "@/lib/bracket-view";
import { MATCH_STATUS } from "@/lib/constants";

const liveFinal: BracketMatchView = {
  id: "live-final",
  home: { teamId: "home", name: "Home Team", seed: 1 },
  away: { teamId: "away", name: "Away Team", seed: 2 },
  homeScore: 1,
  awayScore: 0,
  status: MATCH_STATUS.LIVE,
  completed: false,
  winnerTeamId: null,
  when: "Aug 9, 7:00 PM",
  whenTs: Date.parse("2026-08-09T19:00:00.000Z"),
  bestOf: 3,
};

const rounds: BracketRound[] = [{ name: "Final", slots: [liveFinal] }];
const completedFinal: BracketMatchView = {
  ...liveFinal,
  id: "completed-final",
  status: MATCH_STATUS.COMPLETED,
  completed: true,
  homeScore: 2,
  awayScore: 1,
  winnerTeamId: "home",
};

describe("Bracket presentation", () => {
  it("exposes a labelled, described, keyboard-focusable scroll region", () => {
    const html = renderToStaticMarkup(
      createElement(Bracket, { rounds, championTeamId: null }),
    );

    expect(html).toContain('role="region"');
    expect(html).toContain('aria-label="Playoff bracket"');
    expect(html).toMatch(/aria-describedby="[^"]+"/);
    expect(html).toContain('tabindex="0"');
    expect(html).toContain("Swipe or scroll sideways to explore every round");
    expect(html).toContain("Keyboard: focus the bracket");
    expect(html).toContain("Grand final");
  });

  it("lists a team once even when its path spans several rounds", () => {
    const html = renderToStaticMarkup(
      createElement(Bracket, {
        rounds: [
          { name: "Semifinals", slots: [{ ...completedFinal, id: "semi" }, null] },
          { name: "Grand final", slots: [liveFinal] },
        ],
        championTeamId: null,
      }),
    );
    expect(html).toContain('aria-label="Follow a team through the playoff bracket"');
    expect(html.match(/<option value="home"/g)).toHaveLength(1);
    expect(html).toContain('data-bracket-match="live-final"');
    expect(html).toContain('data-bracket-match="semi"');
    expect(renderToStaticMarkup(createElement(Bracket, { rounds, championTeamId: null })))
      .not.toContain("Follow a team");
  });

  it("shows a live series label and both partial scores", () => {
    const html = renderToStaticMarkup(
      createElement(Bracket, { rounds, championTeamId: null }),
    );

    expect(html).toContain('role="status"');
    expect(html).toContain('aria-label="Live series — 1–0"');
    expect(html).toContain("LIVE");
    expect(html).toMatch(/Home Team<\/span><span[^>]*>1<\/span>/);
    expect(html).toMatch(/Away Team<\/span><span[^>]*>0<\/span>/);
  });

  it("lets a long team name wrap to two lines instead of cutting it off", () => {
    const longNames: BracketRound[] = [
      {
        name: "Semifinals",
        slots: [
          {
            ...liveFinal,
            id: "semi-1",
            home: { teamId: "home", name: "Radiant Raiders Reborn", seed: 1 },
          },
          null,
        ],
      },
      { name: "Final", slots: [null] },
    ];
    const html = renderToStaticMarkup(
      createElement(Bracket, { rounds: longNames, championTeamId: null }),
    );

    expect(html).toMatch(
      /<span class="[^"]*line-clamp-2[^"]*">Radiant Raiders Reborn<\/span>/,
    );
    expect(html).not.toMatch(/truncate[^"]*">Radiant Raiders Reborn/);
    // Equal rows keep a pair's midpoint on the next round's card when one
    // slot grows to two lines.
    expect(html).toContain("grid flex-1 auto-rows-fr");
  });

  it("gives team toggles and match links complete accessible names", () => {
    const html = renderToStaticMarkup(
      createElement(Bracket, { rounds, championTeamId: null }),
    );

    expect(html).toContain(
      'aria-label="Trace Home Team, seed 1, score 1 through the playoff bracket"',
    );
    expect(html).toContain(
      'aria-label="Grand final: Home Team versus Away Team, live at 1 to 0, best of 3. View match details"',
    );
    expect(html).toContain("focus-visible:ring-2");
  });

  it("crowns only the recorded winner of the completed grand final", () => {
    const valid = renderToStaticMarkup(
      createElement(Bracket, {
        rounds: [{ name: "Final", slots: [completedFinal] }],
        championTeamId: "home",
      }),
    );
    const mismatched = renderToStaticMarkup(
      createElement(Bracket, {
        rounds: [{ name: "Final", slots: [completedFinal] }],
        championTeamId: "away",
      }),
    );

    expect(valid).toContain('aria-label="Champion crowned"');
    expect(valid).toContain("score 2, champion");
    expect(mismatched).toContain('aria-label="The trophy awaits"');
    expect(mismatched).not.toContain(", champion");
  });
});

// The project intentionally runs component tests in Node without jsdom. A
// source guard pins the event wiring that static rendering cannot exercise:
// keyboard focus must preview the same path as pointer hover, while a selected
// path remains persistent after either preview ends.
describe("Bracket trace interaction wiring", () => {
  const source = readFileSync(join(__dirname, "bracket.tsx"), "utf8");

  it("keeps selection, hover, and keyboard focus as separate trace inputs", () => {
    expect(source).toContain("hoveredTeam ?? focusedTeam ?? selectedTeam");
    expect(source).toContain("onClick={() => trace.onSelect(");
    expect(source).toContain("onMouseEnter={() => trace.onHover(side.teamId)}");
    expect(source).toContain("onMouseLeave={() => trace.onHover(null)}");
    expect(source).toContain("onFocus={() => trace.onFocus(side.teamId)}");
    expect(source).toContain("onBlur={() => trace.onFocus(null)}");
    expect(source).toContain("aria-pressed={selected}");
    expect(source).toContain("if (teamId != null) setHoveredTeam(null)");
  });

  it("makes the documented arrow-key scrolling real", () => {
    expect(source).toContain('event.key !== "ArrowLeft"');
    expect(source).toContain('event.key !== "ArrowRight"');
    expect(source).toContain("scrollRef.current?.scrollBy({");
    expect(source).toContain('"(prefers-reduced-motion: reduce)"');
    expect(source).toContain('behavior: reduceMotion ? "auto" : "smooth"');
  });
});

describe("double-elimination bracket", () => {
  it("shows both paths before the group positions have been decided", () => {
    const html = renderToStaticMarkup(createElement(Bracket, {
      rounds: [], preview: { reset: true }, championTeamId: null,
    }));
    expect(html).toContain("Upper bracket");
    expect(html).toContain("Lower bracket");
    expect(html).toContain("Loser of UQF4");
    expect(html).toContain("Winner of LBF");
    expect(html).toContain("Grand final reset");
    expect(html).not.toContain("Follow a team");
    expect(html).not.toContain("/matches/");
  });

  it("does not badge a lower winner of the first final when a reset is enabled", () => {
    const draw = (reset: boolean): BracketRound[] => [
      { name: "Upper quarterfinals", doubleReset: reset, slots: [null, null, null, null] },
      { name: "Playday 2", slots: [null, null, null, null] },
      { name: "Playday 3", slots: [null, null, null] },
      { name: "Lower semifinal", slots: [null] },
      { name: "Lower final", slots: [null] },
      { name: "Grand final", slots: [{ ...completedFinal, homeScore: 1, awayScore: 2, winnerTeamId: "away" }] },
    ];
    const html = (rounds: BracketRound[]) => renderToStaticMarkup(createElement(Bracket, {
      rounds, championTeamId: "away",
    }));
    expect(html(draw(true))).not.toContain("score 2, champion");
    expect(html(draw(false))).toContain("score 2, champion");
    expect(html(draw(false))).not.toContain("Grand final reset");
    expect(html([...draw(true), {
      name: "Grand final reset", slots: [{ ...completedFinal, id: "reset", homeScore: 0, awayScore: 2, winnerTeamId: "away" }],
    }]).match(/score 2, champion/g)).toHaveLength(1);
  });
});
