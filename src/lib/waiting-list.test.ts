import { describe, expect, it } from "vitest";
import {
  captainTodoRow,
  checkinWaiting,
  matchIdOfHref,
  orderWaiting,
  picksRow,
  teamCheckinsRow,
  waitingCountLabel,
  type WaitingKind,
  type WaitingRow,
} from "./waiting-list";

const HOUR = 3_600_000;
const match = { matchId: "m1", roundLabel: "Week 6", opponentName: "Dire Straits" };

describe("captainTodoRow", () => {
  it("names the one player who needs cover, and counts any more", () => {
    const one = captainTodoRow({
      ...match,
      todo: { kind: "uncovered", names: ["Sam"], emptySeats: 0, offers: 0 },
    });
    expect(one).toMatchObject({
      kind: "uncovered",
      title: "Sam needs a standin",
      detail: "Week 6 vs Dire Straits",
      href: "/standins?match=m1",
      cta: "Find one",
    });
    const seat = captainTodoRow({
      ...match,
      todo: { kind: "uncovered", names: [], emptySeats: 1, offers: 2 },
    });
    expect(seat.title).toBe("1 seat needs a standin");
    expect(seat.detail).toBe("Week 6 vs Dire Straits · 2 can play");
    expect(seat.cta).toBe("Pick one");
    expect(
      captainTodoRow({
        ...match,
        todo: { kind: "uncovered", names: ["Sam"], emptySeats: 1, offers: 0 },
      }).title,
    ).toBe("2 seats need standins");
  });

  it("sends time changes to the match's Reschedule card with their times", () => {
    const answer = captainTodoRow({
      ...match,
      todo: { kind: "answer-ready-check", proposerName: "Kay", times: [1, 2] },
    });
    expect(answer).toMatchObject({
      kind: "new-time",
      times: [1, 2],
      href: "/matches/m1#match-reschedule",
    });
    const lock = captainTodoRow({
      ...match,
      todo: { kind: "lock-in", timeMs: 5, readyTotal: 9, seatTotal: 10 },
    });
    expect(lock).toMatchObject({ kind: "lock-in", times: [5], cta: "Lock it in" });
  });

  it("says who asked for which standin, or how many asked", () => {
    const todo = { kind: "standin-request", requesterName: "Kay", standinName: "Lee" } as const;
    expect(captainTodoRow({ ...match, todo: { ...todo, count: 1 } })).toMatchObject({
      title: "Standin request",
      detail: "Kay wants Lee · Week 6 vs Dire Straits",
    });
    expect(captainTodoRow({ ...match, todo: { ...todo, count: 2 } })).toMatchObject({
      title: "2 standin requests",
      detail: "Week 6 vs Dire Straits",
    });
  });
});

describe("teamCheckinsRow", () => {
  it("leaves the captain out: their own check-in is another row", () => {
    expect(teamCheckinsRow({ ...match, waiting: ["you"] })).toBeNull();
    expect(teamCheckinsRow(null)).toBeNull();
    expect(teamCheckinsRow({ ...match, waiting: ["you", "Sam"] })?.title).toBe(
      "1 teammate hasn't checked in",
    );
    expect(teamCheckinsRow({ ...match, waiting: ["Al", "Sam"] })).toMatchObject({
      title: "2 teammates haven't checked in",
      href: "/captains#needs-you",
    });
  });
});

describe("picksRow", () => {
  it("counts the picks and opens the one that locks first", () => {
    expect(picksRow({ due: [] })).toBeNull();
    expect(picksRow({ due: [{ id: "a", lockMs: 1 }] })).toMatchObject({
      title: "1 pick to make",
      detail: "Locks at kickoff",
    });
    expect(
      picksRow({ due: [{ id: "b", lockMs: 9 }, { id: "a", lockMs: 4 }] }),
    ).toMatchObject({ title: "2 picks to make", times: [4], href: "/pickem#pick-a" });
  });
});

describe("orderWaiting", () => {
  const row = (kind: WaitingKind, key: string, times: number[] = []): WaitingRow => ({
    key, kind, matchId: null, title: "", detail: "", times, href: "/", cta: "",
  });
  it("puts the viewer's own seat first and picks last, soonest first within a kind", () => {
    const ordered = orderWaiting([
      row("picks", "p", [1]),
      row("uncovered", "u2"),
      row("uncovered", "u1"),
      row("new-time", "late", [9]),
      row("new-time", "soon", [3]),
      row("checkin", "c", [99]),
    ]);
    expect(ordered.map((r) => r.key)).toEqual(["c", "soon", "late", "u1", "u2", "p"]);
  });
});

describe("checkinWaiting", () => {
  const nowMs = 1_000 * HOUR;
  const at = (hours: number, answered = false) =>
    checkinWaiting({ kickoffMs: nowMs + hours * HOUR, answered, nowMs });
  it("waits from a day before kickoff until kickoff, and never once answered", () => {
    expect(at(24)).toBe(true);
    expect(at(24.1)).toBe(false);
    expect(at(0)).toBe(true);
    expect(at(-0.1)).toBe(false);
    expect(at(2, true)).toBe(false);
    expect(checkinWaiting({ kickoffMs: null, answered: false, nowMs })).toBe(false);
  });
});

it("reads the match out of a link", () => {
  expect(matchIdOfHref("/matches/abc#match-reschedule")).toBe("abc");
  expect(matchIdOfHref("/matches/a%20b")).toBe("a b");
  expect(matchIdOfHref("/standins?match=abc")).toBeNull();
});

it("counts in words", () => {
  expect(waitingCountLabel(1)).toBe("1 thing");
  expect(waitingCountLabel(3)).toBe("3 things");
});
