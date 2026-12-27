import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PlayerPool } from "./player-pool";

let params = new URLSearchParams();
vi.mock("next/navigation", () => ({ useSearchParams: () => params }));

function directory(query = "", count = 30) {
  params = new URLSearchParams(query);
  const players = Array.from({ length: count }, (_, i) => ({
    userId: `user${i}`, name: `Participant ${i}`, avatar: null, mmr: 4000 - i,
    rankTier: null, roles: "1,2", favoriteHeroes: "", captainNote: "",
    wantsCaptain: false, drafted: false, accountId: null, discordName: "",
    discordVerified: false,
  }));
  return renderToStaticMarkup(createElement(PlayerPool, {
    seasonId: "test", players, showDraftStatus: false, now: 0, listTitle: "Players",
  }));
}

describe("player directory first response", () => {
  it("keeps the full roster reachable before loading the offscreen scouting controls", () => {
    const html = directory();
    expect(html.match(/id="pool-row-user/g)).toHaveLength(30);
    expect(html).toContain('href="/players/user29"');
    expect(html).toContain("3971 MMR");
    expect(html).toContain("Bookmark Participant 0");
    expect(html).not.toContain("Bookmark Participant 29");
  });

  it("folds a long pool to its first 30 rows, never hiding a linked card", () => {
    const rows = (html: string) => html.match(/id="pool-row-user/g)?.length;
    expect(rows(directory("", 40))).toBe(40);
    const long = directory("", 41);
    expect(rows(long)).toBe(30);
    expect(long).toContain("Show all 41 players");
    // Back from a profile, and a shared link to a card further down.
    expect(rows(directory("all=1", 41))).toBe(41);
    expect(rows(directory("scout=user35", 41))).toBe(41);
    expect(rows(directory("scout=user3", 41))).toBe(30);
  });

  it("always includes the scouting card opened by a shared link", () => {
    const html = directory("scout=user29");
    expect(html).toContain("Bookmark Participant 29");
    expect(html).toContain("data-pool-card");
  });
});
