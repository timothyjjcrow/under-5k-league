import { describe, expect, it } from "vitest";
import {
  projectScenario, scoreOptions, simulationCodec, sweep, withScore,
  type SimInput, type SimMatch, type SimState,
} from "./simulator";

const win = { homeScore: 2, awayScore: 0 };
const loss = { homeScore: 0, awayScore: 2 };
const draw = { homeScore: 1, awayScore: 1 };
const blank = (): SimState => ({ focus: "A", results: new Map(), bracket: new Map() });
function setup(): SimInput {
  const teams = ["A", "B", "C", "D", "E", "F"].map((id) =>
    ({ id, name: id, withdrawn: false, logoUrl: null, groupKey: null }));
  const matches: SimMatch[] = [];
  for (const [i, home] of teams.entries()) for (const away of teams.slice(i + 1)) {
    const id = home.id + away.id;
    const open = ["AB", "CD", "EF"].includes(id);
    matches.push({
      id, week: open ? 5 : 1, scheduledAt: null, homeTeamId: home.id, awayTeamId: away.id,
      phase: "REGULAR", bestOf: 2, status: open ? "SCHEDULED" : "COMPLETED",
      winnerTeamId: open ? null : home.id, homeScore: open ? 0 : 2, awayScore: 0,
    });
  }
  return {
    teams, matches, season: { id: "s", name: "Playoffs", status: "REGULAR_SEASON",
      formatConfig: null, playoffBestOf: 3, finalBestOf: 5 },
  };
}

describe("playoff scenarios", () => {
  it("recomputes points and a playoff field without changing scores in the source", () => {
    const input = setup();
    const before = structuredClone(input);
    const start = blank();
    start.results = new Map([["AB", win], ["CD", win], ["EF", win]]);
    const view = projectScenario(input, start);
    expect(view.field.seededTeamIds).toEqual(["A", "B", "C", "D"]);
    expect(view.field.standings[0].points).toEqual(view.baseline.standings[0].points + 3);
    expect(view.report?.teams.get("A")?.outlook?.qualified).toBe(1);
    expect(input).toEqual(before);
    const swap = projectScenario(input, { ...start, results: withScore(start.results, "AB", loss) });
    expect(swap.field.standings[0].teamId).toBe("B");
    expect(start.results.get("AB")).toEqual(win);
  });

  it("locks completed and impossible results, including scores superseded by live games", () => {
    const input = setup();
    const ab = input.matches[0];
    ab.homeScore = 1;
    ab.status = "LIVE";
    expect(scoreOptions(ab)).toEqual([draw, win]);
    const trial = projectScenario(input, { ...blank(), results: new Map([["AB", loss], ["AC", loss], ["EF", draw]]) });
    expect(trial.dropped).toBe(true);
    expect([...trial.state.results]).toEqual([["EF", draw]]);
    expect(trial.matches[0].status).toBe("LIVE");
    expect(trial.matches.find((m) => m.id === "EF")?.winnerTeamId).toBeNull();
    expect(scoreOptions({ ...ab, phase: "TIEBREAKER" })).toEqual([win]);
    expect(scoreOptions({ ...ab, phase: "PLAYOFF" })).toEqual([]);
    expect(scoreOptions({ ...ab, forfeit: true })).toEqual([]);
    expect(scoreOptions({ ...ab, bestOf: 3, awayScore: 1 })).toEqual([{ homeScore: 1, awayScore: 2 }, { homeScore: 2, awayScore: 1 }]);
  });

  it("keeps unrelated picks when completing a team's results and leaves impossible outcomes alone", () => {
    const input = setup();
    const state = { ...blank(), results: new Map([["CD", draw]]) };
    input.matches[0].homeScore = 1;
    const { options } = projectScenario(input, state);
    expect([...sweep(options, state, true).results]).toEqual([["CD", draw], ["AB", win]]);
    expect([...sweep(options, state, false).results]).toEqual([["CD", draw]]);
    expect(sweep(options, { ...state, focus: "B" }, false).results.get("AB")).toEqual(win);
  });

  it("round trips compact scores in any fixture order and rejects stale and malformed codes", () => {
    const input = setup();
    const codec = simulationCodec(input);
    const state = { focus: "B", results: new Map([["AB", win], ["EF", draw]]), bracket: new Map([["0011223344556677", win]]) };
    const url = new URL(codec.href(state), "https://league.test");
    const p = url.searchParams.get("p")!;
    const b = url.searchParams.get("b")!;
    expect(url.pathname).toBe("/schedule");
    expect(url.searchParams.get("whatif")).toBe("B");
    const reordered = simulationCodec({ ...input, matches: input.matches.toReversed() });
    expect(reordered.read(p, b)).toEqual({ results: state.results, bracket: state.bracket, stale: false });
    expect(codec.read(p + ".badcode", "xx").stale).toBe(true);
    expect(codec.read(p + "." + p.split(".")[1], b + "." + b).stale).toBe(true);
    input.matches[0].awayTeamId = "Q";
    expect(simulationCodec(input).read(p).results.size).toBe(0);
    expect(simulationCodec(input).read(p).stale).toBe(true);
  });
});
