import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PlayerPool } from "./player-pool";

let params = new URLSearchParams();
vi.mock("next/navigation", () => ({ useSearchParams: () => params }));

function directory(query = "", count = 30, over: { showContact?: boolean; discord?: boolean } = {}) {
  params = new URLSearchParams(query);
  const players = Array.from({ length: count }, (_, i) => ({
    userId: `user${i}`, name: `Participant ${i}`, avatar: null, mmr: 4000 - i,
    rankTier: null, roles: "1,2", favoriteHeroes: "", captainNote: "",
    wantsCaptain: false, drafted: false, accountId: null,
    discordName: over.discord ? `handle_${i}` : "",
    discordVerified: false,
  }));
  return renderToStaticMarkup(createElement(PlayerPool, {
    seasonId: "test", players, showDraftStatus: false, now: 0, listTitle: "Players",
    showContact: over.showContact,
  }));
}

describe("player directory first response", () => {
  it("keeps the full roster reachable before loading the offscreen scouting controls", () => {
    const html = directory();
    expect(html.match(/id="pool-row-user/g)).toHaveLength(30);
    expect(html).toContain('href="/players/user29"');
    expect(html).toContain("3971 MMR");
    expect(html).toContain("Follow Participant 0");
    expect(html).not.toContain("Follow Participant 29");
  });

  it("puts every Discord name on its closed row, and nothing where there is none", () => {
    const html = directory("", 30, { showContact: true, discord: true });
    expect(html).not.toContain("data-pool-card");
    // The light rows past the first screen carry it too, so nothing jumps.
    expect(html.match(/data-pool-discord/g)).toHaveLength(30);
    expect(html).toContain("handle_0");
    expect(html).toContain("handle_29");
    expect(html).toContain("Search players, Discord names or heroes");
    const hidden = directory();
    expect(hidden).not.toContain("data-pool-discord");
    expect(hidden).toContain("Search players or heroes");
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
    expect(html).toContain("Follow Participant 29");
    expect(html).toContain("data-pool-card");
  });
});
