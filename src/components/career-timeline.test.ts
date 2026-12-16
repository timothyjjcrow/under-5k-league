import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { careerSales, type CareerData, type CareerGame } from "@/lib/career-data";
import { profileGameRows } from "@/lib/profile-games";
import type { ProfileSeasonRow } from "@/lib/profile-seasons";
import { CareerTimeline } from "./career-timeline";

vi.mock("@/lib/prisma", () => ({ prisma: {} }));

function team(seasonId: string, teamId: string, options: Partial<ProfileSeasonRow> = {}): ProfileSeasonRow {
  return {
    key: seasonId + teamId, seasonId, seasonName: "Season " + seasonId,
    teamId, teamName: "Team " + teamId, champion: false, role: null, games: 0, series: null,
    stoodIn: 0, ...options,
  };
}

function game(id: string, seasonId: string, won: boolean): CareerGame {
  const players = Array.from({ length: 10 }, (_, index) => ({
    isRadiant: index < 5, heroId: index + 1, kills: 2, assists: 3, deaths: 1,
    userId: index === 0 ? "me" : "unrelated-user-" + index,
    personaname: "private-alias", ratingSnapshot: 1234567, gpm: 431,
  }));
  return {
    id, matchId: id, dotaMatchId: id, players: JSON.stringify(players), fetchedAt: new Date(0),
    durationSecs: 2000, startTime: 1, radiantWin: won, radiantScore: 20, direScore: 17,
    radiantTeamId: null, direTeamId: null, winnerTeamId: null,
    match: {
      seasonId, season: { name: "Season " + seasonId, createdAt: new Date(0) },
      homeTeam: { id: "a", name: "A", logoUrl: null }, awayTeam: { id: "b", name: "B", logoUrl: null },
      week: 1, phase: "REGULAR", status: "COMPLETED",
    },
  };
}

function render(seasonRows: ProfileSeasonRow[], games: CareerGame[] = [], selected: string | null = null,
  sales: CareerData["draftSales"] = careerSales([], seasonRows)) {
  const data: CareerData = {
    player: { id: "me", name: "Player", avatarUrl: null }, teamLogos: new Map(), seasonRows,
    games: profileGameRows("me", games), draftSales: sales,
  };
  return renderToStaticMarkup(createElement(CareerTimeline, { data, selected }));
}

describe("CareerTimeline", () => {
  it("links each season once, keeps multi-team records and counts games across teams", () => {
    const html = render([
      team("s2", "a", { games: 1, role: { kind: "drafted", price: 13 }, champion: true }),
      team("s2", "b", { games: 1, stoodIn: 2 }),
      team("s1", "c", { games: 1, role: { kind: "free-agent" } }),
    ], [game("3", "s2", true), game("2", "s2", false), game("1", "s1", false)], "s2");
    expect(html.match(/data-career-season="s2"/g)).toHaveLength(1);
    expect(html.indexOf('data-career-season="s2"')).toBeLessThan(html.indexOf('data-career-season="s1"'));
    expect(html).toContain("2 seasons · 1 title · Highest draft price $13");
    expect(html).toContain('href="/players/me/career?season=s2"');
    expect(html).toContain('aria-current="page"');
    expect(html).toContain('href="/players/me/career"');
    expect(html).toContain("Champion");
    expect(html).toContain("Stood in for 2 matches");
    expect(html).toContain("Free agent");
    expect(html).toContain("Drafted for $13");
    expect(html).toContain("1W 1L");
    expect(html).toContain(">50%</span>");
    expect(html).toContain(">0%</span>");
    expect(html).toContain("+50 points vs Season s1");
    expect(html).toContain('data-career-metric="price"');
    expect(html).toContain('data-career-metric="kda"');
    expect(html).toContain('data-career-metric="gpm"');
    expect(html).not.toContain('data-career-metric="xpm"');
    for (const id of ["a", "b", "c"]) expect(html).toContain('href="/teams/' + id + '"');
  });

  it("compares the next available earlier score when the middle season is roster-only", () => {
    const html = render([
      team("recent", "a"), team("roster", "b"), team("prior", "c"),
    ], [game("2", "recent", true), game("1", "prior", false)]);
    expect(html).toContain("Win rate unavailable");
    expect(html).toContain("+100 points vs Season prior");
    expect(html).not.toContain("vs Season roster");
  });

  it("keeps a drafted captain's real sale and its season, excluding undone bids", () => {
    const rows = [
      team("old", "a", { role: { kind: "captain" } }),
      team("new", "b", { role: { kind: "captain" } }),
    ];
    const sales = careerSales([
      { seasonId: "old", teamId: "a", endReason: null, acquisitionKind: "AUCTION", price: 0 },
      { seasonId: "new", teamId: "b", endReason: "DRAFT_UNDO", acquisitionKind: "AUCTION", price: 90 },
      { seasonId: "new", teamId: "b", endReason: null, acquisitionKind: "CAPTAIN_DESIGNATION", price: 0 },
    ], rows);
    const html = render(rows, [], null, sales);
    expect(html).toContain("Captain · Drafted for $0");
    expect(html).toContain("No draft price recorded");
    expect(html).toContain("No games recorded");
    expect(html).not.toContain("vs Season");
    expect(html).not.toContain("$90");
    expect(html).not.toContain("NaN");
    expect(html).not.toContain("0W 0L");
    expect(html).not.toContain("data-career-all");
  });

  it("compares draft price against the highest recorded price while preserving every team", () => {
    const html = render([
      team("s2", "a", { role: { kind: "drafted", price: 16 } }),
      team("s2", "b", { role: { kind: "drafted", price: 4 } }),
      team("s1", "c", { role: { kind: "drafted", price: 8 } }),
    ]);
    expect(html).toContain("Drafted for $4");
    expect(html).toContain("Highest draft price $16");
    expect(html).toContain("+$8 vs Season s1");
    expect(html).toContain("width:100%");
    expect(html).toContain("width:50%");
    expect(html).not.toContain("width:25%");
  });

  it("retains teamless games without exposing raw game or other player data", () => {
    const html = render([], [game("1", "old", true)]);
    expect(html).toContain('href="/players/me/career?season=old"');
    expect(html).toContain('href="/meta/anti-mage?season=old"');
    expect(html).toContain("1W 0L");
    expect(html).not.toContain("/teams/");
    expect(html).not.toMatch(/private-alias|unrelated-user|1234567/);
  });

  it("leaves a historical team without a current URL unlinked and hides an empty timeline", () => {
    const html = render([team("s", "Historical", { teamId: null })]);
    expect(html).toContain("Team Historical");
    expect(html).not.toContain("/teams/");
    expect(html).not.toContain("data-career-metric");
    expect(render([])).toBe("");
  });
});
