import { describe, expect, it } from "vitest";
import { finalScoreChoices, scorePreviewError, scoreRevision, weekBaseline, weekMoves } from "./admin-fixture-review";
import { playedSeriesFinalError } from "./standings";

const when = new Date("2026-04-05T18:00:00Z");
const fixture = (id: string, scheduledAt: Date | null = when) => ({ id, scheduledAt, scheduleRevision: 1 });

describe("admin match review", () => {
  it("only previews changed dates, including matches without a time", () => {
    const night = new Date(when.getTime() + 3600000);
    const current = [fixture("a"), fixture("b"), fixture("c", night), fixture("d", null)];
    const baseline = weekBaseline(current);
    expect(baseline).toBe(when.getTime());
    const later = [fixture("e", new Date("2026-04-12T18:00:00Z")), fixture("f", null)];
    const plan = weekMoves(current, later, baseline, night);
    expect(plan.moves.map(move => move.match.id)).toEqual(["a", "b", "d", "e"]);
    expect(plan.laterMoves[0].scheduledAt.toISOString()).toBe("2026-04-12T19:00:00.000Z");
    expect(weekMoves(current.slice().reverse(), later, baseline, night).revision).toBe(plan.revision);
    expect(weekMoves(current, [], baseline, night).revision).not.toBe(plan.revision);
    expect(weekMoves(current, later, undefined, night).laterMoves).toEqual([]);
    expect(weekMoves(current, later, baseline, when).laterMoves).toEqual([]);
  });
  it("previews all valid played scores, while reserving partial scores for rulings", () => {
    for (const n of [1, 2, 3, 5]) {
      const options = finalScoreChoices(n);
      for (let home = 0; home <= n; home++) {
        for (let away = 0; away <= n; away++) {
          expect(options.some(([a, b]) => a === home && b === away)).toBe(!playedSeriesFinalError(n, home, away));
        }
      }
    }
    expect(scorePreviewError(2, 1, 0, true, false, 1, 0)).toBeNull();
    expect(scorePreviewError(2, 1, 0, true, false, 0, 1)).toMatch(/imported/);
    expect(scorePreviewError(3, 1, 1, true, true, 0, 0)).toMatch(/winner/);
  });
  it("detects a changed imported game even with the same score", () => {
    const match = {
      ...fixture("a"), homeTeamId: "a", awayTeamId: "b", status: "LIVE", bestOf: 2,
      homeScore: 1, awayScore: 0, forfeit: false, winnerTeamId: null,
      games: [{ id: "g1", winnerTeamId: "a" }],
    };
    expect(scoreRevision(match)).not.toBe(scoreRevision({ ...match, games: [{ id: "g2", winnerTeamId: "a" }] }));
  });
});
