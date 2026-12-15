import { describe, expect, it } from "vitest";
import { LEAGUE_CONFIG } from "./league-config";
import { formatLeagueMatchTime } from "./match-time";
import { weeklyNewsMatchReport } from "./weekly-news-match-report";

type Input = Parameters<typeof weeklyNewsMatchReport>[0];
type Fixture = Input["matches"][number];

const teams = ["Foxes", "Owls", "Bees", "Eels"].map((name, index) => ({
  name, id: `private-team-${index}`, groupKey: null, withdrawn: false,
}));
const [home, away] = teams.map((t) => t.id);
const match: Fixture = {
  id: "current-match", week: 2, phase: "REGULAR", status: "COMPLETED",
  homeTeamId: home, awayTeamId: away, homeScore: 1, awayScore: 1,
  bestOf: 2, winnerTeamId: null, bracketSlot: null, forfeit: false,
  scheduledAt: new Date("2026-11-08T19:00:00Z"),
  standins: [{ teamId: home }, { teamId: home }], reschedules: [{ id: "private-request" }],
};
const lines = Array.from({ length: 10 }, (_, i) => ({
  heroId: i + 1, userId: `private-user-${i}`, teamId: i < 5 ? home : away, isRadiant: i < 5,
  kills: i + 1, deaths: i, assists: 6, gpm: 550, xpm: 633, level: 22, netWorth: 18000,
  lastHits: 153, denies: 12, heroDamage: 20005, towerDamage: 2901, heroHealing: 405,
  accountId: 98765000 + i, personaname: "private-provider-name", ratingSnapshot: 77777,
  benchmarks: { "private-data": { raw: 111, pct: 0.6 } },
}));
const game = (startTime: number, radiantWin: boolean) => ({
  id: `private-game-${startTime}`, matchId: match.id, startTime, durationSecs: 1930,
  radiantTeamId: home, direTeamId: away, winnerTeamId: radiantWin ? home : away,
  radiantWin, players: JSON.stringify(lines),
});
const one = { ...game(1000, true), radiantScore: 16, direScore: 40 };
const two = game(5000, false);
const issue: Input = {
  seasonId: "season-2", seasonName: "Season 2", week: match.week, phase: match.phase,
  status: "REGULAR_SEASON", championTeamId: null, formatConfig: null,
  teams, matches: [match], games: [two, one],
  playerNames: new Map(lines.slice(1).map((line, i) => [line.userId, `Player ${i + 2}`])),
  now: new Date("2026-11-08T23:00:00Z"),
};

describe("weeklyNewsMatchReport", () => {
  it("gives the reporter both sides of each game in play order without exposing internal records", () => {
    const extra = {
      ...issue, discussion: "private-discord", matches: [{
        ...match,
        reschedules: [{ id: "private-change", note: "private-note" }],
        standins: [{ teamId: home, standinUserId: "private-standin" }, { teamId: home }],
      }],
    };
    const report = weeklyNewsMatchReport(extra);
    expect(report).toMatchObject({
      league: LEAGUE_CONFIG.name, region: LEAGUE_CONFIG.region, season: "Season 2", round: "Week 2",
      links: { season: "/seasons/season-2", wrap: "/seasons/season-2/weeks/2" },
    });
    const [series] = report.results;
    expect(series).toMatchObject({
      home: "Foxes", away: "Owls", score: "1–1", winner: null, ruling: false,
      path: "/matches/current-match", acceptedKickoffChanges: 1, standInsBooked: { home: 2, away: 0 },
    });
    const [first, second] = series.games;
    expect(first).toMatchObject({
      number: 1, winner: "Foxes", durationSeconds: 1930,
      radiant: { team: "Foxes", creditedPlayerKills: 15, scoreboardKills: 16 }, dire: { team: "Owls", creditedPlayerKills: 40, scoreboardKills: 40 },
    });
    expect(second).toMatchObject({ number: 2, winner: "Owls" });
    expect(first.radiant.players[0][0]).toBeNull();
    const player = Object.fromEntries(report.playerColumns.map((key, i) => [key, first.radiant.players[1][i]]));
    expect(player).toEqual({
      player: "Player 2", hero: "Axe", "K/D/A": "2/1/6", impactPoints: expect.any(Number),
      netWorth: 18000, GPM: 550, XPM: 633, lastHits: 153, denies: 12,
      heroDamage: 20005, towerDamage: 2901, healing: 405, level: 22,
    });
    expect(report.verifiedSummary).toContain("Foxes 1–1 Owls");
    const json = JSON.stringify(report);
    expect(json).not.toMatch(/private-|9876500|77777|personaname|accountId|Around Discord/);
    expect(JSON.parse(json)).toEqual(report);
    expect(weeklyNewsMatchReport({ ...issue, games: [one, two] })).toEqual(report);
  });

  it("holds unverified data without losing the official series score", () => {
    for (const games of [
      [one], [one, { ...two, winnerTeamId: home }], [one, { ...two, radiantTeamId: away }],
    ]) {
      const { results } = weeklyNewsMatchReport({ ...issue, games });
      expect(results[0]).toMatchObject({ score: "1–1", games: [] });
    }
    for (const players of [
      "invalid", JSON.stringify(lines.slice(1)),
      JSON.stringify([{ ...lines[0], teamId: away }, ...lines.slice(1)]),
      JSON.stringify([{ ...lines[0], heroId: 9999 }, ...lines.slice(1)]),
    ]) {
      const { results } = weeklyNewsMatchReport({ ...issue, games: [one, { ...two, players }] });
      const [valid, held] = results[0].games;
      expect(valid.radiant.players).toHaveLength(5);
      expect(held.dire.players).toHaveLength(0);
      expect(held.radiant.scoreboardKills).toBeNull();
    }
    const ruled = weeklyNewsMatchReport({ ...issue, matches: [{ ...match, forfeit: true }] });
    expect(ruled.results[0]).toMatchObject({ games: [], ruling: true });
    expect(() => weeklyNewsMatchReport({ ...issue, matches: [{ ...match, status: "LIVE" }] }))
      .toThrow(/completed round/);
  });

  it("preserves missing stats, cleans display names and never fabricates game order", () => {
    const players = JSON.stringify([{ ...lines[0], gpm: -1, towerDamage: null }, ...lines.slice(1)]);
    const { results, verifiedSummary } = weeklyNewsMatchReport({
      ...issue, games: [{ ...one, players, startTime: 0, durationSecs: 0 }, two],
      playerNames: new Map([[lines[0].userId, "Frost\n@everyone [click](https://private.test)"]]),
    });
    expect(results[0].games[0]).toMatchObject({ number: null, durationSeconds: null });
    const row = results[0].games[0].radiant.players[0];
    expect(row[0]).toBe("Frost everyone click");
    expect(row[5]).toBeNull();
    expect(row[10]).toBeNull();
    expect(verifiedSummary).not.toMatch(/Game 1|Game 2/);
  });

  it("keeps prior results, group standings, and future fixtures separate", () => {
    const previous = { ...match, week: 1, id: "early", homeScore: 2, awayScore: 0, winnerTeamId: home };
    const future = { ...match, week: 3, id: "upcoming", status: "SCHEDULED",
      scheduledAt: new Date("2026-11-15T19:00:00Z") };
    const report = weeklyNewsMatchReport({
      ...issue,
      teams: teams.map((team, i) => ({ ...team, groupKey: i < 2 ? "A" : "B" })),
      matches: [previous, match, future, { ...previous, week: 4, id: "early-decision" }],
    });
    expect(report.previousResults).toEqual([{
      round: "Week 1", home: "Foxes", away: "Owls", winner: "Foxes", score: "2–0", ruling: false,
    }]);
    expect(report.standings.tables[0].teams[0]).toMatchObject({ team: "Foxes", rank: 1, points: 4 });
    expect(report.standings.tables[1].teams[0].rank).toBeNull();
    expect(report.upcoming).toHaveLength(1);
    expect(report.upcoming[0]).toMatchObject({
      path: "/matches/upcoming", round: "Week 3", kickoff: formatLeagueMatchTime(future.scheduledAt, "full"),
    });
  });

  it("names the upper-bracket drop, forced reset and deciding champion only in their own issue", () => {
    const won = { ...match, phase: "PLAYOFF", bestOf: 3, homeScore: 1, awayScore: 2, winnerTeamId: away };
    const upper = { ...won, id: "upper", week: 1, bracketSlot: "R0M0:UQF1!" };
    const first = { ...won, week: 2, bracketSlot: "R5M0:GF!" };
    const final = { ...won, id: "decider", phase: "FINAL", week: 3, bracketSlot: "R6M0:RESET!" };
    const postseason = { ...issue, status: "COMPLETE", championTeamId: away,
      matches: [upper, first, final], phase: "PLAYOFF", games: [] };
    const before = weeklyNewsMatchReport({ ...postseason, week: 1 });
    expect(before.results[0].playoff).toMatchObject({ winnerAdvancesTo: "Upper semifinal 1", loserMovesTo: "Lower round 1 · Series 1" });
    expect(weeklyNewsMatchReport(postseason).results[0].playoff).toEqual({ forcedReset: true });
    const decider = weeklyNewsMatchReport({ ...postseason, phase: "FINAL", week: 3 });
    expect(decider.results[0].playoff).toEqual({ champion: "Owls" });
    expect(decider.links).not.toHaveProperty("wrap");
  });

  it("fits a six-series week with all 120 player lines in a compact JSON packet", () => {
    const field = Array.from({ length: 12 }, (_, i) => ({
      ...teams[0], id: `side-${i}`, name: `Radiant Raiders ${i}`, groupKey: i < 6 ? "A" : "B",
    }));
    const current = Array.from({ length: 6 }, (_, i) => ({
      ...match, id: "c" + String(i).padStart(24, "0"),
      homeTeamId: field[2 * i].id, awayTeamId: field[2 * i + 1].id, standins: [], reschedules: [],
    }));
    const games = current.flatMap((m) => [one, two].map((g) => ({
      ...g, id: m.id + g.id, matchId: m.id, radiantTeamId: m.homeTeamId, direTeamId: m.awayTeamId,
      winnerTeamId: g.radiantWin ? m.homeTeamId : m.awayTeamId,
      players: JSON.stringify(lines.map((p) => ({ ...p, teamId: p.isRadiant ? m.homeTeamId : m.awayTeamId }))),
    })));
    const report = weeklyNewsMatchReport({
      ...issue, teams: field, games,
      matches: current.flatMap((m) => [
        m, { ...m, id: "prev" + m.id, week: 1 },
        { ...m, id: "next" + m.id, week: 3, status: "SCHEDULED", scheduledAt: new Date("2026-11-15T19:00:00Z") },
      ]),
    });
    expect(report.results.flatMap((r) => r.games.flatMap((g) =>
      [...g.radiant.players, ...g.dire.players]))).toHaveLength(120);
    expect(Buffer.byteLength(JSON.stringify(report))).toBeLessThan(24 * 1024);
  });
});
