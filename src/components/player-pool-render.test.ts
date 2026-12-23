import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { PlayerPool } from "./player-pool";

let params = new URLSearchParams();
vi.mock("next/navigation", () => ({ useSearchParams: () => params }));

function directory(query = "") {
  params = new URLSearchParams(query);
  const players = Array.from({ length: 30 }, (_, i) => ({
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

  it("always includes the scouting card opened by a shared link", () => {
    const html = directory("scout=user29");
    expect(html).toContain("Bookmark Participant 29");
    expect(html).toContain("data-pool-card");
  });
});
