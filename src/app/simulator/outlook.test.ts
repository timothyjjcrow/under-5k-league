import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { projectPlayoffField } from "@/lib/playoff-field";
import type { SimMatch, SimTeam } from "@/lib/simulator";
import { seasonScenarioReport } from "@/lib/stakes";
import { SimOutlook } from "./outlook";

function rosters(groupKey: string | null = null): SimTeam[] {
  return Array.from({ length: 5 }, (_, index) => {
    const id = (groupKey ?? "") + (index + 1);
    return { id, name: "Team " + id, logoUrl: null, withdrawn: false, groupKey };
  });
}

// The fifth team is below the cut. A draw for fourth vs fifth ties them.
function ladder(teams: SimTeam[]): SimMatch[] {
  return teams.flatMap((home, i) => teams.slice(i + 1).map((away) => ({
    id: home.id + "-" + away.id,
    homeTeamId: home.id, awayTeamId: away.id, homeScore: 2, awayScore: 0,
    winnerTeamId: home.id, status: "COMPLETED", week: i + 1, bestOf: 2,
    phase: "REGULAR", scheduledAt: null,
  })));
}
const open = { homeScore: 0, awayScore: 0, winnerTeamId: null, status: "SCHEDULED" };

function render(teams: SimTeam[], matches: SimMatch[], focus: string | null, original = matches) {
  const season = { formatConfig: null };
  const field = projectPlayoffField(teams, matches, season);
  const baseline = projectPlayoffField(teams, original, season);
  const report = seasonScenarioReport(field.eligibleStandings, matches, field.eligibleTeamIds.length, field);
  const html = renderToStaticMarkup(createElement(SimOutlook, {
    field, baseline, report, teams, focus, matches, teamHref: (id) => "/simulator?team=" + id,
  }));
  const row = (id: string) => html.split('data-sim-team="' + id + '"')[1].split("</tr>")[0];
  return { html, row, card: html.split("</article>")[0] };
}

describe("simulated playoff outlook", () => {
  const teams = rosters();
  const fixtures = ladder(teams);

  it("shows the change from official results without changing other teams", () => {
    const result = render(teams, fixtures, "4", fixtures.map((m) => m.id === "4-5" ? { ...m, ...open } : m));
    expect(result.card).toContain("Qualified for playoffs");
    expect(result.row("4")).toContain('aria-current="true"');
    expect(result.row("4")).toContain('data-sim-points="3"');
    expect(result.row("4")).toContain("+3");
    expect(result.row("4")).toContain("data-sim-seed");
    expect(result.row("5")).toContain('href="/simulator?team=5"');
    expect(result.row("5")).toContain("Eliminated");
    expect(result.row("5")).not.toContain('aria-current="true"');
  });

  it("limits the next-series paths to possible scores, including a live lead", () => {
    const upcoming = fixtures.map((m) => m.id === "4-5" ? { ...m, ...open } : m);
    const { card } = render(teams, upcoming, "4");
    expect(card).toContain("Team 5");
    expect(card).toContain(">Win</dt>");
    expect(card).toContain(">Draw</dt>");
    expect(card).toContain(">Loss</dt>");
    expect(card).toContain("3 possible score combinations");
    expect(card).toContain("Tiebreaker for a spot");
    const live = upcoming.map((m) => m.id === "4-5" ? { ...m, status: "LIVE", homeScore: 1 } : m);
    const result = render(teams, live, "4");
    expect(result.card).toContain("2 possible score combinations");
    expect(result.card).not.toContain(">Loss</dt>");
  });

  it("never awards a tied playoff spot to the first ID in the table", () => {
    const tied = fixtures.map((m) => m.id === "4-5"
      ? { ...m, homeScore: 1, awayScore: 1, winnerTeamId: null } : m);
    const { card, row } = render(teams, tied, "5");
    expect(card).toContain("Playoff spot decided by tiebreaker");
    expect(card).toContain("Team 4, Team 5");
    for (const id of ["4", "5"]) {
      expect(row(id)).toContain(">Tied</td>");
      expect(row(id)).not.toContain("Qualified");
      expect(row(id)).not.toContain("Eliminated");
      expect(row(id)).not.toContain("border-b-accent");
    }
  });

  it("withholds seeds and verdicts for tiebreakers on a stale draw", () => {
    const stale = { ...fixtures[0], id: "stale", phase: "TIEBREAKER", bracketSlot: "unknown" };
    const { card, row } = render(teams, [...fixtures, stale], "1");
    expect(card).toContain("tiebreaker results need review");
    expect(row("1")).not.toContain("Qualified");
    expect(row("1")).toMatch(/data-sim-seed[^>]*>–<\/td>/);
    expect(row("5")).not.toContain("Eliminated");
  });

  it("shows conservative bounds for a large field and waits to assign first-night seeds", () => {
    const { card, row } = render(teams, fixtures.map((m) => ({ ...m, ...open })), "2");
    expect(card).toContain("Rank bounds");
    expect(card).toContain("points alone");
    expect(card).not.toContain("possible score combinations");
    expect(row("2")).toMatch(/data-sim-seed[^>]*>–<\/td>/);
  });

  it("reports distinct cuts and seeds for each group, and no projection for a withdrawn team", () => {
    const a = rosters("A"), b = rosters("B");
    a[0].withdrawn = true;
    const all = [...a, ...b];
    const games = [...ladder(a), ...ladder(b)];
    const { html, row, card } = render(all, games, "A1");
    expect(card).toContain("Withdrawn");
    expect(card).not.toContain("Eliminated");
    expect(html).toContain("Projected Group A standings");
    expect(html).toContain("Projected Group B standings");
    expect(row("A2")).toContain(">A1</td>");
    expect(row("B1")).toContain(">B1</td>");
    expect(row("B5")).toContain("Eliminated");
    expect(render(all, games, null).html).not.toContain("data-sim-focus");
  });
});
