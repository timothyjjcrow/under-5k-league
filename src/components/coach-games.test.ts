import { createElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { CoachGame, CoachReplay } from "@/lib/coach-types";
import { CoachGames } from "./coach-games";

const replay: CoachReplay = {
  lastHits10: 36, gold10: 3741, laneEfficiency: 46.5, deaths10: 0,
  observerWards: 3, sentryWards: 2, dewards: 0, stacks: 1, stuns: 14.8,
  deadSeconds: 103, firstWard: -27, firstBoots: 182,
  firstUtility: { key: "force_staff", seconds: 966 },
};
const game: CoachGame = {
  id: "first", matchId: "series 1", dotaMatchId: "8123456789",
  startTime: 1_775_564_000, durationSecs: 2195, userId: "private-player",
  heroId: 2, won: true, position: 3, positionSource: "played", mmr: 3869,
  kills: 10, deaths: 2, assists: 6, teamKills: 20, gpm: 550, xpm: 563, lastHits: 197,
  heroDamage: 27123, towerDamage: 3899, replay,
};

function render(games: CoachGame[], refresh: (game: CoachGame) => ReactNode = () => "Check again") {
  return renderToStaticMarkup(createElement(CoachGames, { games, refresh }));
}

describe("private game review", () => {
  it("shows results, links to the exact box score and keeps private fields out of client markup", () => {
    const html = render([{ ...game, id: "a/b" }]);
    expect(html).toContain('id="coach-game-a/b"');
    expect(html).toContain("Axe");
    expect(html).toContain("Win");
    expect(html).toContain("36:35");
    expect(html).toContain("Played · Pos 3 Offlane");
    expect(html).toContain("80%");
    expect(html).toContain('href="/matches/series%201#game-a%2Fb"');
    expect(html).toContain('href="https://www.opendota.com/matches/8123456789"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).not.toContain("private-player");
    expect(html).not.toContain("3869");
    expect(html).not.toContain("Check again");
  });

  it("distinguishes sparse data from real zeroes and orders timings on the Dota clock", () => {
    const html = render([{ ...game, replay: {
      ...replay, observerWards: null, lastHits10: null, firstWard: 222, firstBoots: -3,
    } }]);
    expect(html).toContain("data-coach-replay");
    expect(html).toContain("46.5%");
    expect(html).toContain("14.8 s");
    expect(html).toContain("1:43");
    expect(html).toContain("3,741");
    expect(html).toMatch(/Observers destroyed<\/dt><dd[^>]*>0</);
    expect(html).not.toContain("Observers placed");
    expect(html).not.toContain("Last hits at 10");
    expect(html).toMatch(/−0:03.*Boots of Speed.*3:42.*First observer placed.*16:06.*Force Staff/);
  });

  it("offers refresh only for eligible missing replays and does not guess roles or dates", () => {
    const refreshed: string[] = [];
    const html = render([game, {
      ...game, id: "eligible", replay: null, teamKills: null,
    }, {
      ...game, id: "old", dotaMatchId: "bad/ID", replay: null, position: null,
      positionSource: null, teamKills: null, heroId: 9999, won: false, startTime: 0,
    }], row => { refreshed.push(row.id); return "Refresh"; });
    expect(refreshed).toEqual(["eligible"]);
    expect(html).toContain("invalid match ID or duration");
    expect(html).toContain("1 of 3 with replay stats");
    expect(html).toContain("Position unknown");
    expect(html).toContain("Hero 9999");
    expect(html).toContain("Loss");
    expect(html).toContain("Date unknown");
    expect(html).toContain("No replay stats saved");
    expect(html).not.toContain("bad/ID");
    expect(html.match(/Kill participation/g)).toHaveLength(1);
  });

  it("shows the source of fallback positions and presents the latest game first", () => {
    const games: CoachGame[] = [
      { ...game, positionSource: "planned" },
      { ...game, positionSource: "signup", startTime: game.startTime + 10, id: "later" },
    ];
    const html = render(games);
    expect(html).toContain("Lineup · Pos 3 Offlane");
    expect(html).toContain("Signup · Pos 3 Offlane");
    expect(html.indexOf('data-coach-game="later"')).toBeLessThan(html.indexOf('data-coach-game="first"'));
    expect(games[0].id).toBe("first");
  });

  it("caps long histories and keeps an empty selection readable", () => {
    const html = render(Array.from({ length: 51 }, (_, i) => ({
      ...game, id: "game-" + i, startTime: game.startTime + i, replay: null,
    })));
    expect(html.match(/data-coach-game=/g)).toHaveLength(50);
    expect(html).not.toContain('data-coach-game="game-0"');
    expect(render([])).toContain("No league games in this selection.");
  });
});
