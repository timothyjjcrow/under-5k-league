import { describe, expect, it } from "vitest";
import { rosterHero, rosterMatch } from "./team-directory";

const now = Date.parse("2026-12-11T19:00:00Z");
const fixture = {
  id: "series",
  phase: "REGULAR",
  week: 5,
  status: "SCHEDULED",
  scheduledAt: new Date(now + 3600_000),
  homeTeamId: "a",
  awayTeamId: "b",
  homeScore: 0,
  awayScore: 0,
  winnerTeamId: null,
  bracketSlot: null,
  forfeit: false,
};

describe("team directory match links", () => {
  it("links both participants to the same upcoming round and keeps other teams out", () => {
    const matches = [fixture, { ...fixture, id: "old", status: "LIVE", scheduledAt: new Date(0) }];
    for (const [team, opponent] of [["a", "b"], ["b", "a"]]) {
      expect(rosterMatch(team, matches, now, true, 0)).toEqual({
        id: "series",
        opponentId: opponent,
        round: "Week 5",
        state: "Next series",
        kickoff: fixture.scheduledAt,
        score: null,
      });
    }
    expect(rosterMatch("c", matches, now, true, 0)).toBeNull();
    expect(rosterMatch("a", matches, now, false, 0)).toBeNull();
  });

  it("shows a live or unfinished score from the team's side, never a fabricated kickoff", () => {
    const live = { ...fixture, status: "LIVE", scheduledAt: new Date(now), homeScore: 1 };
    expect(rosterMatch("b", [live], now, true, 0)).toMatchObject({
      state: "Live now", score: "0–1", kickoff: null,
    });
    expect(rosterMatch("a", [{ ...live, scheduledAt: new Date(0) }], now, true, 0))
      .toMatchObject({ state: "Unfinished", score: "1–0", kickoff: null });
    expect(rosterMatch("a", [{ ...fixture, scheduledAt: null }], now, true, 0))
      .toMatchObject({ state: "Time TBD", score: null, kickoff: null });
  });

  it("retains ruled results after the season and distinguishes tiebreakers", () => {
    const finished = { ...fixture, phase: "TIEBREAKER", status: "COMPLETED", homeScore: 2,
      winnerTeamId: "a", forfeit: true };
    expect(rosterMatch("b", [finished], now, false, 0)).toMatchObject({
      state: "Latest result", round: "Tiebreaker", score: "Lost 0–2 · Forfeit",
    });
    expect(rosterMatch("a", [finished], now, false, 0)?.score).toBe("Won 2–0 · Forfeit");
  });
});

describe("team banner", () => {
  it("counts each member once per hero, ignores non-members and breaks ties by roster order", () => {
    const registrations = [
      { userId: "other", favoriteHeroes: "Axe" },
      { userId: "player", favoriteHeroes: "Axe, Axe, Sven" },
      { userId: "captain", favoriteHeroes: "Lina, Sven" },
    ];
    expect(rosterHero(["captain", "player"], registrations)?.name).toBe("Sven");
    expect(rosterHero(["captain"], registrations)?.name).toBe("Lina");
    expect(rosterHero(["missing"], registrations)).toBeNull();
  });
});
