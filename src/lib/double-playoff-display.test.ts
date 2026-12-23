import { describe, expect, it } from "vitest";
import { seedsFromFirstRound } from "./bracket-view";
import { resolveChampionPresentation } from "./champion-presentation";
import { doubleEliminationOpeners } from "./double-elimination";
import { myMatchPanel } from "./my-match-panel";
import { playoffMatchContext, playoffMatchContextText } from "./playoff-match-context";
import { playoffRunTile, teamPlayoffRun } from "./playoff-run";
import { playoffStatuses } from "./playoff-status";
import { bracketSeedLabels } from "./season-groups";

const ids = ["A1", "B1", "A2", "B2", "A3", "B3", "A4", "B4"];
const teams = ids.map((id) => ({ id, groupKey: id[0] }));

function game(slot: string, home: string, away: string, winner: string | null) {
  return {
    id: slot, bracketSlot: slot, week: 4, scheduledAt: null, createdAt: new Date(0),
    status: winner ? "COMPLETED" : "SCHEDULED",
    phase: slot.startsWith("R5") || slot.startsWith("R6") ? "FINAL" : "PLAYOFF",
    homeTeamId: home, awayTeamId: away, winnerTeamId: winner,
    homeScore: winner === home ? 2 : 0, awayScore: winner === away ? 2 : 0,
  };
}
const quarters = doubleEliminationOpeners(ids, true)
  .map(({ slot, home, away }) => game(slot, home, away, home));
const gf = game("R5M0:GF!", "A1", "B4", "B4");

function panel(teamId: string, matches: typeof quarters) {
  return myMatchPanel({
    userId: "me", seasonStatus: "PLAYOFFS", rosterTeamIds: [teamId],
    withdrawnTeamIds: new Set(), standin: false, championTeamId: null,
    matches, bookings: [], nowMs: 0,
  }).idle;
}

describe("double-elimination presentation", () => {
  it("preserves group places from the actual opener slots, even out of order", () => {
    const seeds = seedsFromFirstRound([...quarters].reverse());
    expect(ids.map((id) => seeds.get(id))).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    const labels = bracketSeedLabels(seeds, teams);
    expect(ids.map((id) => labels.get(id))).toEqual(ids);
  });

  it("keeps upper losers in contention until their lower loss", () => {
    const statuses = playoffStatuses(teams, quarters, null, 0);
    expect(statuses.get("B4")).toMatchObject({ kind: "through", nextRound: "Lower round 1 · Series 1" });
    expect(statuses.get("A1")).toMatchObject({ kind: "through", nextRound: "Upper semifinal 1" });
    expect(panel("B4", quarters)).toBe("through");
    expect(playoffRunTile(teamPlayoffRun("B4", quarters, null)!)).toMatchObject({
      value: "Lower round 1 · Series 1",
    });
    const lower = game("R1M2:LR1!", "B4", "B1", null);
    expect(teamPlayoffRun("B4", [...quarters, lower], null)).toMatchObject({ kind: "alive" });
    const played = [...quarters, game(lower.id, "B4", "B1", "B1")];
    expect(teamPlayoffRun("B4", played, null)).toMatchObject({ kind: "out" });
    expect(playoffStatuses(teams, played, null, 0).get("B4")).toMatchObject({ kind: "out" });
    expect(panel("B4", played)).toBe("season-over");
  });

  it("follows both paths including a lower winner facing a dropping semifinalist", () => {
    const context = playoffMatchContext(quarters[0], quarters)!;
    expect(playoffMatchContextText(context, (id) => id, "GGD2L")).toMatch(/B4 moved to the lower/);
    const lr1 = game("R1M2:LR1!", "B4", "B1", "B4");
    const usf2 = game("R1M1:USF2!", "A2", "A4", "A2");
    expect(playoffMatchContext(lr1, [...quarters, lr1, usf2])).toMatchObject({
      kind: "decided", opponent: { teamId: "A4" }, nextRound: "Lower round 2 · Series 1",
    });
    const ubf = game("R2M0:UBF!", "A1", "A2", "A1");
    expect(playoffMatchContext(ubf, [ubf, gf])).toMatchObject({
      nextRound: "Grand final", lowerRound: "Lower final", nextMatchId: gf.id,
    });
  });

  it("does not crown the lower winner until they win the reset", () => {
    const season = { status: "COMPLETE", championTeamId: "B4" };
    expect(resolveChampionPresentation(season, [gf]).championTeamId).toBeNull();
    expect(playoffMatchContext(gf, [gf])).toMatchObject({ kind: "reset-final", resetRequired: true });
    for (const id of ["A1", "B4"]) {
      expect(playoffStatuses(teams, [gf], null, 0).get(id))
        .toMatchObject({ kind: "through", nextRound: "Grand final reset" });
      expect(panel(id, [gf])).toBe("through");
    }
    const reset = game("R6M0:RESET!", "A1", "B4", "B4");
    const played = [...quarters, { ...gf, phase: "PLAYOFF" }, reset];
    expect(resolveChampionPresentation(season, played).authoritativeFinalId).toBe(reset.id);
    expect(teamPlayoffRun("A1", played, "B4")).toMatchObject({ kind: "runnerUp" });
    expect(teamPlayoffRun("B4", played, "B4")).toMatchObject({ kind: "champion" });
    const singleFinal = { ...gf, bracketSlot: "R5M0:GF" };
    expect(resolveChampionPresentation(season, [singleFinal]).championTeamId).toBe("B4");
  });
});
