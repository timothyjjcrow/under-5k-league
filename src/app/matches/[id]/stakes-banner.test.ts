import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { sourceFile } from "../../../../test/support/source-files";
import { StakesBanner } from "./stakes-banner";

type Props = Parameters<typeof StakesBanner>[0];
type Row = Props["seasonMatches"][number];

let seq = 0;
function fixture(home: string, away: string, week: number, extra: Partial<Row> = {}): Row {
  seq += 1;
  return {
    id: `m${seq}`,
    homeTeamId: home,
    awayTeamId: away,
    status: "COMPLETED",
    phase: "REGULAR",
    bestOf: 2,
    week,
    scheduledAt: null,
    homeScore: 0,
    awayScore: 0,
    winnerTeamId: null,
    ...extra,
  };
}
const won = (home: string, away: string, week: number) =>
  fixture(home, away, week, { homeScore: 2, winnerTeamId: home });
const drew = (home: string, away: string, week: number) =>
  fixture(home, away, week, { homeScore: 1, awayScore: 1 });

/**
 * Six teams, two groups of three, four playoff places. a1 has won Group A;
 * every Group B series was drawn (2 points each); a2 v a3 is tonight.
 */
function season() {
  const tonight = fixture("a2", "a3", 3, { status: "SCHEDULED" });
  return {
    tonight,
    matches: [
      won("a1", "a2", 1),
      won("a1", "a3", 2),
      drew("b1", "b2", 1),
      drew("b1", "b3", 2),
      drew("b2", "b3", 3),
      tonight,
    ],
  };
}

function teams(groups: boolean) {
  return ["a1", "a2", "a3", "b1", "b2", "b3"].map((id) => ({
    id,
    name: `Team ${id}`,
    withdrawn: false,
    groupKey: groups ? id[0].toUpperCase() : null,
  }));
}

function banner(groups: boolean): string {
  const { tonight, matches } = season();
  const card = StakesBanner({
    teams: teams(groups),
    match: {
      id: tonight.id,
      seasonId: "season",
      phase: "REGULAR",
      scheduledAt: null,
      homeTeamId: "a2",
      awayTeamId: "a3",
      homeTeam: { name: "Team a2", logoUrl: null },
      awayTeam: { name: "Team a3", logoUrl: null },
      season: { status: "REGULAR_SEASON", formatConfig: null },
    },
    seasonMatches: matches,
    nowMs: Date.parse("2026-10-19T12:00:00Z"),
  });
  expect(card).not.toBeNull();
  return renderToStaticMarkup(card).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
}

describe("the match page's stakes card", () => {
  it("uses the preview's one read of the teams and their groups", () => {
    const preview = sourceFile("src/app/matches/[id]/match-preview.tsx").text;
    expect(preview.match(/prisma\.team\.findMany\(/g)).toHaveLength(1);
    expect(preview).toMatch(/prisma\.team\.findMany\(\{[^)]*groupKey: true/);
    expect(preview).toMatch(/<StakesBanner[^>]*teams=\{seasonTeams\}/);
    expect(sourceFile("src/app/matches/[id]/stakes-banner.tsx").text).not.toContain("prisma.");
  });

  it("judges tonight against the group's cut in a group season", () => {
    // Group A sends two: a draw leaves a2 and a3 level for its second place.
    const text = banner(true);
    expect(text).toContain("Win to qualify");
    expect(text).toContain("Draw Tiebreaker for a spot");
  });

  it("judges tonight against the league's cut for one table", () => {
    // Four of six go through: a draw leaves both below Group B's three.
    const text = banner(false);
    expect(text).toContain("Win to qualify");
    expect(text).toContain("Draw Out");
    expect(text).not.toContain("Tiebreaker for a spot");
  });

  it("is one line once neither side's place can change", () => {
    // Everyone else is done: a1 and a2 qualified and the last series is theirs.
    const last = fixture("a1", "a2", 3, { status: "SCHEDULED" });
    const matches = [
      won("a1", "a3", 1), won("a2", "a3", 2), won("a1", "a3", 2), won("a2", "a3", 1), last,
    ];
    const line = StakesBanner({
      teams: ["a1", "a2", "a3"].map((id) => ({
        id, name: `Team ${id}`, withdrawn: false, groupKey: null,
      })),
      match: {
        id: last.id, seasonId: "season", phase: "REGULAR", scheduledAt: null,
        homeTeamId: "a1", awayTeamId: "a2",
        homeTeam: { name: "Team a1", logoUrl: null },
        awayTeam: { name: "Team a2", logoUrl: null },
        season: { status: "REGULAR_SEASON", formatConfig: null },
      },
      seasonMatches: matches,
      nowMs: Date.parse("2026-10-19T12:00:00Z"),
    });
    const html = renderToStaticMarkup(line);
    expect(html).toContain("Playoffs already settled:");
    expect(html.match(/Qualified for playoffs/g)).toHaveLength(2);
    expect(html).not.toContain("What each possible result means");
  });
});
