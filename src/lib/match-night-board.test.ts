import { describe, expect, it } from "vitest";
import {
  boardCounts,
  boardShown,
  boardState,
  currentGame,
  matchNight,
  nextNightOpensAt,
  nightWord,
  orderBoard,
  type BoardState,
} from "./match-night-board";

const HOUR = 3_600_000;
const now = Date.UTC(2026, 11, 28, 23, 0);
const match = (id: string, hours: number | null, status = "SCHEDULED") => ({
  id, status, week: 6,
  scheduledAt: hours === null ? null : new Date(now + hours * HOUR),
});
const ids = (rows: { id: string }[] | null) => rows?.map((m) => m.id) ?? null;

describe("matchNight", () => {
  it("starts an hour before the first kickoff and holds the whole night", () => {
    const later = match("c", 3.5);
    expect(ids(matchNight([later, match("a", 1), match("b", 1)], now))).toEqual(["a", "b", "c"]);
    expect(matchNight([match("a", 1.01), match("b", 1.01), later], now)).toBeNull();
  });

  it("keeps finished series until the last result, then gives the Week card back", () => {
    expect(ids(matchNight([match("a", -3, "COMPLETED"), match("b", -1, "LIVE")], now))).toEqual(["a", "b"]);
    expect(matchNight([match("a", -3, "COMPLETED"), match("b", -1, "COMPLETED")], now)).toBeNull();
  });

  it("gives up on a result eight hours late", () => {
    expect(matchNight([match("a", -8, "LIVE"), match("b", -8, "COMPLETED")], now)).toBeNull();
    expect(matchNight([match("a", -7.9, "LIVE"), match("b", -8, "COMPLETED")], now)).not.toBeNull();
  });

  it("leaves out other nights and series with no time", () => {
    expect(ids(matchNight([
      match("y1", -24, "COMPLETED"), match("y2", -24, "LIVE"),
      match("a", 0), match("b", 0.5), match("tomorrow", 24), match("unset", null),
    ], now))).toEqual(["a", "b"]);
  });

  it("prefers tonight over an afternoon still missing a result", () => {
    expect(ids(matchNight([
      match("p1", -7), match("p2", -7, "COMPLETED"), match("a", 1), match("b", 1),
    ], now))).toEqual(["a", "b"]);
  });

  it("leaves a night of one series to the Week card", () => {
    expect(matchNight([match("a", 0), match("b", 48)], now)).toBeNull();
  });
});

describe("nextNightOpensAt", () => {
  it("is an hour before the next night of two or more, for a page left open", () => {
    const rows = [match("p1", -30, "COMPLETED"), match("p2", -30, "COMPLETED"), match("alone", 24), match("a", 48), match("b", 50)];
    const opens = nextNightOpensAt(rows, now)!;
    expect(opens).toBe(now + 47 * HOUR);
    expect(matchNight(rows, opens - 1)).toBeNull();
    expect(ids(matchNight(rows, opens))).toEqual(["a", "b"]);
    expect(nextNightOpensAt(rows, opens)).toBeNull();
    expect(nextNightOpensAt([], now)).toBeNull();
  });
});

describe("boardState", () => {
  it("says only what is known once kickoff has passed", () => {
    expect(boardState(match("a", 1), false, now)).toBe("soon");
    expect(boardState(match("a", 0), false, now)).toBe("started");
    expect(boardState(match("a", 0), true, now)).toBe("live");
    expect(boardState(match("a", -1, "LIVE"), false, now)).toBe("live");
    expect(boardState(match("a", -1, "COMPLETED"), true, now)).toBe("final");
  });
});

const row = (state: BoardState, mine = false) => ({ state, mine });

it("puts the viewer's series first, then live, started, later, finals", () => {
  expect(orderBoard([
    row("final"), row("soon"), row("live"), row("soon", true), row("started"),
  ])).toEqual([row("soon", true), row("live"), row("started"), row("soon"), row("final")]);
  // Two of theirs in one night: the one being played leads.
  expect(orderBoard([row("final", true), row("live"), row("live", true)]))
    .toEqual([row("live", true), row("final", true), row("live")]);
});

describe("boardShown", () => {
  it("folds what isn't being played past four rows", () => {
    expect(boardShown([row("live"), row("live"), row("soon"), row("soon"), row("final"), row("final")])).toBe(4);
  });
  it("never folds a series being played, or one row alone", () => {
    expect(boardShown([...Array(6)].map(() => row("live")).concat(row("final"), row("final")))).toBe(6);
    expect(boardShown([...Array(5)].map(() => row("soon")))).toBe(5);
    expect(boardShown([row("soon")])).toBe(1);
  });
});

it("counts each state it has", () => {
  expect(boardCounts([row("live"), row("live"), row("final"), row("soon")])).toBe("2\u00a0live · 1\u00a0final · 1\u00a0to\u00a0come");
  expect(boardCounts([row("started")])).toBe("1\u00a0started");
});

it("calls an afternoon slate Today", () => {
  expect(nightWord(new Date("2026-12-28T23:00:00Z"), "America/New_York")).toBe("Tonight");
  expect(nightWord(new Date("2026-12-28T19:00:00Z"), "America/New_York")).toBe("Today");
  expect(nightWord(new Date("2026-12-28T23:30:00Z"), "Europe/Berlin")).toBe("Tonight");
});

it("names the game being played from the score", () => {
  const at = (homeScore: number, awayScore: number, bestOf: number) => ({ homeScore, awayScore, bestOf });
  expect(currentGame(at(1, 0, 2), "live")).toBe(2);
  expect(currentGame(at(1, 1, 3), "live")).toBe(3);
  expect(currentGame(at(1, 1, 2), "live")).toBeNull();
  expect(currentGame(at(0, 0, 1), "live")).toBeNull();
  expect(currentGame(at(0, 0, 3), "started")).toBeNull();
});
