import { describe, expect, it } from "vitest";
import type { CareerGame } from "./career-data";
import { careerBests, careerStats } from "./career-stats";
import { formatPlayTime } from "./play-time";
import { meetings } from "./compare";
import { profileGameRows } from "./profile-games";
import { compareRecordChronology, leagueRecords, toRecordGames } from "./records";

function game(
  id: string,
  { won = true, radiant = true, teammate = "ally", opponent = "rival",
    mine = {}, startTime = 1_700_000_000, seasonId = "s1" }: {
    won?: boolean;
    radiant?: boolean;
    teammate?: string | null;
    opponent?: string | null;
    mine?: Record<string, unknown>;
    startTime?: number;
    seasonId?: string;
  } = {},
): CareerGame {
  // Only three of ten lines are linked, like a partial identity import.
  const players = Array.from({ length: 10 }, (_, i) => ({
    heroId: 50 + i,
    isRadiant: i < 5 ? radiant : !radiant,
    kills: 0,
    deaths: 5,
    assists: 0,
    ...(i === 0 ? { userId: "me", heroId: 1, kills: 10, deaths: 3, assists: 6, ...mine } : {}),
    ...(i === 1 ? { userId: teammate } : {}),
    ...(i === 5 ? { userId: opponent } : {}),
  }));
  return {
    id,
    dotaMatchId: "dota-" + id,
    matchId: "series-" + id,
    match: {
      seasonId, phase: "REGULAR", status: "COMPLETED", week: 1,
      season: { name: seasonId, createdAt: new Date(0) },
      homeTeam: { id: "a", name: "Home", logoUrl: null },
      awayTeam: { id: "b", name: "Away", logoUrl: null },
    },
    startTime,
    fetchedAt: new Date(startTime * 1000),
    durationSecs: 2500,
    radiantWin: radiant === won,
    radiantTeamId: null,
    direTeamId: null,
    winnerTeamId: null,
    radiantScore: 32,
    direScore: 24,
    players: JSON.stringify(players),
  };
}

describe("careerStats", () => {
  it("leaves rates and the signature hero blank before the first appearance", () => {
    expect(careerStats([])).toEqual({
      games: 0, wins: 0, losses: 0, winRate: null, mvps: 0,
      kills: 0, deaths: 0, assists: 0, kda: null, heroes: 0,
      signature: null, gpm: null, xpm: null, gpmGames: 0, xpmGames: 0, longestWinStreak: 0,
      teammates: [], opponents: [],
      durationSecs: null, killParticipation: null, heroDamage: null,
      heroHealing: null, towerDamage: null, lastHits: null,
    });
    expect(careerBests("me", [])).toEqual([]);
  });

  it("counts complete game clocks and totals, including zero healing", () => {
    const mine = { heroDamage: 23005, towerDamage: 1900, lastHits: 201, heroHealing: 0 };
    const rows = profileGameRows("me", [
      game("a", { mine }), game("b", { mine: { ...mine, heroHealing: 3200 } }),
    ]);
    expect(careerStats(rows)).toMatchObject({
      durationSecs: 5000, heroDamage: 46010, towerDamage: 3800, lastHits: 402, heroHealing: 3200,
    });
    expect(formatPlayTime(5000)).toBe("1h 23m");
    expect(formatPlayTime(3900)).toBe("1h 05m");
    expect(formatPlayTime(3599)).toBe("59m");
    expect(formatPlayTime(10)).toBe("<1m");
    const legacy = game("c", { mine: { heroHealing: 0 } });
    legacy.durationSecs = 0;
    expect(careerStats([...rows, ...profileGameRows("me", [legacy])])).toMatchObject({
      durationSecs: null, heroDamage: null, heroHealing: 3200, towerDamage: null, lastHits: null,
    });
  });

  it("agrees with leaderboard participation on both sides including unlinked teammates", () => {
    const a = game("a", { mine: { kills: 3, assists: 2 } });
    const b = game("b", { radiant: false, mine: { kills: 1, assists: 0 } });
    const players = JSON.parse(a.players);
    players[3].kills = 6;
    a.players = JSON.stringify(players);
    const zero = game("c", { mine: { kills: 0, assists: 0 } });
    expect(careerStats(profileGameRows("me", [a, b, zero])).killParticipation).toBe(60);
    expect(careerStats(profileGameRows("me", [zero])).killParticipation).toBeNull();
  });

  it("uses profile rounding, honors missing samples and counts zero samples", () => {
    const rows = profileGameRows("me", [
      game("3", { mine: { heroId: 3, gpm: 460, xpm: 0 } }),
      game("2", { mine: { heroId: 3, gpm: "500", xpm: 751 }, radiant: false }),
      game("1", { won: false, mine: { gpm: 501 } }),
    ]);
    expect(careerStats(rows)).toMatchObject({
      games: 3, wins: 2, losses: 1, winRate: 67, mvps: 3,
      kills: 30, deaths: 9, assists: 18, kda: 5.3, heroes: 2,
      signature: { heroId: 3, games: 2, wins: 2 },
      gpm: 481, xpm: 376, gpmGames: 2, xpmGames: 2, longestWinStreak: 2,
    });
  });

  it("retains undated games in the record without guessing a streak from import order", () => {
    const rows = profileGameRows("me", [game("recent"), game("unknown", { startTime: 0 }), game("old")]);
    expect(careerStats(rows)).toMatchObject({ games: 3, wins: 3, longestWinStreak: null });
  });

  it("keeps a real zero win rate, handles no deaths and ignores unavailable economy", () => {
    const rows = profileGameRows("me", [game("a", { won: false, mine: { deaths: 0 } })]);
    expect(careerStats(rows)).toMatchObject({
      winRate: 0, longestWinStreak: 0, kda: 16, gpm: null, xpm: null,
    });
  });

  it("ranks the most used heroes by wins and then id, and keeps a past winning run", () => {
    const rows = profileGameRows("me", [
      game("5", { won: false, mine: { heroId: 1 } }),
      game("4", { mine: { heroId: 4 } }),
      game("3", { mine: { heroId: 2 } }),
      game("2", { mine: { heroId: 1 } }),
      game("1", { won: false, mine: { heroId: 2 } }),
    ]);
    expect(careerStats(rows)).toMatchObject({
      signature: { heroId: 1, games: 2, wins: 1 }, longestWinStreak: 3,
    });
    expect(careerStats(rows.slice(0, 3)).signature?.heroId).toBe(2);
  });

  it("tracks who actually shared a side, including a player who switched sides", () => {
    const rows = profileGameRows("me", [
      game("4", { opponent: "other" }),
      game("3", { won: false, radiant: false, opponent: "ally", teammate: "other" }),
      game("2", { radiant: false, won: false }),
      game("1", { teammate: null }),
    ]);
    const { teammates, opponents } = careerStats(rows);
    expect(teammates).toEqual([
      { userId: "ally", games: 2, wins: 1 },
      { userId: "other", games: 1, wins: 0 },
    ]);
    expect(opponents).toEqual([
      { userId: "rival", games: 2, wins: 1 },
      { userId: "ally", games: 1, wins: 0 },
      { userId: "other", games: 1, wins: 1 },
    ]);
    const comparison = meetings(rows.map(({ game, parsed }) => ({
      radiantWin: game.radiantWin, lines: parsed,
    })), "me", "ally");
    expect(teammates[0].wins).toBe(comparison.together.wins);
    expect(opponents[1].wins).toBe(comparison.opposite.aWins);
  });

  it("excludes corrupt box scores at the shared profile boundary", () => {
    const rows = profileGameRows("me", [
      game("duplicate", { opponent: "me" }),
      game("unsafe", { mine: { kills: -1 } }),
      game("unmapped", { mine: { userId: null } }),
    ]);
    expect(careerStats(rows).games).toBe(0);
    expect(careerBests("me", rows)).toEqual([]);
  });
});

describe("careerBests", () => {
  it("uses every player metric from the book and retains source game, match and season", () => {
    const games = [
      game("new", { startTime: 400, won: false, radiant: false, seasonId: "s2",
        mine: { kills: 11, heroId: 2, heroDamage: 10030, heroHealing: 500, denies: 5 } }),
      game("old", { startTime: 300,
        mine: { assists: 30, xpm: 783, gpm: 675, lastHits: 100, towerDamage: 33, netWorth: 23050 } }),
    ];
    const rows = profileGameRows("me", games);
    const actual = careerBests("me", rows);
    const expected = leagueRecords(toRecordGames(games.toSorted(compareRecordChronology))).players;
    expect(actual).toEqual(expected);
    expect(actual.find(mark => mark.key === "kills")).toMatchObject({
      gameId: "new", matchId: "series-new", seasonId: "s2", userId: "me",
      heroId: 2, won: false, value: 11,
    });
    expect(actual.find(mark => mark.key === "assists")?.gameId).toBe("old");
    expect(rows[0].game.id).toBe("new");
  });

  it("keeps the earliest tied mark and resolves equal or absent timestamps like the book", () => {
    const rows = profileGameRows("me", [
      game("later", { startTime: 400 }),
      game("early-b", { startTime: 300 }),
      game("early-a", { startTime: 300 }),
      game("absent", { startTime: 0 }),
    ]);
    const marks = careerBests("me", rows);
    expect(marks.map(m => [m.key, m.gameId])).toEqual([
      ["kills", "early-a"], ["assists", "early-a"],
    ]);
  });

  it("isolates the player's marks even when a teammate set a higher league record", () => {
    const match = game("a", { mine: { heroDamage: 0, towerDamage: 0, denies: 0, heroHealing: 0 } });
    const players = JSON.parse(match.players);
    players[1].kills = 50;
    players[1].heroDamage = 50000;
    const rows = profileGameRows("me", [{ ...match, players: JSON.stringify(players) }]);
    expect(careerStats(rows).mvps).toBe(0);
    expect(careerBests("me", rows).map(m => [m.key, m.value])).toEqual([
      ["kills", 10], ["assists", 6],
    ]);
    expect(careerBests("ally", rows)).toEqual([]);
  });
});
