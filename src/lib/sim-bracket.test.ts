import { describe, expect, it } from "vitest";
import {
  DEFAULT_DOUBLE_SETTINGS, doubleEliminationOpeners, doubleEliminationRound, doubleSlotCode,
} from "./double-elimination";
import { projectPlayoffField } from "./playoff-field";
import { serializeFormatConfig } from "./season-format";
import { awaitingEarlierGames, bracketPickKey, simulateBracket, teamsStillIn, type SimBracketRow } from "./sim-bracket";
import type { SimInput, SimMatch, SimScore } from "./simulator";

const win: SimScore = { homeScore: 2, awayScore: 0 };
const loss: SimScore = { homeScore: 1, awayScore: 2 };
const title: SimScore = { homeScore: 3, awayScore: 2 };

function fixture(size: number, groups = 1, reset?: boolean): SimInput {
  const teams = Array.from({ length: size }, (_, i) => {
    const groupKey = groups === 1 ? null : i < size / 2 ? "A" : "B";
    const name = (groupKey ?? "T") + (i % (size / groups) + 1);
    return { id: name, name, logoUrl: null, withdrawn: false, groupKey };
  });
  const matches: SimMatch[] = [];
  teams.forEach((home, i) => {
    for (const away of teams.slice(i + 1)) {
      if (home.groupKey !== away.groupKey) continue;
      matches.push({
        id: home.id + "-" + away.id, homeTeamId: home.id, awayTeamId: away.id,
        winnerTeamId: home.id, ...win, bestOf: 2, scheduledAt: null, week: 1,
        phase: "REGULAR", status: "COMPLETED",
      });
    }
  });
  const formatConfig = reset === undefined ? null : serializeFormatConfig({
    groups, playoffs: 8, meet: 1, doubleElimination: { ...DEFAULT_DOUBLE_SETTINGS, reset },
  });
  return {
    teams, matches,
    season: { id: "s", name: "Season", formatConfig, playoffBestOf: 3, finalBestOf: 5, status: "REGULAR_SEASON" },
  };
}

function simulate(input: SimInput, picks = new Map<string, SimScore>()) {
  const field = projectPlayoffField(input.teams, input.matches, input.season);
  return simulateBracket(input, field, picks);
}

describe("simulated playoff bracket", () => {
  it.each([16, 32])("keeps the full legacy single-table draw for %i entrants", (size) => {
    const draw = simulate(fixture(size));
    expect(draw.blocker).toBeNull();
    expect(draw.rows).toHaveLength(size - 1);
    expect(draw.rows.filter((row) => row.key)).toHaveLength(size / 2);
    expect(draw.rows.at(-1)?.round).toBe(Math.log2(size) - 1);
  });

  it("advances both halves of the single-elimination draw and invalidates only changed picks", () => {
    const input = fixture(6);
    const picks = new Map<string, SimScore>();
    const [semi1, semi2, final] = simulate(input).rows;
    expect(semi1).toMatchObject({ home: { teamId: "T1" }, away: { teamId: "T4" }, bestOf: 3 });
    expect(semi2).toMatchObject({ home: { teamId: "T2" }, away: { teamId: "T3" } });
    expect(final).toMatchObject({ key: null, options: [], bestOf: 5, home: { from: semi1.slot }, away: { from: semi2.slot } });
    expect(semi1.key).toMatch(/^[a-f0-9]{16}$/);
    expect(semi1.key).toBe(bracketPickKey("R0M0", "T1", "T4"));
    expect(semi1.key).not.toBe(bracketPickKey("R0M0", "T4", "T1"));
    picks.set(semi1.key!, win);
    expect(simulate(input, picks).rows[2].home.teamId).toBe("T1");
    picks.set(semi2.key!, loss);
    const key = simulate(input, picks).rows[2].key!;
    picks.set(key, title);
    expect(simulate(input, picks).championId).toBe("T1");
    picks.set(semi1.key!, loss);
    const changed = simulate(input, picks);
    expect(changed.championId).toBeNull();
    expect(changed.rows[2]).toMatchObject({ pick: null, home: { teamId: "T4" }, away: { teamId: "T3" } });
    expect(changed.rows[2].key).not.toBe(key);
    expect(changed.rows[1].pick).toEqual(loss);
    expect(input.matches.every((m) => m.phase === "REGULAR")).toBe(true);
  });

  it("uses the actual published draw and keeps locked scores, live progress and official series lengths", () => {
    const input = fixture(6);
    input.matches.push(
      { id: "second", phase: "PLAYOFF", week: 6, scheduledAt: null, status: "LIVE", bracketSlot: "R0M1",
        bestOf: 3, homeTeamId: "T1", awayTeamId: "T3", homeScore: 1, awayScore: 0, winnerTeamId: null },
      { id: "first", phase: "PLAYOFF", week: 6, scheduledAt: null, status: "COMPLETED", bracketSlot: "R0M0",
        bestOf: 1, homeTeamId: "T2", awayTeamId: "T4", homeScore: 0, awayScore: 1, winnerTeamId: "T4" },
    );
    const stale = new Map([
      [bracketPickKey("R0M0", "T2", "T4"), { homeScore: 1, awayScore: 0 }],
      [bracketPickKey("R0M1", "T1", "T3"), { homeScore: 0, awayScore: 2 }],
    ]);
    const [first, second, last] = simulate(input, stale).rows;
    expect(first).toMatchObject({ matchId: "first", key: null, pick: null, options: [], winnerId: "T4", bestOf: 1,
      official: { homeScore: 0, awayScore: 1 } });
    expect(second).toMatchObject({ live: { homeScore: 1, awayScore: 0 }, pick: null, winnerId: null });
    expect(second.options).toEqual([loss, win, { homeScore: 2, awayScore: 1 }]);
    expect(last.home.teamId).toBe("T4");
    expect(last.away.teamId).toBeNull();
    stale.set(second.key!, loss);
    expect(simulate(input, stale).rows[2].away.teamId).toBe("T3");
  });

  it("leaves the cut undecided in a tie and lets unaffected seeds play", () => {
    const input = fixture(5);
    const decider = input.matches.find((m) => m.id === "T4-T5")!;
    Object.assign(decider, { homeScore: 1, awayScore: 1, winnerTeamId: null });
    const result = simulate(input);
    expect(result.blocker).toMatch(/tiebreaker/i);
    expect(result.rows[0]).toMatchObject({ key: null, home: { teamId: "T1" }, away: { teamId: null } });
    expect(result.rows[1].key).toBeTruthy();
    decider.status = "LIVE";
    expect(simulate(input)).toMatchObject({ provisional: true, blocker: expect.stringMatching(/regular series/) });
  });

  it("waits for a real or simulated tiebreaker result before promoting the lower seed", () => {
    const input = fixture(5);
    const decider = input.matches.find((m) => m.id === "T4-T5")!;
    Object.assign(decider, { homeScore: 1, awayScore: 1, winnerTeamId: null });
    const field = projectPlayoffField(input.teams, input.matches, input.season);
    const playoff = field.tiebreakers.groups[0];
    const tiebreak: SimMatch = {
      ...decider, id: "tb", phase: "TIEBREAKER", status: "SCHEDULED", week: 2, bestOf: 1,
      bracketSlot: playoff.key + ":0.1:0:1:0", homeScore: 0, awayScore: 0,
    };
    input.matches.push(tiebreak);
    expect(simulate(input).rows[0].key).toBeNull();
    Object.assign(tiebreak, { awayScore: 1, winnerTeamId: "T5", status: "COMPLETED" });
    const after = simulate(input);
    expect(after.blocker).toBeNull();
    expect(after.rows[0].away.teamId).toBe("T5");
    expect(after.rows[0].key).toBe(bracketPickKey("R0M0", "T1", "T5"));
  });

  it("distinguishes a direct title series, no draw, invalid settings and a corrupt draw", () => {
    const input = fixture(2);
    const [final] = simulate(input).rows;
    expect(final).toMatchObject({ bestOf: 5, label: "Grand final" });
    expect(final.options).toHaveLength(6);
    input.teams[1].withdrawn = true;
    expect(simulate(input)).toMatchObject({ rows: [], championId: null });
    input.season.formatConfig = "corrupt";
    expect(simulate(input).blocker).toMatch(/unavailable/);
    const bad = fixture(4);
    const m = { ...bad.matches[0], phase: "PLAYOFF", bracketSlot: "R0M0" };
    bad.matches.push(m, { ...m, id: "duplicate" });
    expect(simulate(bad).rows).toEqual([]);
  });

  it("interleaves group seeds in a single-elimination bracket", () => {
    const input = fixture(12, 2);
    const bracket = simulate(input);
    expect(bracket.rows.map((row) => row.round)).toEqual([0, 0, 0, 0, 1, 1, 2]);
    expect(bracket.rows[0]).toMatchObject({ home: { teamId: "A1", label: "A1" }, away: { teamId: "B4" } });
    expect(bracket.rows[4].home.from).toBe("R0M0");
    expect(bracket.rows[4].away.from).toBe("R0M1");
  });

  it.each([
    { reset: true, lowerWins: false },
    { reset: true, lowerWins: true },
    { reset: false, lowerWins: true },
  ])("matches the league’s double-elimination engine $reset / $lowerWins", ({ reset, lowerWins }) => {
    const input = fixture(12, 2, reset);
    const field = projectPlayoffField(input.teams, input.matches, input.season);
    const picks = new Map<string, SimScore>();
    const official: (SimMatch & { bracketSlot: string })[] = [];
    let pairs = doubleEliminationOpeners(field.seededTeamIds, reset);
    let round = 0;
    let championId: string | null = null;
    while (pairs.length) {
      const result = simulateBracket(input, field, picks);
      const rows = result.rows.filter((row) => row.round === round);
      expect(rows.map((row) => ({ slot: row.slot, home: row.home.teamId, away: row.away.teamId }))).toEqual(pairs);
      if (round === 5) expect(result.rows.some((r) => doubleSlotCode(r.slot) === "RESET")).toBe(false);
      rows.forEach((row, index) => {
        const homeWins = round === 5 ? !lowerWins : (round + index) % 2 === 0;
        const bestOf = round >= 5 ? 5 : 3;
        expect(row.bestOf).toBe(bestOf);
        const wins = Math.ceil(bestOf / 2);
        const score = { homeScore: homeWins ? wins : 0, awayScore: homeWins ? 0 : wins };
        picks.set(row.key!, score);
        if (round === 6) official[official.length - 1].phase = "PLAYOFF";
        official.push({
          ...score, id: row.slot, week: round + 1, scheduledAt: null, bestOf, bracketSlot: row.slot,
          status: "COMPLETED", phase: round >= 5 ? "FINAL" : "PLAYOFF",
          homeTeamId: row.home.teamId!, awayTeamId: row.away.teamId!,
          winnerTeamId: homeWins ? row.home.teamId : row.away.teamId,
        });
      });
      const next = doubleEliminationRound(official)!;
      pairs = next.pairings;
      championId = next.championId;
      expect(simulateBracket(input, field, picks).championId).toBe(championId);
      round++;
    }
    expect(championId).toBeTruthy();
    const result = simulateBracket(input, field, picks);
    expect(result.rows).toHaveLength(reset && lowerWins ? 15 : 14);
    expect(result.rows.find((r) => doubleSlotCode(r.slot) === "LR1")?.home.label).toMatch(/Loser of/);
    input.matches.push(...official.reverse());
    const published = simulate(input);
    expect(published.championId).toBe(championId);
    expect(published.rows.every((row) => row.official && !row.key)).toBe(true);
  });
});

describe("teamsStillIn", () => {
  const side = (teamId: string | null) => ({ teamId, label: "", from: null });
  const game = (home: string | null, away: string | null, official = false) => ({
    home: side(home), away: side(away),
    official: official ? { homeScore: 2, awayScore: 0 } : null,
  }) as SimBracketRow;

  it("lists teams with a series left, a lower bracket loss included", () => {
    expect(teamsStillIn([game("a", "b"), game("c", "d")])).toBeNull();
    // b lost its first series but plays on in the lower bracket; d is out.
    expect(teamsStillIn([game("a", "b", true), game("c", "d", true), game("a", "c"), game("b", null)]))
      .toEqual(new Set(["a", "c", "b"]));
  });

  it("lists everyone again once the title is decided", () => {
    expect(teamsStillIn([game("a", "b", true)])).toBeNull();
    expect(teamsStillIn([])).toBeNull();
  });
});

describe("rounds a phone folds", () => {
  const waits = (input: SimInput) => {
    const { rows } = simulate(input);
    const rounds = [...new Set(rows.map((row) => row.round))];
    return rounds.map((round) => awaitingEarlierGames(rows.filter((row) => row.round === round)));
  };

  it("folds only the rounds fed by earlier games", () => {
    expect(waits(fixture(16))).toEqual([false, true, true, true]);
  });

  it("keeps the opening round when every seed is still tied", () => {
    const input = fixture(16);
    for (const match of input.matches) {
      Object.assign(match, { homeScore: 1, awayScore: 1, winnerTeamId: null });
    }
    const opening = simulate(input).rows.filter((row) => row.round === 0);
    expect(opening.every((row) => !row.home.teamId && !row.away.teamId)).toBe(true);
    expect(waits(input)).toEqual([false, true, true, true]);
  });
});
