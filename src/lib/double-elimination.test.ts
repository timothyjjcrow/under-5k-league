import { describe, expect, it } from "vitest";
import {
  DEFAULT_DOUBLE_SETTINGS, doubleEliminationOpeners, doubleEliminationRound, doubleSlotCode,
  doubleSlotLabel, isDoubleSlot, validDoubleSettings,
} from "./double-elimination";
import { bracketSkeleton, matchRoundLabel, nextPlayoffRoundName, slotIndex } from "./schedule";
import { formatProblems, parseFormatChoice, sameKnobs } from "./season-builder";
import { defaultDoubleSettings, buildSeasonFormat, parseFormatConfig, serializeFormatConfig, seasonPlan, compactNightProblem } from "./season-format";

const seeds = ["A1", "B1", "A2", "B2", "A3", "B3", "A4", "B4"];
const knobs = { groups: 2, meet: 1, playoffs: 8, doubleElimination: DEFAULT_DOUBLE_SETTINGS };
type Result = Parameters<typeof doubleEliminationRound>[0][number];
type Pair = ReturnType<typeof doubleEliminationOpeners>[number];

function play(pair: Pair, awayWins = false): Result {
  return {
    bracketSlot: pair.slot, homeTeamId: pair.home, awayTeamId: pair.away,
    winnerTeamId: awayWins ? pair.away : pair.home,
    status: "COMPLETED", phase: ["GF", "RESET"].includes(doubleSlotCode(pair.slot)!) ? "FINAL" : "PLAYOFF",
  };
}

describe("the eight-team double-elimination draw", () => {
  it("crosses groups in the agreed order and routes both the winners and the losers", () => {
    const qfs = doubleEliminationOpeners(seeds, true);
    expect(qfs.map(p => [p.home, p.away])).toEqual([["A1", "B4"], ["A3", "B2"], ["A2", "B3"], ["A4", "B1"]]);
    const played = qfs.map(p => play(p));
    const second = doubleEliminationRound([...played].reverse())!.pairings;
    expect(second.map(p => [p.home, p.away])).toEqual([["A1", "A3"], ["A2", "A4"], ["B4", "B1"], ["B2", "B3"]]);
    const third = doubleEliminationRound([...played, ...second.map(p => play(p))])!.pairings;
    expect(third.map(p => [p.home, p.away])).toEqual([["A1", "A2"], ["A4", "B4"], ["A3", "B2"]]);
    const game = { ...played[0], week: 4 };
    expect(matchRoundLabel(game, 0)).toBe("Upper quarterfinal 1");
    expect(nextPlayoffRoundName(game, 7)).toBe("Upper semifinal 1");
    expect(bracketSkeleton(played).rounds.map(r => r.slots.length)).toEqual([4, 4, 3, 1, 1, 1, 1]);
    expect(slotIndex(second[3].slot)).toBe(3);
    expect(doubleSlotLabel("R1M3:USF1!")).toBeNull();
    expect(isDoubleSlot("R0M0")).toBe(false);
  });

  it("rejects incomplete, inconsistent and mixed draws", () => {
    expect(doubleEliminationOpeners(seeds.slice(1), true)).toEqual([]);
    expect(doubleEliminationOpeners([...seeds.slice(1), "B4"], true)).toEqual([]);
    const played = doubleEliminationOpeners(seeds, true).map(p => play(p));
    for (const changes of [
      { bracketSlot: "R0M0" }, { bracketSlot: "R0M0:UQF1" }, { status: "LIVE" },
      { winnerTeamId: "unknown" }, { awayTeamId: "A4" }, { phase: "FINAL" },
    ]) {
      expect(doubleEliminationRound([{ ...played[0], ...changes }, ...played.slice(1)])).toBeNull();
    }
    expect(doubleEliminationRound([...played, played[0]])).toBeNull();
    expect(doubleEliminationRound(played.slice(1))).toBeNull();
    const second = doubleEliminationRound(played)!.pairings.map(p => play(p));
    second[2].awayTeamId = "A1";
    expect(doubleEliminationRound([...played, ...second])).toBeNull();
  });

  it("eliminates each non-champion on loss two for every possible path, including all resets", () => {
    // Branch on the result of each series, reusing the completed prefix.
    let finished = 0;
    function visit(matches: Result[], round: number, pairs: Pair[]) {
      const entrants = pairs.flatMap(p => [p.home, p.away]);
      if (new Set(entrants).size !== entrants.length) throw new Error("Team playing twice on a playday");
      for (let outcomes = 0; outcomes < 2 ** pairs.length; outcomes++) {
        const slate = pairs.map((p, i) => play(p, !!(outcomes & (1 << i))));
        const completed = [...matches, ...slate];
        const next = doubleEliminationRound(completed);
        if (!next) throw new Error("No route for a complete round");
        if (!next.championId) {
          if (next.round !== round + 1 || !next.pairings.length) throw new Error("Invalid next round");
          if (next.round === 6) slate[0].phase = "PLAYOFF";
          visit(completed, next.round, next.pairings);
          continue;
        }
        const losses = new Map<string, number>();
        for (const m of completed) {
          const lost = m.winnerTeamId === m.homeTeamId ? m.awayTeamId : m.homeTeamId;
          losses.set(lost, (losses.get(lost) ?? 0) + 1);
        }
        for (const id of seeds) {
          const expected = id === next.championId ? completed.length - 14 : 2;
          if ((losses.get(id) ?? 0) !== expected) throw new Error("Incorrect elimination");
        }
        finished++;
      }
    }
    visit([], 0, doubleEliminationOpeners(seeds, true));
    expect(finished).toBe(3 * 2 ** 13);
  });
});

describe("season builder double-elimination settings", () => {
  it("round-trips the versioned opt-in and never turns an invalid draw into a default", () => {
    const value = serializeFormatConfig(knobs);
    expect(parseFormatConfig(value)).toEqual({ kind: "CUSTOM", knobs });
    expect(parseFormatConfig(value!.replace('"groups":2', '"groups":1')).kind).toBe("UNREADABLE");
    expect(parseFormatConfig(value!.replace('"v":2', '"v":1')).kind).toBe("UNREADABLE");
    const form = { formatChoice: "CUSTOM", groups: "2", meet: "1", playoffs: "8", doubleElimination: JSON.stringify(DEFAULT_DOUBLE_SETTINGS) };
    expect(parseFormatChoice(form)).toEqual({ kind: "CUSTOM", knobs });
    expect(parseFormatChoice({ ...form, playoffs: "4" })).toBeNull();
    expect(parseFormatChoice({ ...form, doubleElimination: "{" })).toBeNull();
    expect(formatProblems(knobs, 7).errors.length).toBeGreaterThan(0);
    for (const earlyTime of ["", "24:00", "16:75", "09:59Z"]) {
      expect(validDoubleSettings({ ...DEFAULT_DOUBLE_SETTINGS, earlyTime })).toBe(false);
    }
    expect(sameKnobs(knobs, { ...knobs, doubleElimination: { ...DEFAULT_DOUBLE_SETTINGS, reset: false } })).toBe(false);
  });

  it("chooses an early kickoff on the season clock and avoids overnight doubleheaders", () => {
    const first = new Date("2026-12-20T02:00:00Z");
    expect(defaultDoubleSettings(first, "America/Los_Angeles").earlyTime).toBe("13:00");
    expect(defaultDoubleSettings(first, "Europe/Berlin").compact).toBe(false);
    const eu = defaultDoubleSettings(new Date("2026-12-19T20:00:00Z"), "Europe/Berlin");
    expect(eu).toEqual(DEFAULT_DOUBLE_SETTINGS);
  });

  it("plans Berlin doubleheaders, breaks, optional tiebreakers and a conditional reset", () => {
    const format = buildSeasonFormat(knobs, 8)!;
    const first = new Date("2026-12-19T20:00:00Z");
    const zone = "Europe/Berlin";
    const plan = seasonPlan(format, first, 3, zone);
    expect(plan.map(s => s.fromWeek)).toEqual([1, 4, 5, 6, 7, 7, 8, 9]);
    expect(plan[4].from).toEqual(new Date("2027-01-30T15:00:00Z"));
    expect(plan[5].from).toEqual(new Date("2027-01-30T20:00:00Z"));
    expect(plan[7].label).toContain("if needed");
    expect(seasonPlan(format, first, 3, zone, [], 4)[2].fromWeek).toBe(5);
    const moved = seasonPlan(format, first, 3, zone, ["2026-12-26"]);
    expect(moved.filter(s => s.fromWeek === 7).map(s => s.from?.toISOString()))
      .toEqual(["2027-02-06T15:00:00.000Z", "2027-02-06T20:00:00.000Z"]);
    expect(compactNightProblem({ ...DEFAULT_DOUBLE_SETTINGS, earlyTime: "17:01" }, first, zone)).toBeTruthy();
    expect(compactNightProblem({ ...DEFAULT_DOUBLE_SETTINGS, earlyTime: "17:00" }, first, zone)).toBeNull();
  });
});
