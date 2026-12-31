import { describe, expect, it } from "vitest";
import {
  evaluateHonorWeeks,
  HONOR_ISSUE_TEXT,
  HONOR_WEEK_STATE,
  HONORS_SETTLE_MS,
  missingGamesNote,
  isNoPerformanceHonorWeek,
  type HonorReadinessMatchInput,
} from "./honors-readiness";
import { weeklyHonors } from "./honors";

function players(home: string, away: string) {
  return JSON.stringify([
    ...Array.from({ length: 5 }, (_, index) => ({
      accountId: index + 1,
      userId: `home-${index}`,
      teamId: home,
      heroId: index + 1,
      isRadiant: true,
      kills: 10,
      deaths: 2,
      assists: 8,
    })),
    ...Array.from({ length: 5 }, (_, index) => ({
      accountId: index + 101,
      userId: `away-${index}`,
      teamId: away,
      heroId: index + 101,
      isRadiant: false,
      kills: 2,
      deaths: 10,
      assists: 4,
    })),
  ]);
}

function match(
  overrides: Partial<HonorReadinessMatchInput> = {},
): HonorReadinessMatchInput {
  const homeTeamId = overrides.homeTeamId ?? "home";
  const awayTeamId = overrides.awayTeamId ?? "away";
  return {
    id: "match-1",
    week: 1,
    phase: "REGULAR",
    status: "COMPLETED",
    homeTeamId,
    awayTeamId,
    homeScore: 1,
    awayScore: 0,
    forfeit: false,
    games: [
      {
        id: "game-1",
        radiantWin: true,
        radiantTeamId: homeTeamId,
        direTeamId: awayTeamId,
        winnerTeamId: homeTeamId,
        players: players(homeTeamId, awayTeamId),
      },
    ],
    ...overrides,
  };
}

describe("evaluateHonorWeeks", () => {
  it("publishes only a complete, attributed 5v5 regular slate", () => {
    const readiness = evaluateHonorWeeks([match()]);
    expect(readiness).toHaveLength(1);
    expect(readiness[0]).toMatchObject({
      week: 1,
      state: HONOR_WEEK_STATE.READY,
      issues: [],
    });
    expect(readiness[0].games).toHaveLength(1);
  });

  it("keeps an unfinished slate distinct from final data repair", () => {
    expect(evaluateHonorWeeks([match({ status: "LIVE" })])[0].state).toBe(
      HONOR_WEEK_STATE.IN_PROGRESS,
    );
    expect(evaluateHonorWeeks([match({ games: [] })])[0]).toMatchObject({
      state: HONOR_WEEK_STATE.AWAITING_BOX_SCORES,
      issues: expect.arrayContaining(["GAME_COUNT_MISMATCH"]),
    });
  });

  it("names each series that holds a week, and only those", () => {
    const [row] = evaluateHonorWeeks([
      match(),
      match({ id: "match-2", games: [] }),
      match({ id: "match-3", homeScore: 2 }),
    ]);
    expect(row.blockers.map((blocker) => blocker.matchId)).toEqual(["match-2", "match-3"]);
    expect(row.blockers[0].issues).toContain("GAME_COUNT_MISMATCH");
    for (const { issues } of row.blockers) {
      for (const issue of issues) {
        expect(row.issues).toContain(issue);
        expect(HONOR_ISSUE_TEXT[issue]).toBeTruthy();
      }
    }
    expect(evaluateHonorWeeks([match()])[0].blockers).toEqual([]);
  });

  it("rejects incomplete, duplicate, unattributed, or wrong-side box scores", () => {
    const base = match();
    const raw = JSON.parse(base.games[0].players) as Record<string, unknown>[];
    const cases = [
      raw.slice(0, 9),
      raw.map((line, index) =>
        index === 9 ? { ...line, userId: "home-0" } : line,
      ),
      raw.map((line, index) =>
        index === 0 ? { ...line, teamId: "away" } : line,
      ),
    ];
    for (const candidate of cases) {
      const readiness = evaluateHonorWeeks([
        match({
          games: [{ ...base.games[0], players: JSON.stringify(candidate) }],
        }),
      ])[0];
      expect(readiness.state).toBe(HONOR_WEEK_STATE.AWAITING_BOX_SCORES);
      expect(readiness.games).toEqual([]);
    }
  });

  // An unbooked fill-in from another roster (or a released player) is
  // imported with a userId and no teamId. One such line used to hold the whole
  // week, as it held Season 1's week 5.
  it("credits a league player with no team to the side they played on", () => {
    const base = match();
    const raw = JSON.parse(base.games[0].players) as Record<string, unknown>[];
    const fillIn = raw.map((line, index) =>
      index === 9 ? { ...line, userId: "fill-in", teamId: null } : line,
    );
    const readiness = evaluateHonorWeeks([
      match({ games: [{ ...base.games[0], players: JSON.stringify(fillIn) }] }),
    ])[0];
    expect(readiness).toMatchObject({ state: HONOR_WEEK_STATE.READY, issues: [] });
    expect(
      readiness.games[0].players.find((player) => player.userId === "fill-in"),
    ).toMatchObject({ teamId: "away" });
  });

  it("publishes the week when a fill-in has no league account, and never awards them", () => {
    const base = match();
    const raw = JSON.parse(base.games[0].players) as Record<string, unknown>[];
    const outsider = raw.map((line, index) =>
      index === 0 ? { ...line, userId: null, teamId: null, kills: 40, deaths: 0 } : line,
    );
    const [readiness] = evaluateHonorWeeks([
      match({ games: [{ ...base.games[0], players: JSON.stringify(outsider) }] }),
    ]);
    expect(readiness).toMatchObject({ state: HONOR_WEEK_STATE.READY, issues: [], blockers: [] });
    const honors = weeklyHonors(readiness.games, new Map());
    expect(honors.player?.userId).toBe("home-1");
    expect(honors.team).toMatchObject({ teamId: "home", gameWins: 1 });
  });

  describe("a series short of a box score", () => {
    const done = new Date("2026-12-01T00:00:00Z");
    const short = (overrides: Partial<HonorReadinessMatchInput> = {}) =>
      match({ homeScore: 2, completedAt: done, ...overrides });
    const later = done.getTime() + HONORS_SETTLE_MS + 1;

    it("holds the week until it settles, and always when nobody asks to settle", () => {
      for (const at of [undefined, null, later - 1]) {
        expect(evaluateHonorWeeks([short()], at)[0]).toMatchObject({
          state: HONOR_WEEK_STATE.AWAITING_BOX_SCORES, issues: expect.arrayContaining(["GAME_COUNT_MISMATCH"]),
        });
      }
    });

    it("settles a week later, counting the missing game's win but nobody's points", () => {
      const [row] = evaluateHonorWeeks([short()], later);
      expect(row).toMatchObject({
        state: HONOR_WEEK_STATE.READY, missingGames: 1, unrecordedWins: [["home", 1]],
      });
      expect(missingGamesNote(row)).toMatch(/^One game has no box score/);
      const counted = weeklyHonors(row.games, new Map(), row.unrecordedWins);
      const recorded = weeklyHonors(row.games, new Map());
      expect(counted.team).toEqual({ ...recorded.team, gameWins: 2 });
      expect(counted.player).toEqual(recorded.player);
    });

    it("still holds a week whose games contradict the score, or that isn't old in full", () => {
      const wrong = short({ homeScore: 0, awayScore: 2 });
      expect(evaluateHonorWeeks([wrong], later)[0].issues).toEqual(["RESULT_MISMATCH"]);
      const fresh = match({ id: "match-2", completedAt: new Date(later) });
      expect(evaluateHonorWeeks([short(), fresh], later)[0].state)
        .toBe(HONOR_WEEK_STATE.AWAITING_BOX_SCORES);
    });
  });

  it("rejects score/game winner mismatches", () => {
    const readiness = evaluateHonorWeeks([
      match({ homeScore: 0, awayScore: 1 }),
    ])[0];
    expect(readiness).toMatchObject({
      state: HONOR_WEEK_STATE.AWAITING_BOX_SCORES,
      issues: expect.arrayContaining(["RESULT_MISMATCH"]),
    });
  });

  it("rejects a non-forfeit 0–0 final", () => {
    const readiness = evaluateHonorWeeks([
      match({ homeScore: 0, awayScore: 0, games: [] }),
    ])[0];
    expect(readiness).toMatchObject({
      state: HONOR_WEEK_STATE.AWAITING_BOX_SCORES,
      issues: expect.arrayContaining(["GAME_COUNT_MISMATCH"]),
    });
  });

  it("allows a zero-game forfeit and validates any game a forfeit retains", () => {
    const unplayedForfeit = evaluateHonorWeeks([
      match({ forfeit: true, homeScore: 2, games: [] }),
    ])[0];
    expect(unplayedForfeit).toMatchObject({
      state: HONOR_WEEK_STATE.READY,
      games: [],
    });
    expect(isNoPerformanceHonorWeek(unplayedForfeit)).toBe(true);
    expect(isNoPerformanceHonorWeek(undefined)).toBe(false);
    expect(
      evaluateHonorWeeks([
        match({
          forfeit: true,
          games: [{ ...match().games[0], players: "not-json" }],
        }),
      ])[0].state,
    ).toBe(HONOR_WEEK_STATE.AWAITING_BOX_SCORES);

    const twoGames = [match().games[0], { ...match().games[0], id: "game-2" }];
    expect(
      evaluateHonorWeeks([
        match({ forfeit: true, homeScore: 1, awayScore: 0, games: twoGames }),
      ])[0],
    ).toMatchObject({
      state: HONOR_WEEK_STATE.AWAITING_BOX_SCORES,
      issues: expect.arrayContaining(["GAME_COUNT_MISMATCH"]),
    });
  });

  it("ignores postseason fixtures, even when they reuse the week number", () => {
    const readiness = evaluateHonorWeeks([
      match(),
      match({ id: "playoff", phase: "PLAYOFF", status: "SCHEDULED" }),
    ]);
    expect(readiness).toHaveLength(1);
    expect(readiness[0].state).toBe(HONOR_WEEK_STATE.READY);
  });
});
