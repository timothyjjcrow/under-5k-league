import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { gradeGame } from "@/lib/player-grades";
import { RecentResult } from "./recent-result";

const lobby = {
  id: "recent", winnerTeam: 1, radiantTeam: 1, dotaMatchId: "1234",
  durationSecs: 2500, radiantScore: 42, direScore: 31, createdAt: new Date(0),
};
const box = Array.from({ length: 10 }, (_, i) => ({
  userId: "user" + i, name: "Player " + i, team: i < 5 ? 1 : 2, isRadiant: i < 5,
  heroId: i + 1, kills: 12 - i, deaths: 3 + i % 4, assists: 14 + i,
  netWorth: 24000 - i * 1300, gpm: 680 - i * 25, lastHits: 340 - i * 20,
}));
const grades = gradeGame(box, {
  radiantWin: true, durationSecs: lobby.durationSecs, mmrByUser: new Map(), baseline: [],
});

function render(initiallyOpen: boolean) {
  return renderToStaticMarkup(createElement(RecentResult, {
    initiallyOpen, summary: "Radiant victory", lobby, avatarMap: new Map(),
    players: box.map((line, i) => ({ ...line, grade: grades[i] })),
  }));
}

describe("recent 5v5 results", () => {
  it("renders the newest box, grades and result anchor before hydration", () => {
    const html = render(true);
    expect(html).toMatch(/<details[^>]*id="result-recent"[^>]*open/);
    expect(html).toContain("Radiant victory");
    expect(html.match(/How this grade was made/g)).toHaveLength(10);
    expect(html).toContain("Player 9");
    expect(html).toContain("Full match on OpenDota");
  });

  it("keeps older summaries and links to the matching archive game without rendering hidden rows", () => {
    const html = render(false);
    expect(html).toMatch(/<details id="result-recent"[^>]*>/);
    expect(html).not.toMatch(/<details[^>]*open/);
    expect(html).toContain("Radiant victory");
    expect(html).toContain('href="/inhouse/history?game=recent#result-recent"');
    expect(html).not.toContain("How this grade was made");
    expect(html).not.toContain("Player 9");
  });
});
