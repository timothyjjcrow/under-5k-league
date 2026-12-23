import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AUTO_SYNC } from "./constants";
import { STREAM_NIGHT_MS } from "./match-stream";
import { formatLeagueMatchTime } from "./match-time";
import { getOverlayFixtures } from "./overlay-fixtures";

const reads = vi.hoisted(() => ({ season: vi.fn(), teams: vi.fn(), matches: vi.fn() }));
vi.mock("./season", () => ({ getActiveSeason: reads.season }));
vi.mock("./prisma", () => ({
  prisma: { team: { findMany: reads.teams }, match: { findMany: reads.matches } },
}));

const season = { id: "s1", status: "REGULAR_SEASON", isActive: true };
const now = Date.parse("2026-12-21T01:00:00Z");
const hour = 3600_000;
const logo = `/team-logos/${"a".repeat(64)}.webp`;
const match = {
  id: "m1", homeTeamId: "a", awayTeamId: "b", phase: "REGULAR",
  status: "SCHEDULED", scheduledAt: new Date(now), completedAt: null,
  forfeit: false, lobbyPassword: "private",
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(Date, "now").mockReturnValue(now);
  reads.season.mockResolvedValue(season);
  reads.teams.mockResolvedValue([
    { id: "a", name: "Alpha", logoUrl: logo, captainId: "private" },
    { id: "b", name: "Bravo", logoUrl: "/api/unsafe.png", captainId: "private" },
  ]);
  reads.matches.mockResolvedValue([match]);
});
afterEach(() => { vi.restoreAllMocks(); });

describe("public overlay fixtures", () => {
  it("skips all matchup queries outside a published season", async () => {
    for (const active of [null, { ...season, status: "DRAFT" }, { ...season, status: "SIGNUPS" }]) {
      reads.season.mockResolvedValue(active);
      expect(await getOverlayFixtures()).toEqual([]);
    }
    expect(reads.teams).not.toHaveBeenCalled();
    expect(reads.matches).not.toHaveBeenCalled();
  });

  it("returns only the match link data, safe crests and a league-local kickoff", async () => {
    const result = await getOverlayFixtures();
    expect(reads.teams).toHaveBeenCalledWith({
      where: { seasonId: season.id }, select: { id: true, name: true, logoUrl: true },
    });
    expect(reads.matches).toHaveBeenCalledWith({
      where: { seasonId: season.id }, select: {
        id: true, homeTeamId: true, awayTeamId: true, phase: true, status: true,
        scheduledAt: true, completedAt: true, forfeit: true,
      },
    });
    expect(result).toEqual([{
      id: match.id, live: false, label: formatLeagueMatchTime(match.scheduledAt, "short"),
      home: { id: "a", name: "Alpha", logoUrl: logo },
      away: { id: "b", name: "Bravo", logoUrl: null },
    }]);
  });

  it("omits missing opponents, unusable links, rulings in progress and unpublished rounds", async () => {
    reads.matches.mockResolvedValue([
      { ...match, awayTeamId: "missing" }, { ...match, homeTeamId: "b" },
      { ...match, id: "league" }, { ...match, id: "channel" }, { ...match, id: "bad/id" },
      { ...match, forfeit: true }, { ...match, phase: "PLAYOFF" },
      { ...match, phase: "FINAL", status: "COMPLETED" }, { ...match, status: "DRAFT" },
    ]);
    expect(await getOverlayFixtures()).toEqual([]);
  });

  it("puts live games and tonight first without treating an elapsed kickoff or stalled series as live", async () => {
    reads.matches.mockResolvedValue([
      { ...match, id: "far", scheduledAt: new Date(now + 48 * hour) },
      { ...match, id: "untimed", scheduledAt: null },
      { ...match, id: "old", scheduledAt: new Date(now - STREAM_NIGHT_MS) },
      { ...match, id: "now" },
      { ...match, id: "live", status: "LIVE", scheduledAt: new Date(now - hour) },
      { ...match, id: "stalled", status: "LIVE", scheduledAt: new Date(now - AUTO_SYNC.WINDOW_HOURS * hour - 1) },
      { ...match, id: "near", scheduledAt: new Date(now + hour) },
      { ...match, id: "tonight", scheduledAt: new Date(now - hour) },
      { ...match, id: "finished", status: "COMPLETED", scheduledAt: new Date(now - 3 * hour) },
    ]);
    const fixtures = await getOverlayFixtures();
    expect(fixtures.map((f) => f.id)).toEqual([
      "live", "now", "tonight", "near", "far", "finished", "old", "stalled", "untimed",
    ]);
    expect(fixtures.filter((f) => f.live).map((f) => f.id)).toEqual(["live"]);
    expect(fixtures.find((f) => f.id === "stalled")?.label).toBe("Unfinished");
    expect(fixtures.at(-1)?.label).toBe("Time TBD");
    expect(reads.teams).toHaveBeenCalledTimes(1);
    expect(reads.matches).toHaveBeenCalledTimes(1);
  });

  it("keeps earlier public results in completion order through the active season's final", async () => {
    const finished = { ...match, status: "COMPLETED" };
    reads.matches.mockResolvedValue([
      { ...finished, id: "regular", scheduledAt: new Date(now - 50 * hour) },
      { ...finished, id: "playoff", phase: "PLAYOFF", completedAt: new Date(now - hour) },
      { ...match, id: "final", phase: "FINAL", scheduledAt: new Date(now + hour) },
      match,
    ]);
    reads.season.mockResolvedValue({ ...season, status: "PLAYOFFS" });
    expect((await getOverlayFixtures()).map((f) => f.id)).toEqual(["final", "playoff", "regular"]);
    reads.season.mockResolvedValue({ ...season, status: "COMPLETE" });
    expect((await getOverlayFixtures()).map((f) => f.id)).toEqual(["playoff", "regular"]);
  });
});
