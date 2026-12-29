import { describe, expect, it } from "vitest";
import { projectPlayoffField } from "./playoff-field";
import { rootingGuideHref } from "./rooting-link";

const season = { status: "REGULAR_SEASON", isActive: true };
const team = (id: string, groupKey: string | null = null, withdrawn = false) => ({ id, groupKey, withdrawn });
const field = (teams: ReturnType<typeof team>[]) => projectPlayoffField(teams, [], { formatConfig: null });
const eligible = field([team("a"), team("b"), team("c"), team("d", null, true)]);
const fixture = { phase: "REGULAR", status: "SCHEDULED", homeTeamId: "a", awayTeamId: "b" };

describe("rooting guide links", () => {
  it("offers a spectator link and follows a team watching someone else's game", () => {
    expect(rootingGuideHref(season, eligible, [fixture])).toBe("/schedule?whatif=1#sim-rooting");
    expect(rootingGuideHref(season, eligible, [{ ...fixture, status: "LIVE" }], "c")).toBe("/schedule?whatif=c#sim-rooting");
    expect(rootingGuideHref(season, eligible, [fixture], "a")).toBeNull();
    expect(rootingGuideHref(season, eligible, [fixture], "b")).toBeNull();
  });

  it("hides archived and out-of-phase seasons and excludes withdrawn teams", () => {
    expect(rootingGuideHref({ ...season, isActive: false }, eligible, [fixture])).toBeNull();
    for (const status of ["SIGNUPS", "DRAFT", "PLAYOFFS", "COMPLETE"]) {
      expect(rootingGuideHref({ ...season, status }, eligible, [fixture])).toBeNull();
    }
    expect(rootingGuideHref(season, field([team("a"), team("b")]), [fixture])).toBeNull();
    expect(rootingGuideHref(season, eligible, [{ ...fixture, homeTeamId: "d" }])).toBeNull();
    expect(rootingGuideHref(season, eligible, [fixture], "d")).toBeNull();
  });

  it("only links a team to other regular series in its own group", () => {
    const grouped = field([
      team("a", "A"), team("b", "A"), team("c", "A"), team("d", "A"),
      team("e", "B"), team("f", "B"), team("g", "B"), team("h", "B"),
    ]);
    expect(rootingGuideHref(season, grouped, [fixture], "c")).toBe("/schedule?whatif=c#sim-rooting");
    expect(rootingGuideHref(season, grouped, [fixture], "e")).toBeNull();
    expect(rootingGuideHref(season, grouped, [{ ...fixture, awayTeamId: "f" }])).toBeNull();
    expect(rootingGuideHref(season, grouped, [
      fixture, { ...fixture, phase: "TIEBREAKER" },
    ])).toBeNull();
  });

  it("requires an open regular fixture", () => {
    expect(rootingGuideHref(season, eligible, [])).toBeNull();
    expect(rootingGuideHref(season, eligible, [
      { ...fixture, status: "COMPLETED" },
      { ...fixture, forfeit: true },
      { ...fixture, phase: "TIEBREAKER" },
      { ...fixture, phase: "PLAYOFF" },
    ])).toBeNull();
  });
});
