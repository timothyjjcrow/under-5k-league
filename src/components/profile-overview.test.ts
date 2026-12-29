import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// The inhouse card's module reads the database; these profiles never show it.
vi.mock("@/lib/prisma", () => ({ prisma: {} }));

import { summarizePlayerGames } from "@/lib/player-stats";
import { ProfileForm } from "./profile-overview";

type Team = NonNullable<Parameters<typeof ProfileForm>[0]["team"]>;

const none = summarizePlayerGames([]);

/** The header card's form figures for a drafted player whose team has played. */
function overview(team: Team): string {
  return renderToStaticMarkup(
    createElement(ProfileForm, {
      hasSeasonGames: true,
      seasonSummary: none,
      careerSummary: none,
      streakLabel: undefined,
      team,
    }),
  )
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");
}

const row = { wins: 2, draws: 0, losses: 1, points: 6 };

it("separates this season's hero pool from career breadth for an undrafted player", () => {
  const game = { isRadiant: true, radiantWin: true, kills: 2, deaths: 1, assists: 4, heroId: 1 };
  const html = renderToStaticMarkup(
    createElement(ProfileForm, {
      hasSeasonGames: true,
      seasonSummary: summarizePlayerGames([game]),
      careerSummary: summarizePlayerGames([game, { ...game, heroId: 7 }]),
      streakLabel: undefined,
      team: null,
    }),
  );
  expect(html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")).toContain(
    "Hero pool 1 this season · 2 career",
  );
});

describe("the profile's team rank tile", () => {
  it("names the group in a group season, so #2 is the group's place", () => {
    const text = overview({ rank: 2, groupKey: "A", row, playoffTile: null });
    expect(text).toContain("Group A rank #2 2W 0D 1L · 6 pts");
    expect(text).not.toContain("Team rank");
  });

  it("keeps one table's tile as it was", () => {
    const text = overview({ rank: 2, groupKey: null, row, playoffTile: null });
    expect(text).toContain("Team rank #2 2W 0D 1L · 6 pts");
    expect(text).not.toContain("Group");
  });
});
