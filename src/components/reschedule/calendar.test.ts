import { describe, expect, it } from "vitest";
import type { ReadyAnswer, ReadyCheckSideView } from "@/lib/reschedule-ready-check";
import { coverClashes, discordTimeDraft, lockImpact, timeProblem, type ProposalCalendar } from "./calendar";

const hour = 3_600_000;
const start = Date.UTC(2026, 11, 15, 2);
const calendar: ProposalCalendar = {
  week: 5,
  fixturesMs: [start],
  scrimsMs: [start + 24 * hour],
  cover: [],
};
const limits = { calendar, minTs: start - 48 * hour, maxTs: start + 72 * hour, kickoffMs: start - 24 * hour };

describe("captain time preview", () => {
  it("matches the strict fixture and inclusive scrim boundaries in either direction", () => {
    for (const sign of [-1, 1]) {
      const edge = start + sign * 4 * hour;
      expect(timeProblem(edge, limits)).toBeNull();
      expect(timeProblem(edge - sign, limits)).toMatch(/another match/);
      expect(timeProblem(edge + 24 * hour, limits)).toMatch(/booked scrim/);
      expect(timeProblem(edge + 24 * hour + sign, limits)).toBeNull();
    }
  });

  it("rejects the same kickoff, past times and entries beyond the deadline or sanity horizon", () => {
    expect(timeProblem(limits.kickoffMs, limits)).toMatch(/current kickoff/);
    expect(timeProblem(limits.minTs - 1, limits)).toMatch(/future/);
    expect(timeProblem(limits.maxTs, limits)).toBeNull();
    expect(timeProblem(limits.maxTs + 1, limits)).toMatch(/season/);
    expect(timeProblem(start + 365 * 24 * hour, { ...limits, maxTs: null })).toMatch(/year/);
  });

  it("flags double-booked standins once without blocking a move, including unscheduled cover that week", () => {
    const booked = {
      ...calendar,
      fixturesMs: [],
      cover: [
        { name: "One", week: 6, kickoffMs: start + hour },
        { name: "One", week: 5, kickoffMs: start + 2 * hour },
        { name: "Two", week: 5, kickoffMs: null },
        { name: "Three", week: 6, kickoffMs: null },
        { name: "Four", week: 5, kickoffMs: start + 4 * hour },
      ],
    };
    expect(coverClashes(start, booked)).toEqual(["One", "Two"]);
    expect(timeProblem(start, { ...limits, calendar: booked })).toBeNull();
  });

  it("copies times as Discord timestamps with no recipients or mentions", () => {
    const draft = discordTimeDraft([start, start + hour], limits.kickoffMs);
    expect(draft).not.toContain("@");
    expect(draft.match(/<t:\d+:F>/g)).toEqual(
      [limits.kickoffMs, start, start + hour].map((ms) => `<t:${ms / 1000}:F>`),
    );
    expect(discordTimeDraft([start], null)).toContain("Would this time work for our match?");
  });
});

function side(answer: ReadyAnswer, me: boolean): ReadyCheckSideView {
  return {
    name: "Team",
    teamId: "one",
    need: 1,
    ready: answer === "ready" ? 1 : 0,
    out: answer === "out" ? 1 : 0,
    pending: answer === null ? 1 : 0,
    full: answer === "ready",
    seats: [{ answer, me, name: null, userId: null, avatar: null }],
  };
}

describe("locking a time early", () => {
  it("counts a seated captain’s lock as a yes only without a prior answer", () => {
    const away = side(null, false);
    expect(lockImpact({ home: side(null, true), away, myAnswer: null })).toEqual({
      waiting: 1, out: 0, own: expect.stringContaining("checks you in"),
    });
    expect(lockImpact({ home: side("out", true), away, myAnswer: "out" })).toEqual({
      waiting: 1, out: 1, own: expect.stringContaining("cover"),
    });
  });

  it("never counts the lock as a standin’s check-in", () => {
    expect(lockImpact({ home: side(null, false), away: side(null, false), myAnswer: null }))
      .toEqual({ waiting: 2, out: 0, own: null });
  });
});
