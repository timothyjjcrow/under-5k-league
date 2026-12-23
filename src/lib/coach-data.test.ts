import { describe, expect, it } from "vitest";
import { coachAppearances } from "./coach-data";

const lines = Array.from({ length: 10 }, (_, i) => ({
  userId: "u" + i, teamId: i < 5 ? "a" : "b", isRadiant: i < 5,
  heroId: i + 1, accountId: 3000 + i, kills: 2, assists: 1, deaths: 1,
}));
const game = { id: "g", matchId: "m", dotaMatchId: "123", players: JSON.stringify(lines),
  startTime: 1800000000, durationSecs: 2000, radiantWin: true, radiantScore: 10, direScore: 10 };
const at = game.startTime * 1000;
const regs = new Map([
  ["u0", { userId: "u0", roles: "2,5", mmr: 2500 }],
  ["u1", { userId: "u1", roles: "2", mmr: 3100 }],
]);
const seat = { teamId: "a", userId: "u0", confirmedAt: new Date(at - 1), supersededAt: null, position: 4, mmr: 2850 };

describe("assigning role and rating for coach comparisons", () => {
  it("uses only an unambiguous confirmed seat at the actual game time", () => {
    const rows = coachAppearances(game, regs, [
      { ...seat, position: 3, confirmedAt: new Date(at + 1000) },
      { ...seat, position: 1, supersededAt: new Date(at) }, { ...seat, teamId: "b" }, seat,
    ]);
    expect(rows[0]).toMatchObject({ position: 4, positionSource: "planned", mmr: 2850, teamKills: 10 });
    expect(rows[1]).toMatchObject({ position: 2, positionSource: "signup", mmr: 3100 });
    expect(rows[5]).toMatchObject({ position: null, mmr: null, won: false });
    expect(coachAppearances(game, regs, [seat, seat])[0]).toMatchObject({ position: null, mmr: 2500 });
  });

  it("prefers actual play and stored rating snapshots, skips ambiguous positions", () => {
    const players = JSON.stringify([{ ...lines[0], playedPosition: 5, plannedPosition: 3, ratingSnapshot: 2800 }, ...lines.slice(1)]);
    expect(coachAppearances({ ...game, players }, regs, [seat])[0])
      .toMatchObject({ position: 5, positionSource: "played", mmr: 2800 });
    expect(coachAppearances(game, regs, [])[0]).toMatchObject({ position: null, positionSource: null });
    expect(coachAppearances({ ...game, radiantScore: 1 }, regs, [])[0].teamKills).toBeNull();
    expect(coachAppearances({ ...game, players: JSON.stringify(lines.slice(1)) }, regs, [])).toEqual([]);
  });
});
