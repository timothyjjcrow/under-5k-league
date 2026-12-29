import { beforeEach, describe, expect, it, vi } from "vitest";
import { STREAM_NIGHT_MS } from "./match-stream";
import { formatLeagueMatchTime } from "./match-time";
import { getTvGuide } from "./tv-guide";

const reads = vi.hoisted(() => ({
  activeSeason: vi.fn(),
  matches: vi.fn(),
  teams: vi.fn(),
}));
vi.mock("./season", () => ({ getActiveSeason: reads.activeSeason }));
vi.mock("./queries", () => ({ getSeasonMatches: reads.matches }));
vi.mock("./prisma", () => ({ prisma: { team: { findMany: reads.teams } } }));

const now = Date.parse("2026-12-19T22:00:00Z");
const season = { id: "s1", isActive: true, status: "REGULAR_SEASON", name: "Season One", formatConfig: null };
const team = (id: string, groupKey: string | null = null) => ({
  id, name: `Team ${id}`, logoUrl: `/team-logos/${id}`, groupKey, withdrawn: false, captainId: "private",
});
const match = {
  id: "m1", homeTeamId: "a", awayTeamId: "b", phase: "REGULAR", week: 2, bestOf: 2, bracketSlot: null,
  status: "SCHEDULED", scheduledAt: new Date(now), homeScore: 0, awayScore: 0, winnerTeamId: null,
  forfeit: false, lobbyPassword: "private",
};

beforeEach(() => {
  vi.clearAllMocks();
  reads.activeSeason.mockResolvedValue(season);
  reads.teams.mockResolvedValue([team("a"), team("b")]);
  reads.matches.mockResolvedValue([]);
});

describe("TV guide", () => {
  it("keeps pre-season data off the guide without loading rosters or matches", async () => {
    for (const s of [null, { ...season, status: "SIGNUPS" }, { ...season, status: "DRAFT" }]) {
      reads.activeSeason.mockResolvedValue(s);
      expect(await getTvGuide(now)).toEqual({ seasonName: s?.name ?? null, groups: [], fixtures: [] });
    }
    expect(reads.matches).not.toHaveBeenCalled();
    expect(reads.teams).not.toHaveBeenCalled();
  });

  it("orders scheduled fixtures by kickoff and includes public crests through the end of the sharing window", async () => {
    const earlier = new Date(now - STREAM_NIGHT_MS + 1);
    reads.matches.mockResolvedValue([
      { ...match, id: "later", scheduledAt: new Date(now + 7 * 24 * 60 * 60_000) },
      match,
      { ...match, id: "started", scheduledAt: earlier, status: "LIVE" },
      { ...match, id: "old", scheduledAt: new Date(now - STREAM_NIGHT_MS) },
      { ...match, id: "final", phase: "FINAL" },
      { ...match, id: "tbd", scheduledAt: null },
      { ...match, id: "missing", homeTeamId: "missing" },
      { ...match, id: "ruled", forfeit: true },
    ]);
    const result = await getTvGuide(now);
    expect(result.seasonId).toBe(season.id);
    expect(reads.matches).toHaveBeenCalledWith(season.id);
    expect(reads.teams).toHaveBeenCalledWith({
      where: { seasonId: season.id },
      select: { id: true, name: true, logoUrl: true, groupKey: true, withdrawn: true },
    });
    expect(result.fixtures.map((m) => m.id)).toEqual(["started", "m1", "later"]);
    expect(result.fixtures[0]).toEqual({
      id: "started", round: "Week 2", bestOf: 2, scheduledAt: earlier.toISOString(),
      scheduledLabel: formatLeagueMatchTime(earlier, "full"),
      home: { id: "a", name: "Team a", logoUrl: "/team-logos/a" },
      away: { id: "b", name: "Team b", logoUrl: "/team-logos/b" },
    });
    expect(JSON.parse(JSON.stringify(result))).toEqual(result);
    expect(JSON.stringify(result)).not.toContain("private");
    expect(result.groups[0].rows.map((r) => r.place)).toEqual(["–", "–"]);
  });

  it("offers the rooting guide to spectators while regular games remain even without a cast", async () => {
    reads.teams.mockResolvedValue([team("a"), team("b"), team("c"), team("d")]);
    reads.matches.mockResolvedValue([{ ...match, scheduledAt: null }]);
    const guide = await getTvGuide(now);
    expect(guide.fixtures).toEqual([]);
    expect(guide.rootingHref).toBe("/schedule?whatif=1#sim-rooting");
    reads.matches.mockResolvedValue([{ ...match, status: "COMPLETED" }]);
    expect((await getTvGuide(now)).rootingHref).toBeUndefined();
    reads.matches.mockResolvedValue([match]);
    reads.activeSeason.mockResolvedValue({ ...season, status: "PLAYOFFS" });
    expect((await getTvGuide(now)).rootingHref).toBeUndefined();
  });

  it("uses each group's own table, keeping ties and ruling points in the count", async () => {
    reads.teams.mockResolvedValue([
      team("a", "A"), team("b", "A"), team("c", "B"), { ...team("d", "B"), withdrawn: true },
    ]);
    reads.matches.mockResolvedValue([
      { ...match, status: "COMPLETED", homeScore: 1, awayScore: 1 },
      { ...match, id: "m2", status: "COMPLETED", forfeit: true, homeTeamId: "c", awayTeamId: "d",
        homeScore: 2, awayScore: 0, winnerTeamId: "c" },
    ]);
    const { fixtures, groups } = await getTvGuide(now);
    expect(fixtures).toEqual([]);
    expect(groups.map((g) => g.label)).toEqual(["Group A standings", "Group B standings"]);
    expect(groups[0].rows.map((r) => [r.place, r.points, r.draws])).toEqual([["=1", 1, 1], ["=1", 1, 1]]);
    expect(groups[1].rows[0]).toMatchObject({ id: "c", place: "1", wins: 1, points: 3 });
    expect(groups[1].rows[1]).toMatchObject({ id: "d", losses: 1, withdrawn: true });
  });

  it("switches to the knockout bracket in playoffs and closes the guide at season end", async () => {
    reads.activeSeason.mockResolvedValue({ ...season, status: "PLAYOFFS" });
    reads.matches.mockResolvedValue([
      match,
      { ...match, id: "f", phase: "FINAL", bestOf: 5 },
    ]);
    expect((await getTvGuide(now)).fixtures).toEqual([
      expect.objectContaining({ id: "f", round: "Grand final", bestOf: 5 }),
    ]);
    reads.activeSeason.mockResolvedValue({ ...season, status: "COMPLETE" });
    expect((await getTvGuide(now)).fixtures).toEqual([]);
  });
});
