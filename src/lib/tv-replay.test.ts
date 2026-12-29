import { beforeEach, expect, it, vi } from "vitest";
import { REPLAY_WINDOW } from "./broadcast-history";
import { latestReplay } from "./tv-replay";

const db = vi.hoisted(() => ({ read: vi.fn(), revision: 0, cache: new Map<string, unknown>() }));
vi.mock("./prisma", () => ({ prisma: { broadcast: { findMany: db.read } } }));
vi.mock("./public-read-signals", () => ({
  getPublicReadSignals: async () => ({ publicGameRevision: String(db.revision) }),
}));
vi.mock("./db-observability", () => ({ databaseDiagnostics: { refresh: vi.fn(), snapshotSize: vi.fn() } }));
vi.mock("next/cache", () => ({
  unstable_cache: (load: (...args: unknown[]) => Promise<unknown>, keys: string[]) => async (...args: unknown[]) => {
    const key = JSON.stringify([keys, args]);
    if (!db.cache.has(key)) db.cache.set(key, await load(...args));
    return db.cache.get(key);
  },
}));

const now = Date.parse("2026-12-18T22:00:00Z");
const row = { id: "air", matchId: "game", startedAt: new Date(now - 60_000), airedAt: new Date(now), videoId: "1234567", durationSecs: 61,
  channel: { user: { name: "Caster" } }, match: { homeTeam: { name: "Radiants" }, awayTeam: { name: "Dires" } } };
beforeEach(() => {
  db.cache.clear();
  db.read.mockReset();
  vi.useFakeTimers();
  vi.setSystemTime(now);
  return () => { vi.useRealTimers(); };
});

it("shares one small archive read across viewers without caching Twitch URLs or IDs", async () => {
  db.read.mockResolvedValue([row]);
  const path = { path: "/watch/archive?match=game&replays=1#broadcast-air", title: "Radiants vs Dires", caster: "Caster" };
  expect(await Promise.all([latestReplay(), latestReplay()])).toEqual([path, path]);
  expect(await latestReplay()).toEqual(path);
  expect(db.read).toHaveBeenCalledTimes(1);
  expect(db.read).toHaveBeenCalledWith(expect.objectContaining({
    where: {
      channel: { archiveVods: true }, videoId: { not: null }, durationSecs: { gt: 0 },
      airedAt: { gt: new Date(now - REPLAY_WINDOW) },
    },
    orderBy: [{ airedAt: "desc" }, { id: "desc" }],
    take: 4,
  }));
  expect(JSON.stringify([...db.cache.values()])).not.toContain(row.videoId);
  vi.setSystemTime(now + REPLAY_WINDOW);
  expect(await latestReplay()).toBeNull();
});

it("skips unusable recordings and omits a replay shortcut when none are shared", async () => {
  db.read.mockResolvedValue([{ ...row, videoId: "bogus" }, { ...row, durationSecs: 60 }, { ...row, id: "earlier" }]);
  expect(await latestReplay()).toMatchObject({ path: "/watch/archive?match=game&replays=1#broadcast-earlier" });
  db.revision++;
  db.read.mockResolvedValue([]);
  expect(await latestReplay()).toBeNull();
});
