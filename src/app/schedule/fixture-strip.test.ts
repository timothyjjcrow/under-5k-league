import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { MatchView, WeekView } from "@/components/schedule-weeks";
import { FixtureStrip } from "./fixture-strip";

const kickoff = Date.parse("2026-11-07T20:00:00Z");
const series = (id: string, extra: Partial<MatchView> = {}): MatchView => ({
  id,
  homeTeamId: id, awayTeamId: `${id}-away`,
  homeName: `Home ${id}`, awayName: `Away ${id}`,
  homeScore: 0, awayScore: 0, homeWin: false, awayWin: false,
  done: false, live: false, forfeit: false, standins: [],
  whenTs: kickoff, whenFull: "Nov 7, 8 PM UTC", whenShort: null, whenDate: null,
  isFinalPhase: false, reschedulePending: null,
  ...extra,
});
function show(matches: MatchView[], viewerTeamId?: string, skipMatchId?: string, overdueIds?: string[]) {
  const week: WeekView = {
    week: 3, matches, isCurrent: true, isOverdue: false, byes: [],
    completed: matches.filter((m) => m.done).length, total: matches.length,
  };
  return renderToStaticMarkup(createElement(FixtureStrip, {
    weeks: [week], viewerTeamId, nowMs: kickoff - 1, skipMatchId, overdueIds,
  }));
}

describe("regular season featured matches", () => {
  it("shows a live score first and links straight to live games", () => {
    const html = show([series("next"), series("live", { live: true, homeScore: 1 })]);
    expect(html).toContain('aria-label="Home live 1–0 Away live, Live"');
    expect(html).toContain("/schedule?week=live&amp;team=all#fixtures");
    expect(html).not.toContain("/matches/next");
  });

  it("features one kickoff, leading with the reader's team", () => {
    const html = show([
      series("later", { whenTs: kickoff + 1 }), series("one"), series("mine"),
      series("old", { unfinished: true, whenTs: kickoff - 1000 }),
    ], "mine-away");
    expect(html).toContain("Nov 7, 8 PM UTC");
    expect(html).toContain("/schedule?week=3&amp;team=all#fixtures");
    expect(html).toMatch(/\/matches\/mine.*\/matches\/one/);
    expect(html).not.toContain("/matches/later");
    expect(html).not.toContain("/matches/old");
  });

  it("skips the series the check-in card right below already shows", () => {
    const html = show([series("one"), series("mine")], "mine-away", "mine");
    expect(html).toContain("/matches/one");
    expect(html).not.toContain("/matches/mine");
  });

  it("leaves late results to the notice that lists them all", () => {
    const late = [series("a", { awaitingResult: true }), series("b", { awaitingResult: true })];
    expect(show(late, undefined, undefined, ["a", "b"])).toBe("");
    // One the notice doesn't list, or a coming kickoff, keeps the strip.
    expect(show(late, undefined, undefined, ["a"])).toContain("Pending");
    expect(show([...late, series("next")], undefined, undefined, ["a", "b"])).toContain("Next up");
  });

  it("distinguishes an unfinished series, a ruled result and an empty week", () => {
    const html = show([series("old", { unfinished: true, homeScore: 1 })]);
    expect(html).toContain("Unfinished");
    expect(html).toContain("/schedule?week=open&amp;team=all#fixtures");
    expect(html).not.toContain("Live now");
    const results = show([series("ruled", { done: true, forfeit: true, awayScore: 2 })]);
    expect(results).toContain("Forfeit");
    expect(results).toContain("/schedule?week=results&amp;team=all#fixtures");
    expect(show([])).toBe("");
  });
});
