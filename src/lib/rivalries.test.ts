import { describe, expect, it } from "vitest";
import type { CareerGame } from "./career-data";
import { profileGameRows } from "./profile-games";
import { comparePath, rivalDetail, rivalHeroes, rivalPath, rivalPeers, sharedGameCounts, sharedRecord } from "./rivalries";

function fixture(id: string, matchId: string, phase: string, together: boolean, won: boolean, seasonId = "s1") {
  const players = Array.from({ length: 10 }, (_, i) => ({
    userId: i === 0 ? "a" : i === (together ? 1 : 5) ? "b" : i === 2 ? "missing" : null,
    heroId: i + 1, isRadiant: i < 5, kills: 0, deaths: 0, assists: 0,
  }));
  return {
    id, matchId, radiantWin: won, players: JSON.stringify(players),
    match: { phase, week: 1, seasonId, season: { name: seasonId } },
  } as CareerGame;
}

const fixtures = [
  fixture("5", "m3", "FINAL", false, true, "s2"),
  fixture("4", "m2", "PLAYOFF", false, true),
  fixture("3", "m2", "PLAYOFF", false, false),
  fixture("2", "m1", "TIEBREAKER", true, false),
  fixture("1", "m0", "REGULAR", true, true),
];
const people = new Map(["a", "b"].map(id => [id, { id, name: id, avatar: null }]));
const games = profileGameRows("a", fixtures);
const peers = rivalPeers(games, people);

describe("player relationships", () => {
  it("counts rematches as separate series, including finals, and preserves both sides and the season count", () => {
    expect(peers).toEqual([{
      ...people.get("b"),
      with: { games: 2, wins: 1, series: 2, seasons: 1, playoffs: 0, playoffSeries: 0 },
      against: { games: 3, wins: 2, series: 2, seasons: 2, playoffs: 3, playoffSeries: 2 },
    }]);
    const reverse = rivalPeers(profileGameRows("b", fixtures), people)[0];
    expect(reverse.with).toEqual(peers[0].with);
    expect(reverse.against).toEqual({ ...peers[0].against, wins: 1 });
    expect(rivalPeers(games.slice(0, 1), people)[0].against).toMatchObject({ games: 1, wins: 1, playoffSeries: 1 });
  });

  it("only uses the peer's actual heroes in shared games and counts unmapped opposing picks in the full list", () => {
    const detail = rivalDetail(games, peers[0]);
    expect(detail.meetings.map(m => m.gameId)).toEqual(["5", "4", "3", "2", "1"]);
    expect(detail.meetings[0]).toMatchObject({ playoffs: true, season: "s2", theirs: 6, mine: 1,
      stage: "Grand final", mineKda: "0/0/0", theirsKda: "0/0/0" });
    expect(detail.meetings[3].stage).toBe("Tiebreaker");
    expect(detail.alliedHeroes).toEqual([{ heroId: 2, games: 2, wins: 1 }]);
    expect(detail.enemyHeroes).toEqual([{ heroId: 6, games: 3, wins: 2 }]);
    expect(rivalHeroes(games)).toEqual([6, 7, 8, 9, 10].map(heroId => ({ heroId, games: 5, wins: 3 })));
    expect(rivalPeers(games, new Map())).toEqual([]);
    expect(rivalPeers([], people)).toEqual([]);
  });

  it("retains a known pair across a season gap but never treats self or a stranger as a peer", () => {
    const counts = sharedGameCounts(games, "b");
    expect(counts).toEqual(new Map([["s2", 1], ["s1", 4]]));
    expect(counts.has("another")).toBe(false);
    expect(sharedGameCounts(games, "a").size).toBe(0);
    expect(sharedGameCounts(games, "unknown").size).toBe(0);
  });

  it("scopes the shared link and leaves the existing comparison all-time", () => {
    expect(rivalPath("a")).toBe("/players/a/rivals");
    expect(rivalPath("a", "s 1", "b")).toBe("/players/a/rivals?season=s+1&peer=b");
    expect(rivalPath("b", undefined, "a")).toBe("/players/b/rivals?peer=a");
    expect(rivalPath("b", "s 1", "a", "against")).toBe("/players/b/rivals?season=s+1&peer=a&side=against");
    expect(rivalPath("b", "s 1", null, "against")).toBe("/players/b/rivals?season=s+1");
    expect(comparePath("a", "b")).toBe("/players/compare?a=a&b=b");
  });

  it("tells the viewer their own record with and against the player on the page", () => {
    // Player a's page, seen by b: two games on a's side (one won), three
    // against, where a's win is b's loss.
    expect(sharedRecord(games, "b")).toEqual({ with: { wins: 1, losses: 1 }, against: { wins: 1, losses: 2 } });
    expect(sharedRecord(games, "a")).toBeNull();
    expect(sharedRecord(games, "stranger")).toBeNull();
  });
});
