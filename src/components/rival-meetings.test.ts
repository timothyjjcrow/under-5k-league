import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { RivalDetail, RivalIdentity, RivalMeeting, RivalSide } from "@/lib/rivalries";
import { RivalMeetings } from "./rival-meetings";

const player: RivalIdentity = { id: "a", name: "Anna", avatar: null };
const missing: RivalSide = { games: 0, wins: 0, seasons: 0, series: 0, playoffs: 0, playoffSeries: 0 };
const meeting = (index: number): RivalMeeting => ({
  gameId: "game" + index, matchId: "series" + index, season: "Season " + index, stage: "Week 2",
  playoffs: false, won: true, together: false, mine: 14, theirs: 2, mineKda: "1/2/3", theirsKda: "4/5/6",
});
const one: RivalDetail = {
  peer: { id: "b", name: "Bo", avatar: null, with: missing,
    against: { ...missing, games: 1, series: 1, seasons: 1, wins: 1 } },
  meetings: [meeting(1)],
  alliedHeroes: [],
  enemyHeroes: [{ heroId: 2, games: 1, wins: 1 }],
};
function render(detail = one, seasonId: string | null = null) {
  return renderToStaticMarkup(createElement(RivalMeetings, { player, detail, seasonId }));
}

describe("RivalMeetings", () => {
  it("scopes a swap to the same season, keeps career comparison global and links both players", () => {
    const html = render(one, "s 1");
    expect(html).toContain('id="meetings"');
    expect(html).toContain('data-rival-detail="b"');
    expect(html).toContain('href="/players/a?season=s+1"');
    expect(html).toContain('href="/players/b?season=s+1"');
    expect(render()).toContain('href="/players/b"');
    expect(html).toContain('href="/players/b/rivals?season=s+1&amp;peer=a#meetings"');
    expect(html).toContain('href="/players/compare?a=a&amp;b=b"');
    expect(render()).toContain('href="/players/b/rivals?peer=a#meetings"');
  });

  it("shows the selected player's result and both picks on the original box score link", () => {
    const html = render();
    expect(html).toContain("Wins and losses from Anna’s side");
    expect(html).toContain("1 game · 1W 0L · Newest first");
    expect(html).toContain("As opponents · Bo on Axe · 1W 0L");
    expect(html).toContain("Season 1 · Week 2 · Anna on Pudge 1/2/3 K/D/A · vs Bo on Axe 4/5/6 K/D/A · Win · Box score");
    expect(html).toContain('href="/matches/series1#game-game1"');
    expect(html).not.toContain("As teammates");
    expect(html).not.toContain("Playoffs only");
    expect(html).not.toContain("Filter shared games");
  });

  it("separates sides, distinct playoff series and hero records even for one mixed pair", () => {
    const detail: RivalDetail = {
      peer: { ...one.peer, with: { ...missing, games: 1, series: 1, seasons: 1, wins: 1 },
        against: { games: 3, wins: 1, series: 2, seasons: 2, playoffs: 3, playoffSeries: 2 } },
      meetings: [
        { ...meeting(3), stage: "Grand final", playoffs: true, won: false },
        { ...meeting(2), stage: "Playoffs", playoffs: true, won: false },
        { ...meeting(2), stage: "Playoffs", gameId: "another", playoffs: true },
        { ...meeting(1), together: true },
      ],
      alliedHeroes: [{ heroId: 2, games: 1, wins: 1 }],
      enemyHeroes: [{ heroId: 2, games: 3, wins: 1 }],
    };
    const html = render(detail);
    expect(html).toContain("2 playoff series · 3 games");
    expect(html).toContain("As opponents · Bo on Axe · 1W 2L");
    expect(html).toContain("As teammates · Bo on Axe · 1W 0L");
    expect(html).toContain('data-rival-game-filter="against"');
    expect(html).toContain('data-rival-game-filter="with"');
    expect(html).toContain("Playoffs only");
    expect(html).toContain("4 games · 2W 2L");
    expect(html).toContain("Season 3 · Grand final · Anna on Pudge 1/2/3 K/D/A · vs Bo on Axe 4/5/6 K/D/A · Loss");
    expect(html).toContain("Anna on Pudge 1/2/3 K/D/A · with Bo on Axe 4/5/6 K/D/A · Win");
    expect(html.indexOf("game-game3")).toBeLessThan(html.indexOf("game-game1"));
    const scoped = renderToStaticMarkup(createElement(RivalMeetings, { player, detail, seasonId: null, initialSide: "with" }));
    expect(scoped).toContain("1 game · 1W 0L");
    expect(scoped).toContain("game-game1");
    expect(scoped).not.toContain("game-game3");
    expect(scoped).toContain('href="/players/b/rivals?peer=a&amp;side=with#meetings"');
  });

  it("keeps large histories compact without losing unknown heroes or leaking untrusted markup", () => {
    const heroes = [2, 1, 3, 4, 5, 6, 9999];
    const html = render({
      ...one,
      peer: { ...one.peer, name: "<script>", against: { ...one.peer.against, games: 7, wins: 7, seasons: 7, series: 7 } },
      meetings: heroes.toReversed().map((theirs, i) => ({ ...meeting(7 - i), theirs })),
      enemyHeroes: heroes.map(heroId => ({ heroId, wins: 1, games: 1 })),
    });
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt; on Hero 9999");
    expect(html).toContain("4 more heroes");
    expect(html.match(/data-rival-game="/g)).toHaveLength(6);
    expect(html).toContain("Show 1 more game");
    expect(html).not.toContain('href="/matches/series1#game-game1"');
  });

  it("omits the comparison when the pair has no games in scope", () => {
    expect(render({ ...one, meetings: [] })).toBe("");
  });
});
