import { expect, it, vi } from "vitest";
import { AUTO_SYNC } from "./constants";

const mocks = vi.hoisted(() => ({
  revision: "before-archive",
  findFirst: vi.fn(),
  matchFindFirst: vi.fn(),
  gameFindFirst: vi.fn(),
  highlightFindFirst: vi.fn(),
  hasOfficialChampion: vi.fn(),
  entries: new Map<string, unknown>(),
}));
vi.mock("./prisma", () => ({ prisma: {
  season: { findFirst: mocks.findFirst },
  match: { findFirst: mocks.matchFindFirst },
  game: { findFirst: mocks.gameFindFirst },
  highlight: { findFirst: mocks.highlightFindFirst },
} }));
vi.mock("./official-champion", () => ({
  hasOfficialChampion: mocks.hasOfficialChampion,
}));
vi.mock("./public-read-signals", () => ({
  getPublicReadSignals: async () => ({ publicGameRevision: mocks.revision }),
}));
vi.mock("./db-observability", () => ({ databaseDiagnostics: {
  refresh: vi.fn(), snapshotSize: vi.fn(),
} }));
vi.mock("next/cache", () => ({
  unstable_cache: (load: (...args: unknown[]) => Promise<unknown>, keys: string[]) =>
    async (...args: unknown[]) => {
      const key = JSON.stringify([keys, args]);
      if (!mocks.entries.has(key)) mocks.entries.set(key, await load(...args));
      return mocks.entries.get(key);
    },
}));

it("caches only public history existence and follows false → true → false revisions", async () => {
  mocks.findFirst.mockResolvedValue(null);
  const { getPublicHasHistory } = await import("./public-navigation");
  expect(await getPublicHasHistory(null)).toBe(false);
  expect(await getPublicHasHistory(null)).toBe(false);
  expect(mocks.findFirst).toHaveBeenCalledTimes(1);
  expect(mocks.findFirst).toHaveBeenCalledWith({
    where: { isActive: false }, select: { id: true },
  });

  mocks.findFirst.mockResolvedValue({ id: "archived-season" });
  mocks.revision = "after-archive";
  expect(await getPublicHasHistory(null)).toBe(true);
  expect(await getPublicHasHistory(null)).toBe(true);
  expect(mocks.findFirst).toHaveBeenCalledTimes(2);

  mocks.findFirst.mockResolvedValue(null);
  mocks.revision = "after-reactivation-or-delete";
  expect(await getPublicHasHistory(null)).toBe(false);
  expect(await getPublicHasHistory(null)).toBe(false);
  expect(mocks.findFirst).toHaveBeenCalledTimes(3);
});

it("reads one LIVE match per season and revision for the header's chip", async () => {
  const { getPublicHasLiveMatch } = await import("./public-navigation");
  mocks.revision = "before-game-one";
  mocks.matchFindFirst.mockResolvedValue(null);
  expect(await getPublicHasLiveMatch("season-1")).toBe(false);
  expect(await getPublicHasLiveMatch("season-1")).toBe(false);
  expect(mocks.matchFindFirst).toHaveBeenCalledTimes(1);
  expect(mocks.matchFindFirst).toHaveBeenCalledWith({
    where: {
      seasonId: "season-1",
      status: "LIVE",
      OR: [{ scheduledAt: null }, { scheduledAt: { gte: expect.any(Date) } }],
    },
    select: { id: true },
  });
  // A series stalled partway (seriesStalled) never lights the chip: the
  // query only takes kickoffs inside the result-sync window.
  const since = mocks.matchFindFirst.mock.calls[0][0].where.OR[1].scheduledAt.gte;
  expect(Date.now() - since.getTime()).toBeGreaterThanOrEqual(
    AUTO_SYNC.WINDOW_HOURS * 3600_000,
  );
  expect(Date.now() - since.getTime()).toBeLessThan(
    AUTO_SYNC.WINDOW_HOURS * 3600_000 + 60_000,
  );

  // Game one imports: the revision moves in the same transaction.
  mocks.matchFindFirst.mockResolvedValue({ id: "match-1" });
  mocks.revision = "after-game-one";
  expect(await getPublicHasLiveMatch("season-1")).toBe(true);
  expect(mocks.matchFindFirst).toHaveBeenCalledTimes(2);

  // No active season, no query.
  expect(await getPublicHasLiveMatch(null)).toBe(false);
  expect(mocks.matchFindFirst).toHaveBeenCalledTimes(2);
});

it("offers the statistics pages, the Hall of Fame and Highlights from three cached reads", async () => {
  const { getPublicLeagueContent } = await import("./public-navigation");
  mocks.revision = "before-any-game";
  mocks.gameFindFirst.mockResolvedValue(null);
  mocks.hasOfficialChampion.mockResolvedValue(false);
  mocks.highlightFindFirst.mockResolvedValue(null);
  expect(await getPublicLeagueContent(null)).toEqual({
    hasGames: false,
    hasChampion: false,
    hasClips: false,
  });
  expect(await getPublicLeagueContent(null)).toEqual({
    hasGames: false,
    hasChampion: false,
    hasClips: false,
  });
  expect(mocks.gameFindFirst).toHaveBeenCalledTimes(1);
  expect(mocks.gameFindFirst).toHaveBeenCalledWith({ select: { id: true } });
  // A clip still in review doesn't open the gallery's menu link.
  expect(mocks.highlightFindFirst).toHaveBeenCalledWith({
    where: { status: "APPROVED" }, select: { id: true },
  });
  // The Hall of Fame's own test, not a cheaper stand-in.
  expect(mocks.hasOfficialChampion).toHaveBeenCalledTimes(1);

  // The first import, then the crowning, each move the revision.
  mocks.gameFindFirst.mockResolvedValue({ id: "game-1" });
  mocks.revision = "after-game-one";
  expect(await getPublicLeagueContent(null)).toEqual({
    hasGames: true,
    hasChampion: false,
    hasClips: false,
  });
  mocks.hasOfficialChampion.mockResolvedValue(true);
  mocks.highlightFindFirst.mockResolvedValue({ id: "clip-1" });
  mocks.revision = "after-the-final";
  expect(await getPublicLeagueContent(null)).toEqual({
    hasGames: true,
    hasChampion: true,
    hasClips: true,
  });
  expect(mocks.gameFindFirst).toHaveBeenCalledTimes(3);
  expect(mocks.hasOfficialChampion).toHaveBeenCalledTimes(3);
});

it("reads one game per season and revision for the fantasy lock", async () => {
  const { getPublicSeasonHasGames } = await import("./public-navigation");
  mocks.gameFindFirst.mockReset();
  mocks.revision = "fantasy-open";
  mocks.gameFindFirst.mockResolvedValue(null);
  expect(await getPublicSeasonHasGames("season-2")).toBe(false);
  expect(await getPublicSeasonHasGames("season-2")).toBe(false);
  expect(mocks.gameFindFirst).toHaveBeenCalledTimes(1);
  expect(mocks.gameFindFirst).toHaveBeenCalledWith({
    where: { match: { seasonId: "season-2" } },
    select: { id: true },
  });

  mocks.gameFindFirst.mockResolvedValue({ id: "game-1" });
  mocks.revision = "fantasy-locked";
  expect(await getPublicSeasonHasGames("season-2")).toBe(true);
  expect(await getPublicSeasonHasGames(null)).toBe(false);
  expect(mocks.gameFindFirst).toHaveBeenCalledTimes(2);
});
