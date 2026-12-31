import { describe, expect, it } from "vitest";
import {
  bracketResults, bracketSeries, bracketStandings, fillBracket, keptPicks, parseBracketPicks, parseFivePicks,
  playoffGamesLock, playoffGamesOpen, teamsOut, type BracketPicks, type PlayoffGameMatch,
} from "./bracket-pickem";
import { DOUBLE_BRACKET, doubleEliminationOpeners } from "./double-elimination";

const NOW = new Date("2027-01-02T20:00:00Z");
const series = (slot: string | null, home: string, away: string, winner: string | null = null, over: Partial<PlayoffGameMatch> = {}): PlayoffGameMatch => ({
  id: `${slot}-${home}`, phase: "PLAYOFF", bracketSlot: slot, homeTeamId: home, awayTeamId: away, winnerTeamId: winner,
  status: winner ? "COMPLETED" : "SCHEDULED", scheduledAt: new Date("2027-01-03T20:00:00Z"), ...over,
});
const four = [series("R0M0", "a", "d"), series("R0M1", "b", "c")];
const eight = [["a", "h"], ["d", "e"], ["b", "g"], ["c", "f"]].map(([h, w], i) => series(`R0M${i}`, h, w));

describe("when the playoff games are open", () => {
  it("closes both at the first kickoff, or once any series is live or done", () => {
    expect(playoffGamesOpen(four, NOW)).toBe(true);
    expect(playoffGamesOpen([], NOW)).toBe(false);
    expect(playoffGamesOpen([four[0], series("R0M1", "b", "c", null, { scheduledAt: NOW })], NOW)).toBe(false);
    expect(playoffGamesOpen([four[0], series("R0M1", "b", "c", null, { status: "LIVE" })], NOW)).toBe(false);
    expect(playoffGamesOpen([series("R0M0", "a", "d", "a"), four[1]], NOW)).toBe(false);
    expect(playoffGamesOpen([series("R0M0", "a", "d", null, { scheduledAt: null })], NOW)).toBe(true);
  });
  it("locks at the earliest kickoff that has a time", () => {
    const early = new Date("2027-01-03T18:00:00Z");
    expect(playoffGamesLock([four[0], series("R0M1", "b", "c", null, { scheduledAt: early })])).toBe(early.getTime());
    expect(playoffGamesLock([series("R0M0", "a", "d", null, { scheduledAt: null })])).toBeNull();
  });
});

describe("the series to call", () => {
  it("covers the whole draw, worth more the later it gets", () => {
    const draw = bracketSeries(eight)!;
    expect(draw.map((s) => [s.code, s.points])).toEqual([
      ["R0M0", 1], ["R0M1", 1], ["R0M2", 1], ["R0M3", 1], ["R1M0", 2], ["R1M1", 2], ["R2M0", 4],
    ]);
    expect(draw[0]).toMatchObject({ home: "a", away: "h", from: null });
    expect(draw[4]).toMatchObject({ home: null, away: null, from: ["W:R0M0", "W:R0M1"] });
    expect(draw[6].final).toBe(true);
  });
  it("is the same draw once later rounds exist, and none for a bracket with no slots", () => {
    expect(bracketSeries([...eight, series("R1M0", "a", "d")])).toEqual(bracketSeries(eight));
    expect(bracketSeries([series(null, "a", "b")])).toBeNull();
  });
});

describe("filling the bracket in", () => {
  const draw = bracketSeries(eight)!;
  const all: BracketPicks = { R0M0: "a", R0M1: "e", R0M2: "b", R0M3: "f", R1M0: "e", R1M1: "b", R2M0: "e" };
  it("sends each pick on, and is complete with one for every series", () => {
    const filled = fillBracket(draw, all);
    expect(filled[4]).toMatchObject({ home: "a", away: "e", pick: "e" });
    expect(filled[6]).toMatchObject({ home: "e", away: "b", pick: "e" });
    expect(keptPicks(filled)).toEqual({ picks: all, complete: true });
  });
  it("clears what hung on a changed pick, and refuses a team that isn't there", () => {
    const kept = keptPicks(fillBracket(draw, { ...all, R0M1: "d" }));
    expect(kept.complete).toBe(false);
    expect(kept.picks).toEqual({ R0M0: "a", R0M1: "d", R0M2: "b", R0M3: "f", R1M1: "b" });
    expect(fillBracket(draw, { R0M0: "zz", constructor: "a" })[0].pick).toBeNull();
  });
});

describe("scoring brackets", () => {
  const draw = bracketSeries(four)!;
  const played = [series("R0M0", "a", "d", "a"), series("R0M1", "b", "c", "c"), series("R1M0", "a", "c", "a", { phase: "FINAL" })];
  it("adds the points of every right call, and equal points share a place", () => {
    const entries = [
      { userId: "x", picks: { R0M0: "a", R0M1: "b", R1M0: "a" } },
      { userId: "y", picks: { R0M0: "d", R0M1: "c", R1M0: "c" } },
      { userId: "z", picks: { R0M0: "a", R0M1: "b", R1M0: "b" } },
    ];
    expect(bracketStandings(draw, entries, bracketResults(played)).map((r) => [r.userId, r.place, r.points, r.correct, r.decided, r.championId]))
      .toEqual([["x", 1, 5, 2, 3, "a"], ["y", 2, 1, 1, 3, "c"], ["z", 2, 1, 1, 3, "b"]]);
  });
  it("counts only finished series, and a team is out after one loss", () => {
    const live = [played[0], series("R0M1", "b", "c", null, { status: "LIVE" })];
    expect([...bracketResults(live)]).toEqual([["R0M0", "a"]]);
    expect([...teamsOut(live)]).toEqual(["d"]);
  });
});

describe("double elimination", () => {
  const seeds = ["a", "b", "c", "d", "e", "f", "g", "h"];
  const openers = doubleEliminationOpeners(seeds, true).map((pair) => series(pair.slot, pair.home, pair.away));
  const slotOf = (code: string) => `R${code === "GF" ? 5 : 6}M0:${code}!`;
  it("calls fourteen series, and the reset isn't one of its own", () => {
    const draw = bracketSeries(openers)!;
    expect(draw).toHaveLength(DOUBLE_BRACKET.length - 1);
    expect(draw.filter((s) => s.final).map((s) => s.code)).toEqual(["GF"]);
    const filled = fillBracket(draw, { UQF1: openers[0].homeTeamId, UQF4: openers[3].homeTeamId });
    expect(filled.find((s) => s.code === "LR1")).toMatchObject({ home: openers[0].awayTeamId, away: openers[3].awayTeamId });
  });
  it("waits for the reset before naming a champion, and lets a team lose once", () => {
    const upper = series(slotOf("GF"), "a", "b", "b");
    expect(bracketResults([upper]).has("GF")).toBe(false);
    expect(teamsOut([upper]).has("a")).toBe(false);
    const settled = [upper, series(slotOf("RESET"), "a", "b", "a", { phase: "FINAL" })];
    expect(bracketResults(settled).get("GF")).toBe("a");
    expect([...bracketResults(settled).keys()]).toEqual(["GF"]);
    const clean = [series(slotOf("GF"), "a", "b", "a", { phase: "FINAL" })];
    expect(bracketResults(clean).get("GF")).toBe("a");
    expect([...teamsOut(clean)]).toEqual(["b"]);
  });
});

describe("saved picks", () => {
  it("reads what it wrote and nothing else", () => {
    expect(parseBracketPicks('{"R0M0":"a","R0M1":3}')).toEqual({ R0M0: "a" });
    expect(parseFivePicks('["a",1,"b"]')).toEqual(["a", "b"]);
    for (const raw of ["", "nope", "null", "7"]) {
      expect(parseBracketPicks(raw)).toEqual({});
      expect(parseFivePicks(raw)).toEqual([]);
    }
    expect(parseBracketPicks("[]")).toEqual({});
    expect(parseFivePicks("{}")).toEqual([]);
  });
});
