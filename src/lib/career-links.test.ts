import { describe, expect, it } from "vitest";
import { sourceFile } from "../../test/support/source-files";
import { movedPlayerSections, playerTabs } from "./career-links";

describe("a player's tabs", () => {
  it("keeps the chosen season on every tab", () => {
    expect(playerTabs("p", "s 1").map((tab) => tab.href)).toEqual([
      "/players/p?season=s+1",
      "/players/p/games?season=s+1",
      "/players/p/heroes?season=s+1",
      "/players/p/career?season=s+1",
      "/players/p/rivals?season=s+1",
    ]);
    expect(playerTabs("p").every((tab) => !tab.href.includes("?"))).toBe(true);
  });

  it("sends links to the old one-page sections to the tab that holds them", () => {
    const moved = movedPlayerSections("p", "s");
    expect(moved["player-matches"]).toBe("/players/p/games?season=s#player-matches");
    expect(moved["player-scouting"]).toBe("/players/p/heroes?season=s#player-scouting");
    // Every target section really exists where the link now lands.
    const homes: Record<string, string> = {
      "player-matches": "src/components/profile-match-history.tsx",
      "player-performance": "src/components/profile-performance.tsx",
      "player-heroes": "src/components/profile-heroes-records.tsx",
      "player-scouting": "src/components/profile-pub-scouting.tsx",
      "career-timeline": "src/components/career-timeline.tsx",
      "career-achievements": "src/components/profile-career.tsx",
    };
    for (const target of Object.values(moved)) {
      const section = target.split("#")[1];
      if (section) expect(sourceFile(homes[section]).text).toContain(`id="${section}"`);
    }
    // Overview keeps these, so they must never be sent away.
    for (const kept of ["player-overview", "player-records", "player-highlights"]) {
      expect(moved).not.toHaveProperty(kept);
    }
  });
});
