import { describe, expect, it } from "vitest";
import { LEAGUE_CONFIG } from "@/lib/league-config";
import { decodeGamePlayers } from "@/lib/player-stats";
import { playerIndices } from "./box-score-order";
import { boxScoreLabel, gameDuration, matchCalendar, seriesPlayers, teamNetWorth } from "./match-summary";

describe("match summary", () => {
  it("labels partial imports without guessing which games were unticketed", () => {
    expect(boxScoreLabel(0, 1, true)).toBe("Imported game");
    expect(boxScoreLabel(1, 2, true)).toBe("Imported game 2 of 2");
    expect(boxScoreLabel(1, 3, false)).toBe("Game 2");
  });

  it("shows clocks without inventing a duration for a missing import", () => {
    expect(gameDuration(0)).toBeNull();
    expect(gameDuration(61)).toBe("1:01");
    expect(gameDuration(3666)).toBe("61:06");
  });

  it("orders each side by the selected metric with missing values last and stable ties", () => {
    const first = { kills: 5, deaths: 6, assists: 8, lastHits: 105, gpm: 550, netWorth: 17000 };
    const rows = [first, { ...first, kills: 9, deaths: 1, gpm: null }, { ...first, deaths: 3, gpm: 0 }];
    expect(playerIndices(rows, "kills")).toEqual([1, 0, 2]);
    expect(playerIndices(rows, "deaths")).toEqual([1, 2, 0]);
    expect(playerIndices(rows, "gpm")).toEqual([0, 2, 1]);
    expect(playerIndices(rows, "netWorth")).toEqual([0, 1, 2]);
  });

  it("downloads one scheduled match using the same regional identity as the calendar feed", () => {
    const fixture = {
      createdAt: new Date("2026-01-01T00:00:00Z"),
      scheduledAt: new Date("2026-01-17T19:00:00Z"),
      scheduleRevision: 3, bestOf: 2, id: "fixture",
    };
    const url = matchCalendar(fixture, "Week 2", "One", "Two", "S1")!;
    const file = decodeURIComponent(url.slice(url.indexOf(",") + 1));
    expect(file.match(/BEGIN:VEVENT/g)).toHaveLength(1);
    expect(file).toContain(`UID:fixture@${LEAGUE_CONFIG.calendarUidHost}`);
    expect(file).toContain("SEQUENCE:3");
    expect(file).toContain("DTSTART:20260117T190000Z");
    expect(file).toContain("SUMMARY:Week 2: One vs Two");
    expect(matchCalendar({ ...fixture, scheduledAt: null }, "Week 2", "One", "Two", "S1")).toBeNull();
  });

  const known = new Map([["one", "Alex"], ["two", "Alex"]]);
  function box(swapped = false, duplicate = false) {
    const rows = Array.from({ length: 10 }, (_, index) => ({
      heroId: index + 1,
      userId: index === 0 ? "one" : index === 5 ? (duplicate ? "one" : "two") : null,
      kills: 3, deaths: 2, assists: 5,
      isRadiant: index < 5 !== swapped,
      netWorth: index < 5 ? 100 : 200,
    }));
    const { completeRoster, players } = decodeGamePlayers(JSON.stringify(rows));
    return {
      radiantTeamId: swapped ? "away" : "home",
      direTeamId: swapped ? "home" : "away",
      radiantWin: true,
      completeRoster,
      parsed: players,
    };
  }

  it("tracks side swaps, excluding unknown users without merging duplicate names", () => {
    const games = [box(), box(true)];
    expect(seriesPlayers(games, "home", known)).toEqual([
      { userId: "one", kills: 6, deaths: 4, assists: 10, wins: 1, losses: 1 },
    ]);
    expect(seriesPlayers(games, "away", known)).toEqual([
      { userId: "two", kills: 6, deaths: 4, assists: 10, wins: 1, losses: 1 },
    ]);
  });

  it("rejects duplicate identities on opposite sides without discarding repair lines", () => {
    const duplicate = box(false, true);
    expect(duplicate.parsed).toHaveLength(10);
    expect(duplicate.completeRoster).toBe(false);
    for (const team of ["home", "away"]) {
      expect(seriesPlayers([box(), duplicate], team, known)).toEqual([]);
    }
    expect(teamNetWorth(duplicate)).toBeNull();
  });

  it("requires every net worth before displaying a team lead", () => {
    const game = box();
    expect(teamNetWorth(game)).toEqual({ radiant: 500, dire: 1000 });
    game.parsed[3].netWorth = null;
    expect(teamNetWorth(game)).toBeNull();
  });
});
