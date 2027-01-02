import { afterEach, describe, it, expect, vi, beforeEach } from "vitest";

// refreshPlayerData is an admin action: stub the request-scope bits and the
// network fetch so we can drive it against the test DB and control each
// player's OpenDota outcome.
vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
  updateTag: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ get requireStaff(): unknown { return (this as unknown as { requireAdmin: unknown }).requireAdmin; }, requireAdmin: vi.fn(async () => ({ id: "test-admin", name: "Test administrator", role: "ADMIN", steamId: "76561198000000000", avatar: null })), requireUser: vi.fn() }));
vi.mock("@/lib/dota", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/dota")>()),
  fetchRankTier: vi.fn(),
  fetchPubStats: vi.fn(),
}));
// Steam is a separate API; the refresh must never reach it from a test.
vi.mock("@/lib/steam", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/steam")>()),
  fetchSteamProfiles: vi.fn(async () => new Map()),
}));

import { refreshPlayerData } from "@/app/actions/admin-captains-draft";
import { refreshPlayerDataAutomatically } from "@/lib/player-data-refresh";
import {
  refreshRank,
  setInhousePingOptIn,
  updateDotaAccount,
} from "@/app/actions/registration";
import { ensurePubStats, ensureRankTier, upsertLeagueUser } from "@/lib/users";
import { requireUser } from "@/lib/auth";
import {
  accountIdToSteamId64,
  fetchPubStats,
  fetchRankTier,
} from "@/lib/dota";
import { effectiveDotaAccountId } from "@/lib/dota-account";
import type { PubStats } from "@/lib/pub-stats";
import { prisma } from "@/lib/prisma";
import { onceAt, setRaceHook } from "@/lib/race-hook";
import {
  makeSeason,
  makePlayer,
  makeUser,
  ON_POSTGRES,
  raceAll,
  sessionFor,
} from "./factories";

const mockFetch = vi.mocked(fetchRankTier);
const mockPubFetch = vi.mocked(fetchPubStats);
const mockRequireUser = vi.mocked(requireUser);

// The pub-scouting fetch rides every rank-sync path now. Default it to
// "unreachable" so the medal tests exercise exactly what they always did —
// a failed pub fetch writes nothing (the never-overwrite rule, pinned below).
beforeEach(() => {
  mockPubFetch.mockReset();
  mockPubFetch.mockResolvedValue({ ok: false, stats: null });
});

afterEach(() => setRaceHook(null));

const PUB_FIXTURE: PubStats = {
  recentWins: 60,
  recentLosses: 40,
  totalGames: 1500,
  lastPlayedAt: 1_722_000_000,
  topHeroes: [{ heroId: 14, games: 120, wins: 66 }],
  scout: null,
};

describe("identity actions — expired sessions", () => {
  it("returns actionable feedback for the inhouse ping toggle", async () => {
    mockRequireUser.mockReset();
    mockRequireUser.mockRejectedValueOnce(new Error("UNAUTHORIZED"));
    const fd = new FormData();
    fd.set("on", "1");

    await expect(setInhousePingOptIn({}, fd)).resolves.toEqual({
      error: "Sign in required",
    });
  });
});

describe("inhouse ping toggle", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });

  it("makes one Discord role write per player per few seconds, however fast it's pressed", async () => {
    vi.stubEnv("DISCORD_BOT_TOKEN", "test-bot-token");
    vi.stubEnv("DISCORD_GUILD_ID", "111111111111111111");
    vi.stubEnv("DISCORD_INHOUSE_ROLE_ID", "222222222222222222");
    vi.stubEnv("DISCORD_API_BASE", "https://discord.invalid/api/v10");
    const user = await makeUser("Toggler");
    await prisma.user.update({
      where: { id: user.id },
      data: { discordId: "333333333333333333" },
    });
    mockRequireUser.mockReset();
    mockRequireUser.mockResolvedValue(sessionFor(user));
    const discord = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", discord);

    const results = [];
    for (let press = 0; press < 6; press++) {
      const fd = new FormData();
      fd.set("on", press % 2 ? "0" : "1");
      results.push(await setInhousePingOptIn({}, fd));
    }

    expect(discord).toHaveBeenCalledTimes(1);
    expect(results[0]).toMatchObject({ message: expect.stringMatching(/pinged/) });
    for (const later of results.slice(1)) {
      expect(later).toMatchObject({ error: expect.stringMatching(/few seconds/) });
    }
  });
});

async function medalOf(userId: string) {
  return (await prisma.user.findUnique({ where: { id: userId } }))?.rankTier;
}

async function setLegacyOnly(userId: string, accountId: number) {
  // The rollout trigger intentionally mirrors a write made only through the
  // old column. A separate authoritative v2 write recreates the legacy-only
  // state that current code must continue to read and safely upgrade.
  await prisma.user.update({
    where: { id: userId },
    data: { legacyDotaAccountId: accountId },
  });
  return prisma.user.update({
    where: { id: userId },
    data: { dotaAccountIdV2: null },
  });
}

describe("manual medals survive provider updates", () => {
  beforeEach(() => {
    mockFetch.mockReset();
    mockRequireUser.mockReset();
    mockFetch.mockResolvedValue({ ok: true, rankTier: 75, fhUnavailable: true });
    mockPubFetch.mockResolvedValue({ ok: true, stats: PUB_FIXTURE });
  });

  it.each([42, null])("keeps manual %s through bulk sync while updating scouting", async (rankTier) => {
    const season = await makeSeason();
    const user = await makePlayer(season.id, "League Rated Player", 2400);
    await prisma.user.update({
      where: { id: user.id },
      data: { rankTier, rankTierManual: true },
    });

    await refreshPlayerData({}, new FormData());

    expect(await prisma.user.findUniqueOrThrow({ where: { id: user.id } }))
      .toMatchObject({
        rankTier,
        rankTierManual: true,
        fhUnavailable: true,
        pubStats: JSON.stringify(PUB_FIXTURE),
      });
  });

  it("keeps an admin override committed while bulk OpenDota sync is in flight", async () => {
    const season = await makeSeason();
    const user = await makePlayer(season.id, "Bulk Manual Racer", 2400);
    mockFetch.mockImplementationOnce(async () => {
      await prisma.user.update({
        where: { id: user.id },
        data: { rankTier: 42, rankTierManual: true },
      });
      return { ok: true, rankTier: 75, fhUnavailable: true };
    });

    await refreshPlayerData({}, new FormData());

    expect(await prisma.user.findUniqueOrThrow({ where: { id: user.id } }))
      .toMatchObject({ rankTier: 42, rankTierManual: true, fhUnavailable: true });
  });

  it("keeps manual Unranked through login and the hourly refresh", async () => {
    const original = await makeUser("Intentionally Unranked");
    const user = await prisma.user.update({
      where: { id: original.id },
      data: { rankTier: null, rankTierManual: true },
    });

    await ensureRankTier(prisma, user);
    expect(mockFetch).not.toHaveBeenCalled();
    // The hourly refresh still updates scouting stats, but the medal stays.
    expect((await refreshPlayerDataAutomatically()).accounts).toBe(1);
    expect(mockFetch).toHaveBeenCalledTimes(1);
    expect(
      await prisma.user.findUniqueOrThrow({ where: { id: user.id } }),
    ).toMatchObject({ rankTier: null, rankTierManual: true, fhUnavailable: true });
  });

  it("keeps an explicit Unranked override committed during login's rank fetch", async () => {
    const user = await makeUser("Login Manual Racer");
    mockFetch.mockImplementationOnce(async () => {
      await prisma.user.update({
        where: { id: user.id },
        data: { rankTier: null, rankTierManual: true },
      });
      return { ok: true, rankTier: 75, fhUnavailable: true };
    });

    await ensureRankTier(prisma, user);

    expect(await prisma.user.findUniqueOrThrow({ where: { id: user.id } }))
      .toMatchObject({ rankTier: null, rankTierManual: true, fhUnavailable: true });
  });

  it.each([42, null])("keeps manual %s through the player's refresh", async (rankTier) => {
    const original = await makeUser("Player Refresh");
    const user = await prisma.user.update({
      where: { id: original.id },
      data: { rankTier, rankTierManual: true },
    });
    mockRequireUser.mockResolvedValue(sessionFor(user));

    const result = await refreshRank({}, new FormData());

    expect(result?.message).toMatch(/admin-set medal kept/i);
    expect(await prisma.user.findUniqueOrThrow({ where: { id: user.id } }))
      .toMatchObject({
        rankTier,
        rankTierManual: true,
        fhUnavailable: true,
        pubStats: JSON.stringify(PUB_FIXTURE),
      });
  });

  it("keeps an admin override committed during the player's refresh", async () => {
    const user = await makeUser("Refresh Manual Racer");
    mockRequireUser.mockResolvedValue(sessionFor(user));
    mockFetch.mockImplementationOnce(async () => {
      await prisma.user.update({
        where: { id: user.id },
        data: { rankTier: 42, rankTierManual: true },
      });
      return { ok: true, rankTier: 75, fhUnavailable: true };
    });

    const result = await refreshRank({}, new FormData());

    expect(result?.message).toMatch(/admin-set medal kept: Archon 2/i);
    expect(await medalOf(user.id)).toBe(42);
  });

  it.each([true, false])("keeps a manual medal across an account change with provider success %s", async (providerOk) => {
    const original = await makeUser("Manual Medal Relink");
    const user = await prisma.user.update({
      where: { id: original.id },
      data: {
        steamId: accountIdToSteamId64(923451),
        dotaAccountIdV2: 923452,
        rankTier: 42,
        rankTierManual: true,
        fhUnavailable: true,
        pubStats: JSON.stringify(PUB_FIXTURE),
      },
    });
    mockRequireUser.mockResolvedValue(sessionFor(user));
    mockPubFetch.mockResolvedValue({ ok: false, stats: null });
    mockFetch.mockResolvedValue(providerOk
      ? { ok: true, rankTier: 75, fhUnavailable: false }
      : { ok: false, rankTier: null, fhUnavailable: null });
    const form = new FormData();
    form.set("dotaAccountId", "923451");

    const result = await updateDotaAccount({}, form);

    expect(result?.error).toBeUndefined();
    expect(await prisma.user.findUniqueOrThrow({ where: { id: user.id } }))
      .toMatchObject({
        dotaAccountIdV2: null,
        rankTier: 42,
        rankTierManual: true,
        fhUnavailable: providerOk ? false : null,
        pubStats: null,
      });
  });

  it("keeps the manual medal when unlinking an account without a Steam fallback", async () => {
    const original = await makeUser("Manual Unlink");
    const user = await prisma.user.update({
      where: { id: original.id },
      data: { steamId: `x-${original.id}`, dotaAccountIdV2: 923451, rankTier: 42, rankTierManual: true },
    });
    mockRequireUser.mockResolvedValue(sessionFor(user));

    const result = await updateDotaAccount({}, new FormData());

    expect(result?.error).toBeUndefined();
    expect(await prisma.user.findUniqueOrThrow({ where: { id: user.id } }))
      .toMatchObject({ dotaAccountIdV2: null, rankTier: 42, rankTierManual: true });
  });

  it.each(["v2", "legacy"])("keeps admin judgement when verified ownership retires a stale %s claim", async (column) => {
    const user = await makeUser("Manual Claim Holder");
    const accountId = 923451;
    await prisma.user.update({
      where: { id: user.id },
      data: {
        dotaAccountIdV2: accountId,
        rankTier: 42,
        rankTierManual: true,
        fhUnavailable: true,
        pubStats: JSON.stringify(PUB_FIXTURE),
      },
    });
    if (column === "legacy") await setLegacyOnly(user.id, accountId);

    await upsertLeagueUser(prisma, { steamId: accountIdToSteamId64(accountId), profile: null });

    expect(await prisma.user.findUniqueOrThrow({ where: { id: user.id } }))
      .toMatchObject({
        dotaAccountIdV2: null,
        rankTier: 42,
        rankTierManual: true,
        fhUnavailable: null,
        pubStats: null,
      });
  });
});

describe("refreshPlayerData — never wipes a medal on a failed fetch", () => {
  beforeEach(() => mockFetch.mockReset());

  it("keeps the stored medal when OpenDota can't be reached (rate limit / timeout)", async () => {
    const season = await makeSeason();
    const user = await makePlayer(season.id, "Legend Player", 3000);
    await prisma.user.update({
      where: { id: user.id },
      data: { rankTier: 53, dotaAccountIdV2: 111 }, // Legend 3, already synced
    });
    mockFetch.mockResolvedValue({ ok: false, rankTier: null, fhUnavailable: null });

    const res = await refreshPlayerData({}, new FormData());

    expect(await medalOf(user.id)).toBe(53); // NOT wiped to null
    expect(res?.message).toMatch(/couldn't be reached/);
  });

  it("updates the medal when OpenDota answers with a rank", async () => {
    const season = await makeSeason();
    const user = await makePlayer(season.id, "Fresh Player", 3000);
    await prisma.user.update({
      where: { id: user.id },
      data: { rankTier: null, dotaAccountIdV2: 222 },
    });
    mockFetch.mockResolvedValue({ ok: true, rankTier: 71, fhUnavailable: null }); // Divine 1

    const res = await refreshPlayerData({}, new FormData());

    expect(await medalOf(user.id)).toBe(71);
    expect(res?.message).toMatch(/1 ranked/);
  });

  it("drops bulk-sync metadata fetched for an account relinked mid-request", async () => {
    const season = await makeSeason();
    const user = await makePlayer(season.id, "Bulk Relink Racer", 3000);
    const newerStats: PubStats = { ...PUB_FIXTURE, recentWins: 99 };
    await prisma.user.update({
      where: { id: user.id },
      data: { dotaAccountIdV2: 223301 },
    });
    mockPubFetch.mockResolvedValueOnce({ ok: true, stats: PUB_FIXTURE });
    mockFetch.mockImplementationOnce(async () => {
      await prisma.user.update({
        where: { id: user.id },
        data: {
          dotaAccountIdV2: 223302,
          rankTier: 73,
          fhUnavailable: false,
          pubStats: JSON.stringify(newerStats),
          pubStatsAt: new Date("2026-08-01T00:00:00Z"),
        },
      });
      return { ok: true, rankTier: 41, fhUnavailable: true };
    });

    await refreshPlayerData({}, new FormData());

    expect(
      await prisma.user.findUniqueOrThrow({ where: { id: user.id } }),
    ).toMatchObject({
      dotaAccountIdV2: 223302,
      rankTier: 73,
      fhUnavailable: false,
      pubStats: JSON.stringify(newerStats),
    });
  });

  it("doesn't overwrite a medal when OpenDota answers with no rank", async () => {
    const season = await makeSeason();
    const user = await makePlayer(season.id, "Kept Player", 3000);
    await prisma.user.update({
      where: { id: user.id },
      data: { rankTier: 42, dotaAccountIdV2: 333 }, // Archon 2
    });
    mockFetch.mockResolvedValue({ ok: true, rankTier: null, fhUnavailable: null });

    await refreshPlayerData({}, new FormData());

    expect(await medalOf(user.id)).toBe(42); // preserved
  });

  it("retries once on a failure before giving up", async () => {
    const season = await makeSeason();
    const user = await makePlayer(season.id, "Flaky Player", 3000);
    await prisma.user.update({
      where: { id: user.id },
      data: { rankTier: null, dotaAccountIdV2: 444 },
    });
    // First call fails (transient 429), retry succeeds.
    mockFetch
      .mockResolvedValueOnce({ ok: false, rankTier: null, fhUnavailable: null })
      .mockResolvedValueOnce({ ok: true, rankTier: 61, fhUnavailable: null }); // Ancient 1

    const res = await refreshPlayerData({}, new FormData());

    expect(mockFetch).toHaveBeenCalledTimes(2);
    expect(await medalOf(user.id)).toBe(61);
    expect(res?.message).toMatch(/1 ranked/);
  });
});

describe("refreshPlayerData — bails out fast when OpenDota is down", () => {
  beforeEach(() => mockFetch.mockReset());

  async function fivePlayersWithAccounts() {
    const season = await makeSeason();
    const players = [];
    for (let i = 0; i < 5; i++) {
      const u = await makePlayer(season.id, `Player ${i}`, 3000);
      await prisma.user.update({
        where: { id: u.id },
        data: { rankTier: null, dotaAccountIdV2: 1000 + i },
      });
      players.push(u);
    }
    return players;
  }

  it("reports an outage and stops before scanning every id when the first batch is all unreachable", async () => {
    const players = await fivePlayersWithAccounts();
    mockFetch.mockResolvedValue({ ok: false, rankTier: null, fhUnavailable: null });

    const res = await refreshPlayerData({}, new FormData());

    // Surfaces as an error toast (not a message), and nothing was written.
    expect(res?.error).toMatch(/OpenDota isn't responding/);
    expect(res?.message).toBeUndefined();
    for (const p of players) expect(await medalOf(p.id)).toBeNull();
    // First batch (4) × one retry each = 8 fetches; the 5th id is never hit —
    // proof we didn't grind an 8s timeout across the whole roster.
    expect(mockFetch.mock.calls.length).toBeLessThanOrEqual(8);
  });

  it("does NOT declare an outage when the first batch has a reachable account", async () => {
    const players = await fivePlayersWithAccounts();
    // The first-created player (dotaAccountIdV2 1000, in the first batch) answers;
    // everyone else is unreachable.
    mockFetch.mockImplementation(async (acc: number) =>
      acc === 1000
        ? { ok: true as const, rankTier: 55, fhUnavailable: null }
        : { ok: false as const, rankTier: null, fhUnavailable: null },
    );

    const res = await refreshPlayerData({}, new FormData());

    expect(res?.error).toBeUndefined();
    expect(res?.message).toMatch(/1 ranked/);
    expect(res?.message).toMatch(/couldn't be reached/);
    expect(await medalOf(players[0].id)).toBe(55);
  });
});

describe("ensureRankTier — medals for accounts that never signed up", () => {
  beforeEach(() => mockFetch.mockReset());

  it("fetches and stores a medal for a user with none yet", async () => {
    const user = await makeUser("Not Registered");
    await prisma.user.update({
      where: { id: user.id },
      data: { rankTier: null, dotaAccountIdV2: 555 },
    });
    mockFetch.mockResolvedValue({ ok: true, rankTier: 50, fhUnavailable: null }); // Legend

    await ensureRankTier(prisma, {
      id: user.id,
      steamId: user.steamId,
      dotaAccountIdV2: 555,
      legacyDotaAccountId: null,
      rankTier: null,
    });

    expect(await medalOf(user.id)).toBe(50);
  });

  it("preserves a newer rank sync that finishes during the login fetch", async () => {
    const user = await makeUser("Login Rank Racer");
    await prisma.user.update({
      where: { id: user.id },
      data: {
        rankTier: null,
        dotaAccountIdV2: 555_000_000,
        fhUnavailable: null,
      },
    });
    mockFetch.mockImplementationOnce(async () => {
      await prisma.user.update({
        where: { id: user.id },
        data: { rankTier: 73, fhUnavailable: true },
      });
      return { ok: true, rankTier: 50, fhUnavailable: false };
    });

    await ensureRankTier(prisma, {
      id: user.id,
      steamId: user.steamId,
      dotaAccountIdV2: 555_000_000,
      legacyDotaAccountId: null,
      rankTier: null,
    });

    expect(
      await prisma.user.findUniqueOrThrow({ where: { id: user.id } }),
    ).toMatchObject({ rankTier: 73, fhUnavailable: true });
  });

  it("falls back to the rollback column when v2 is absent", async () => {
    const user = await makeUser("Legacy Rank Fallback");
    await setLegacyOnly(user.id, 555_000_001);
    mockFetch.mockResolvedValue({
      ok: true,
      rankTier: 63,
      fhUnavailable: false,
    });

    await ensureRankTier(prisma, {
      id: user.id,
      steamId: user.steamId,
      dotaAccountIdV2: null,
      legacyDotaAccountId: 555_000_001,
      rankTier: null,
    });

    expect(mockFetch).toHaveBeenCalledWith(555_000_001);
    expect(await medalOf(user.id)).toBe(63);
  });

  it("is a no-op when the user already has a medal (doesn't even fetch)", async () => {
    const user = await makeUser("Has Medal");
    await prisma.user.update({
      where: { id: user.id },
      data: { rankTier: 44, dotaAccountIdV2: 556 },
    });

    await ensureRankTier(prisma, {
      id: user.id,
      steamId: user.steamId,
      dotaAccountIdV2: 556,
      legacyDotaAccountId: null,
      rankTier: 44,
    });

    expect(mockFetch).not.toHaveBeenCalled();
    expect(await medalOf(user.id)).toBe(44);
  });

  it("doesn't write when OpenDota is unreachable", async () => {
    const user = await makeUser("Unreachable");
    await prisma.user.update({
      where: { id: user.id },
      data: { rankTier: null, dotaAccountIdV2: 557 },
    });
    mockFetch.mockResolvedValue({ ok: false, rankTier: null, fhUnavailable: null });

    await ensureRankTier(prisma, {
      id: user.id,
      steamId: user.steamId,
      dotaAccountIdV2: 557,
      legacyDotaAccountId: null,
      rankTier: null,
    });

    expect(await medalOf(user.id)).toBeNull();
  });

  it("drops a medal fetched for an account that was relinked mid-request", async () => {
    const user = await makeUser("Login Relink Racer");
    await prisma.user.update({
      where: { id: user.id },
      data: { rankTier: null, dotaAccountIdV2: 557 },
    });
    mockFetch.mockImplementationOnce(async () => {
      await prisma.user.update({
        where: { id: user.id },
        data: { dotaAccountIdV2: 558 },
      });
      return { ok: true, rankTier: 71, fhUnavailable: false };
    });

    await ensureRankTier(prisma, {
      id: user.id,
      steamId: user.steamId,
      dotaAccountIdV2: 557,
      legacyDotaAccountId: null,
      rankTier: null,
    });

    const current = await prisma.user.findUniqueOrThrow({
      where: { id: user.id },
    });
    expect(current.dotaAccountIdV2).toBe(558);
    expect(current.rankTier).toBeNull();
    expect(current.fhUnavailable).toBeNull();
  });

  it("drops a medal when only the rollback column changes mid-request", async () => {
    const user = await makeUser("Login Legacy Racer");
    await prisma.user.update({
      where: { id: user.id },
      data: { rankTier: null, dotaAccountIdV2: 559 },
    });
    mockFetch.mockImplementationOnce(async () => {
      await prisma.user.update({
        where: { id: user.id },
        data: { legacyDotaAccountId: 560 },
      });
      return { ok: true, rankTier: 71, fhUnavailable: false };
    });

    await ensureRankTier(prisma, {
      id: user.id,
      steamId: user.steamId,
      dotaAccountIdV2: 559,
      legacyDotaAccountId: null,
      rankTier: null,
    });

    expect(
      await prisma.user.findUniqueOrThrow({ where: { id: user.id } }),
    ).toMatchObject({
      dotaAccountIdV2: 559,
      legacyDotaAccountId: 560,
      rankTier: null,
      fhUnavailable: null,
    });
  });
});

describe("private-match-data flag (fh_unavailable)", () => {
  beforeEach(() => mockFetch.mockReset());

  it("stores the flag from the bulk sync — even for unranked players", async () => {
    const season = await makeSeason();
    const user = await makePlayer(season.id, "Private Pete", 3000);
    await prisma.user.update({
      where: { id: user.id },
      data: { rankTier: null, dotaAccountIdV2: 501 },
    });
    // OpenDota answers: no medal, match data private.
    mockFetch.mockResolvedValue({
      ok: true,
      rankTier: null,
      fhUnavailable: true,
    });

    await refreshPlayerData({}, new FormData());

    const db = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(db.fhUnavailable).toBe(true);
    expect(db.rankTier).toBeNull();
  });

  it("flips back to false once the player exposes their data", async () => {
    const season = await makeSeason();
    const user = await makePlayer(season.id, "Fixed Fiona", 3000);
    await prisma.user.update({
      where: { id: user.id },
      data: { rankTier: null, dotaAccountIdV2: 502, fhUnavailable: true },
    });
    mockFetch.mockResolvedValue({ ok: true, rankTier: 44, fhUnavailable: false });

    await refreshPlayerData({}, new FormData());

    const db = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(db.fhUnavailable).toBe(false);
    expect(db.rankTier).toBe(44);
  });

  it("a failed fetch (or one without the field) never overwrites the flag", async () => {
    const season = await makeSeason();
    const user = await makePlayer(season.id, "Sticky Flag", 3000);
    await prisma.user.update({
      where: { id: user.id },
      data: { rankTier: null, dotaAccountIdV2: 503, fhUnavailable: true },
    });

    mockFetch.mockResolvedValue({ ok: false, rankTier: null, fhUnavailable: null });
    await refreshPlayerData({}, new FormData());
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: user.id } }))
        .fhUnavailable,
    ).toBe(true);

    // OpenDota answered but omitted the field → unknown → keep the flag.
    mockFetch.mockReset();
    mockFetch.mockResolvedValue({ ok: true, rankTier: 30, fhUnavailable: null });
    await refreshPlayerData({}, new FormData());
    const db = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(db.fhUnavailable).toBe(true);
    expect(db.rankTier).toBe(30);
  });

  it("login (ensureRankTier) captures the flag alongside the medal", async () => {
    const user = await makeUser("Login Larry");
    await prisma.user.update({
      where: { id: user.id },
      data: { rankTier: null, dotaAccountIdV2: 504 },
    });
    mockFetch.mockResolvedValue({ ok: true, rankTier: 22, fhUnavailable: true });

    await ensureRankTier(prisma, {
      id: user.id,
      steamId: user.steamId,
      dotaAccountIdV2: 504,
      legacyDotaAccountId: null,
      rankTier: null,
    });

    const db = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(db.rankTier).toBe(22);
    expect(db.fhUnavailable).toBe(true);
  });
});

describe("account changes reset the private-data flag", () => {
  beforeEach(() => {
    mockFetch.mockReset();
    mockRequireUser.mockReset();
  });

  it("switching a legacy link back to verified Steam clears stale privacy metadata", async () => {
    const user = await makeUser("Fresh Start");
    const verifiedUser = await prisma.user.update({
      where: { id: user.id },
      data: {
        steamId: accountIdToSteamId64(123456789),
        dotaAccountIdV2: 123456788,
        legacyDotaAccountId: 123456788,
        fhUnavailable: true,
        rankTier: 40,
      }, // old private account
    });
    mockRequireUser.mockResolvedValue(sessionFor(verifiedUser));
    // The new account: OpenDota answers but doesn't state the flag.
    mockFetch.mockResolvedValue({ ok: true, rankTier: 55, fhUnavailable: null });

    const fd = new FormData();
    fd.set("dotaAccountId", "123456789");
    const res = await updateDotaAccount({}, fd);
    expect(res?.message).toContain("Steam account verified");

    const db = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(db.dotaAccountIdV2).toBeNull(); // Steam-derived identity stays canonical.
    expect(db.legacyDotaAccountId).toBeNull(); // stale fallback cannot reappear
    expect(db.fhUnavailable).toBeNull(); // unknown for the NEW account, not sticky
    expect(db.rankTier).toBe(55);
  });

  it("clearing the account link also clears the flag it described", async () => {
    const user = await makeUser("Back To Steam");
    await prisma.user.update({
      where: { id: user.id },
      data: { fhUnavailable: true, dotaAccountIdV2: 777 },
    });
    mockRequireUser.mockResolvedValue(sessionFor(user));
    mockFetch.mockResolvedValue({ ok: true, rankTier: null, fhUnavailable: null });

    const fd = new FormData(); // empty → derive from Steam
    await updateDotaAccount({}, fd);

    const db = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    // Steam-derived id is fetchable, so the ok-path ran with nulls — either
    // way the stale true is gone.
    expect(db.fhUnavailable).toBeNull();
  });
});

// A Steam blip must never cost a player their name/avatar. fetchSteamProfile
// now returns null when Steam is unreachable (it used to return a
// `Player NNNNN` placeholder), and upsertLeagueUser leaves an existing
// account's stored profile alone when it gets one.
describe("upsertLeagueUser — Steam outages never overwrite a real profile", () => {
  it("keeps the stored name and avatar when Steam is unreachable", async () => {
    const steamId = "76561199000000777";
    await upsertLeagueUser(prisma, {
      steamId,
      profile: {
        name: "RealPersonaName",
        avatar: "https://avatars.example/real.jpg",
        profileUrl: "https://steamcommunity.com/id/real",
      },
    });

    // Next login, Steam is down / the API key was rotated.
    const after = await upsertLeagueUser(prisma, { steamId, profile: null });

    expect(after.name).toBe("RealPersonaName");
    expect(after.avatar).toBe("https://avatars.example/real.jpg");
    expect(after.profileUrl).toBe("https://steamcommunity.com/id/real");
  });

  it("still creates a usable account when Steam is down on a FIRST login", async () => {
    const steamId = "76561199000000888";
    const created = await upsertLeagueUser(prisma, { steamId, profile: null });
    // Nothing to preserve here, so a placeholder is correct.
    expect(created.name).toContain("Player");
    expect(created.profileUrl).toContain(steamId);
  });

  it("applies a real profile when Steam answers", async () => {
    const steamId = "76561199000000999";
    await upsertLeagueUser(prisma, { steamId, profile: null });
    const updated = await upsertLeagueUser(prisma, {
      steamId,
      profile: { name: "Dendi", avatar: "a.jpg", profileUrl: "u" },
    });
    expect(updated.name).toBe("Dendi");
    expect(updated.avatar).toBe("a.jpg");
  });
});

describe("upsertLeagueUser — verified Steam ownership retires legacy claims", () => {
  it("never treats the verified owner's own stored value as a stale claim", async () => {
    const accountId = 225_566_775;
    const steamId = accountIdToSteamId64(accountId);
    const owner = await prisma.user.create({
      data: {
        steamId,
        name: "Existing Verified Owner",
        dotaAccountIdV2: accountId,
        legacyDotaAccountId: accountId,
        rankTier: 62,
        fhUnavailable: false,
        pubStats: JSON.stringify(PUB_FIXTURE),
        pubStatsAt: new Date("2026-07-01T00:00:00Z"),
      },
    });

    await upsertLeagueUser(prisma, { steamId, profile: null });

    expect(
      await prisma.user.findUniqueOrThrow({ where: { id: owner.id } }),
    ).toMatchObject({
      dotaAccountIdV2: accountId,
      legacyDotaAccountId: accountId,
      rankTier: 62,
      fhUnavailable: false,
      pubStats: JSON.stringify(PUB_FIXTURE),
      pubStatsAt: new Date("2026-07-01T00:00:00Z"),
    });
  });

  it("leaves unrelated Dota links and their fetched metadata untouched", async () => {
    const claimedAccountId = 225566777;
    const unrelatedAccountId = 225566776;
    const unrelatedLegacyAccountId = 225566779;
    const legacyHolder = await makeUser("Scoped Legacy Holder");
    const unrelated = await makeUser("Unrelated Account");
    await prisma.user.update({
      where: { id: legacyHolder.id },
      data: { dotaAccountIdV2: claimedAccountId, rankTier: 73 },
    });
    await prisma.user.update({
      where: { id: unrelated.id },
      data: {
        dotaAccountIdV2: unrelatedAccountId,
        // A different shadowed rollback value is still this user's data. The
        // verified owner's cleanup must scope its third guarded write to the
        // claim it is retiring, not clear every other user's legacy column.
        legacyDotaAccountId: unrelatedLegacyAccountId,
        rankTier: 61,
        pubStats: JSON.stringify(PUB_FIXTURE),
        pubStatsAt: new Date("2026-07-01T00:00:00Z"),
      },
    });

    await upsertLeagueUser(prisma, {
      steamId: accountIdToSteamId64(claimedAccountId),
      profile: null,
    });

    expect(
      await prisma.user.findUniqueOrThrow({ where: { id: unrelated.id } }),
    ).toMatchObject({
      dotaAccountIdV2: unrelatedAccountId,
      legacyDotaAccountId: unrelatedLegacyAccountId,
      rankTier: 61,
      pubStats: JSON.stringify(PUB_FIXTURE),
      pubStatsAt: new Date("2026-07-01T00:00:00Z"),
    });
  });

  it("clears an attacker-before-owner override and its account-derived metadata", async () => {
    const accountId = 225566778;
    const legacyHolder = await makeUser("Legacy Holder");
    await prisma.user.update({
      where: { id: legacyHolder.id },
      data: {
        dotaAccountIdV2: accountId,
        rankTier: 73,
        fhUnavailable: false,
        pubStats: JSON.stringify(PUB_FIXTURE),
        pubStatsAt: new Date("2026-07-01T00:00:00Z"),
      },
    });

    const owner = await upsertLeagueUser(prisma, {
      steamId: accountIdToSteamId64(accountId),
      profile: null,
    });

    expect(owner.dotaAccountIdV2).toBeNull();
    expect(
      await prisma.user.findUniqueOrThrow({ where: { id: legacyHolder.id } }),
    ).toMatchObject({
      dotaAccountIdV2: null,
      rankTier: null,
      fhUnavailable: null,
      pubStats: null,
      pubStatsAt: null,
    });
    const effectiveHolders = (await prisma.user.findMany()).filter(
      (candidate) => effectiveDotaAccountId(candidate) === accountId,
    );
    expect(effectiveHolders.map((candidate) => candidate.id)).toEqual([
      owner.id,
    ]);
  });

  it("clears an effective legacy claim and the metadata fetched through it", async () => {
    const accountId = 225_566_780;
    const legacyHolder = await makeUser("Effective Legacy Holder");
    await setLegacyOnly(legacyHolder.id, accountId);
    await prisma.user.update({
      where: { id: legacyHolder.id },
      data: {
        rankTier: 72,
        fhUnavailable: true,
        pubStats: JSON.stringify(PUB_FIXTURE),
        pubStatsAt: new Date("2026-07-01T00:00:00Z"),
      },
    });

    await upsertLeagueUser(prisma, {
      steamId: accountIdToSteamId64(accountId),
      profile: null,
    });

    expect(
      await prisma.user.findUniqueOrThrow({ where: { id: legacyHolder.id } }),
    ).toMatchObject({
      dotaAccountIdV2: null,
      legacyDotaAccountId: null,
      rankTier: null,
      fhUnavailable: null,
      pubStats: null,
      pubStatsAt: null,
    });
  });

  it("clears a shadowed legacy claim without damaging v2 metadata", async () => {
    const verifiedAccountId = 225_566_781;
    const currentAccountId = 225_566_782;
    const legacyHolder = await makeUser("Shadowed Legacy Holder");
    const pubStatsAt = new Date("2026-07-01T00:00:00Z");
    await prisma.user.update({
      where: { id: legacyHolder.id },
      data: {
        dotaAccountIdV2: currentAccountId,
        legacyDotaAccountId: verifiedAccountId,
        rankTier: 64,
        fhUnavailable: false,
        pubStats: JSON.stringify(PUB_FIXTURE),
        pubStatsAt,
      },
    });

    await upsertLeagueUser(prisma, {
      steamId: accountIdToSteamId64(verifiedAccountId),
      profile: null,
    });

    expect(
      await prisma.user.findUniqueOrThrow({ where: { id: legacyHolder.id } }),
    ).toMatchObject({
      dotaAccountIdV2: currentAccountId,
      legacyDotaAccountId: null,
      rankTier: 64,
      fhUnavailable: false,
      pubStats: JSON.stringify(PUB_FIXTURE),
      pubStatsAt,
    });
  });

  it("is idempotent when verified-owner logins are retried or overlap", async () => {
    const accountId = 225566779;
    const legacyHolder = await makeUser("Retry Legacy Holder");
    await prisma.user.update({
      where: { id: legacyHolder.id },
      data: { dotaAccountIdV2: accountId, rankTier: 61 },
    });
    const steamId = accountIdToSteamId64(accountId);

    const owners = await raceAll([
      () => upsertLeagueUser(prisma, { steamId, profile: null }),
      () => upsertLeagueUser(prisma, { steamId, profile: null }),
    ]);

    expect(new Set(owners.map((owner) => owner.id)).size).toBe(1);
    expect(await prisma.user.count({ where: { steamId } })).toBe(1);
    expect(
      await prisma.user.findUniqueOrThrow({ where: { id: legacyHolder.id } }),
    ).toMatchObject({ dotaAccountIdV2: null, rankTier: null });
  });
});

describe("upsertLeagueUser — zero-config admin bootstrap", () => {
  it("uses one atomic claim so competing first logins create one admin", async () => {
    vi.stubEnv("ADMIN_STEAM_IDS", "");
    const steamIds = ["76561199000001001", "76561199000001002"];
    try {
      const users = await raceAll(
        steamIds.map((steamId) => () =>
          upsertLeagueUser(prisma, { steamId, profile: null }),
        ),
      );

      const admins = users.filter((user) => user.role === "ADMIN");
      expect(admins).toHaveLength(1);
      const claim = await prisma.setting.findUniqueOrThrow({
        where: { key: "bootstrapAdminSteamId" },
      });
      expect(claim.value).toBe(admins[0]?.steamId);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

// A medal is frequently learned AFTER signup — players register before linking
// their Dota account, or OpenDota is unreachable at that moment. registrationGate
// only runs on submit, and a stored MMR is league-approved by design (so an admin
// correction survives a player editing their roles), so NOTHING re-judges those
// signups. "Refresh player data now" is the one moment the league learns the truth: it must
// say so, or a ceiling-breaking player sits in the pool behind a low typed number
// and gets drafted.
describe("refreshPlayerData — flags signups a new medal proves ineligible", () => {
  beforeEach(() => mockFetch.mockReset());

  it("names the player when the synced medal is over the hard ceiling", async () => {
    const season = await makeSeason({ maxMmr: 4500 });
    const user = await makePlayer(season.id, "Sandbagger", 4200);
    await prisma.user.update({
      where: { id: user.id },
      data: { dotaAccountIdV2: 4242, rankTier: null }, // signed up before we knew
    });
    // Divine 4: exact band floor 5220, above the 5000 hard ceiling.
    mockFetch.mockResolvedValue({ ok: true, rankTier: 74, fhUnavailable: false });

    const res = await refreshPlayerData({}, new FormData());

    expect(res?.error).toBeUndefined();
    expect(res?.message).toContain("Sandbagger");
    expect(res?.message).toMatch(/above the 5000 ceiling/);
    expect(res?.message).toContain("4200"); // what they actually typed
    // The signup is NOT auto-removed — who plays is the operator's call.
    const reg = await prisma.registration.findUnique({
      where: { seasonId_userId: { seasonId: season.id, userId: user.id } },
    });
    expect(reg?.status).toBe("ACTIVE");
  });

  it("stays quiet when every synced medal is legitimately under the ceiling", async () => {
    const season = await makeSeason({ maxMmr: 4500 });
    const user = await makePlayer(season.id, "Legit Legend", 3400);
    await prisma.user.update({
      where: { id: user.id },
      data: { dotaAccountIdV2: 555, rankTier: null },
    });
    // Divine 2: floor 4820, under the ceiling — admissible.
    mockFetch.mockResolvedValue({ ok: true, rankTier: 72, fhUnavailable: false });

    const res = await refreshPlayerData({}, new FormData());

    expect(res?.error).toBeUndefined();
    expect(res?.message).not.toMatch(/ceiling/);
    expect(res?.message).not.toContain("⚠️");
  });

  it("does not flag a WITHDRAWN signup — only players still in the pool", async () => {
    const season = await makeSeason({ maxMmr: 4500 });
    const user = await makePlayer(season.id, "Gone Already", 4200);
    await prisma.user.update({
      where: { id: user.id },
      data: { dotaAccountIdV2: 777, rankTier: 80 }, // Immortal
    });
    await prisma.registration.update({
      where: { seasonId_userId: { seasonId: season.id, userId: user.id } },
      data: { status: "WITHDRAWN" },
    });
    mockFetch.mockResolvedValue({ ok: true, rankTier: 80, fhUnavailable: false });

    const res = await refreshPlayerData({}, new FormData());

    expect(res?.message).not.toContain("Gone Already");
  });
});

describe("updateDotaAccount — verified ownership and race safety", () => {
  // A collision puts the same account in both teams' import sets, and
  // classifyGame then fails or mis-attributes every match containing both.
  beforeEach(() => {
    mockFetch.mockReset();
    mockRequireUser.mockReset();
    mockFetch.mockResolvedValue({ ok: true, rankTier: 44, fhUnavailable: null });
  });

  function accountForm(id: number | string): FormData {
    const fd = new FormData();
    fd.set("dotaAccountId", String(id));
    return fd;
  }

  it("round-trips the full unsigned 32-bit account boundary exactly", async () => {
    const user = await makeUser("Uint32 Account");
    await prisma.user.update({
      where: { id: user.id },
      data: { dotaAccountIdV2: 0xffffffff },
    });

    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: user.id } }))
        .dotaAccountIdV2,
    ).toBe(0xffffffff);
  });

  it("copies a grandfathered legacy override into v2 without removing rollback data", async () => {
    const accountId = 166_700_001;
    const user = await makeUser("Legacy Bridge Writer");
    await setLegacyOnly(user.id, accountId);
    const linked = await prisma.user.update({
      where: { id: user.id },
      data: { rankTier: 53 },
    });
    mockRequireUser.mockResolvedValue(sessionFor(linked));

    const res = await updateDotaAccount({}, accountForm(accountId));

    expect(res?.message).toMatch(/legacy account refreshed/i);
    expect(
      await prisma.user.findUniqueOrThrow({ where: { id: user.id } }),
    ).toMatchObject({
      dotaAccountIdV2: accountId,
      legacyDotaAccountId: accountId,
    });
  });

  it("treats duplicate legacy-to-v2 submissions as one idempotent link", async () => {
    const accountId = 166_700_004;
    const user = await makeUser("Duplicate Legacy Bridge Writer");
    const linked = await setLegacyOnly(user.id, accountId);
    mockRequireUser.mockResolvedValue(sessionFor(linked));

    const results = await raceAll([
      () => updateDotaAccount({}, accountForm(accountId)),
      () => updateDotaAccount({}, accountForm(accountId)),
    ]);

    expect(results.every((result) => result?.error == null)).toBe(true);
    expect(
      await prisma.user.findUniqueOrThrow({ where: { id: user.id } }),
    ).toMatchObject({
      dotaAccountIdV2: accountId,
      legacyDotaAccountId: accountId,
    });
  });

  it("blocks a cross-column collision while copying a legacy override", async () => {
    const accountId = 166_700_002;
    const user = await makeUser("Legacy Collision Claimant");
    const linked = await setLegacyOnly(user.id, accountId);
    const other = await makeUser("V2 Collision Holder");
    await prisma.user.update({
      where: { id: other.id },
      data: { dotaAccountIdV2: accountId },
    });
    mockRequireUser.mockResolvedValue(sessionFor(linked));

    const res = await updateDotaAccount({}, accountForm(accountId));

    expect(res?.error).toMatch(/already linked elsewhere/i);
    expect(
      await prisma.user.findUniqueOrThrow({ where: { id: user.id } }),
    ).toMatchObject({
      dotaAccountIdV2: null,
      legacyDotaAccountId: accountId,
    });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("blocks a legacy refresh that collides with another user's Steam identity", async () => {
    const accountId = 166_700_003;
    const owner = await makeUser("Canonical Collision Owner");
    await prisma.user.update({
      where: { id: owner.id },
      data: { steamId: accountIdToSteamId64(accountId) },
    });
    const user = await makeUser("Derived Collision Claimant");
    const linked = await setLegacyOnly(user.id, accountId);
    mockRequireUser.mockResolvedValue(sessionFor(linked));

    const res = await updateDotaAccount({}, accountForm(accountId));

    expect(res?.error).toMatch(/already linked elsewhere/i);
    expect(
      await prisma.user.findUniqueOrThrow({ where: { id: user.id } }),
    ).toMatchObject({
      dotaAccountIdV2: null,
      legacyDotaAccountId: accountId,
    });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("refuses an unproved id another user has stored as an override", async () => {
    const holder = await makeUser("Holder");
    await prisma.user.update({
      where: { id: holder.id },
      data: { dotaAccountIdV2: 987654 },
    });
    const claimant = await makeUser("Claimant");
    mockRequireUser.mockResolvedValue(sessionFor(claimant));

    const res = await updateDotaAccount({}, accountForm(987654));

    expect(res?.error).toMatch(/does not match the Steam account/i);
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: claimant.id } }))
        .dotaAccountIdV2,
    ).toBeNull();
  });

  it("refuses an unproved id another user holds via their derived Steam account", async () => {
    // The mistake the error copy anticipates: B pastes teammate A's Dotabuff
    // URL. A never set an override, so their effective account id comes from
    // their SteamID64 — the old override-only check found nothing and stored
    // the duplicate.
    // A realistic 9-digit account id — the factory's sequential steamIds
    // derive single-digit account ids, which parseAccountId's junk floor
    // rejects before the collision check can even run.
    const ownerAccount = 111222333;
    const owner = await makeUser("Derived Owner");
    await prisma.user.update({
      where: { id: owner.id },
      data: { steamId: accountIdToSteamId64(ownerAccount) },
    });
    const claimant = await makeUser("Url Paster");
    mockRequireUser.mockResolvedValue(sessionFor(claimant));

    const res = await updateDotaAccount({}, accountForm(ownerAccount));

    expect(res?.error).toMatch(/does not match the Steam account/i);
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: claimant.id } }))
        .dotaAccountIdV2,
    ).toBeNull();
  });

  it("blocks an attacker before the verified owner has ever logged in", async () => {
    const accountId = 155511100;
    const attacker = await makeUser("Early Claim Attacker");
    mockRequireUser.mockResolvedValue(sessionFor(attacker));

    const attemptedClaim = await updateDotaAccount(
      {},
      accountForm(accountId),
    );
    expect(attemptedClaim?.error).toMatch(/does not match the Steam account/i);
    expect(mockFetch).not.toHaveBeenCalled();

    const owner = await upsertLeagueUser(prisma, {
      steamId: accountIdToSteamId64(accountId),
      profile: null,
    });
    expect(owner.dotaAccountIdV2).toBeNull();
    expect(
      (await prisma.user.findUniqueOrThrow({ where: { id: attacker.id } }))
        .dotaAccountIdV2,
    ).toBeNull();
  });

  it("doesn't stamp an old account's medal onto a newer link", async () => {
    const user = await makeUser("Relink Mid Fetch");
    const newerStats: PubStats = { ...PUB_FIXTURE, recentWins: 98 };
    const verifiedUser = await prisma.user.update({
      where: { id: user.id },
      data: { steamId: accountIdToSteamId64(111333) },
    });
    mockRequireUser.mockResolvedValue(sessionFor(verifiedUser));
    mockPubFetch.mockResolvedValueOnce({ ok: true, stats: PUB_FIXTURE });
    mockFetch.mockImplementationOnce(async () => {
      await prisma.user.update({
        where: { id: user.id },
        data: {
          dotaAccountIdV2: 222333,
          pubStats: JSON.stringify(newerStats),
          pubStatsAt: new Date("2026-08-01T00:00:00Z"),
        },
      });
      return { ok: true, rankTier: 71, fhUnavailable: false };
    });

    const res = await updateDotaAccount({}, accountForm(111333));

    expect(res?.error).toMatch(/changed in another tab/i);
    const current = await prisma.user.findUniqueOrThrow({
      where: { id: user.id },
    });
    expect(current.dotaAccountIdV2).toBe(222333);
    expect(current.rankTier).toBeNull();
    expect(current.fhUnavailable).toBeNull();
    expect(current.pubStats).toBe(JSON.stringify(newerStats));
  });

  it("doesn't replace an account linked by another tab before the link claim", async () => {
    const user = await makeUser("Link Claim Racer");
    const newerStats: PubStats = { ...PUB_FIXTURE, recentWins: 97 };
    const verifiedUser = await prisma.user.update({
      where: { id: user.id },
      data: {
        steamId: accountIdToSteamId64(111993),
        dotaAccountIdV2: 111991,
        rankTier: 42,
      },
    });
    mockRequireUser.mockResolvedValue(sessionFor(verifiedUser));
    setRaceHook(
      onceAt("registration.updateDotaAccount.beforeLinkClaim", async () => {
        await prisma.user.update({
          where: { id: user.id },
          data: {
            dotaAccountIdV2: 111992,
            rankTier: 73,
            fhUnavailable: false,
            pubStats: JSON.stringify(newerStats),
            pubStatsAt: new Date("2026-08-01T00:00:00Z"),
          },
        });
      }),
    );

    const res = await updateDotaAccount({}, accountForm(111993));

    expect(res?.error).toMatch(/changed in another tab/i);
    expect(
      await prisma.user.findUniqueOrThrow({ where: { id: user.id } }),
    ).toMatchObject({
      dotaAccountIdV2: 111992,
      rankTier: 73,
      fhUnavailable: false,
      pubStats: JSON.stringify(newerStats),
    });
  });

  it("doesn't resurrect rollback data cleared by another tab", async () => {
    const accountId = 111_994;
    const user = await makeUser("Legacy Clear Racer");
    const linked = await prisma.user.update({
      where: { id: user.id },
      data: {
        dotaAccountIdV2: accountId,
        legacyDotaAccountId: accountId,
        rankTier: 42,
      },
    });
    mockRequireUser.mockResolvedValue(sessionFor(linked));
    setRaceHook(
      onceAt("registration.updateDotaAccount.beforeLinkClaim", async () => {
        await prisma.user.update({
          where: { id: user.id },
          data: { legacyDotaAccountId: null },
        });
      }),
    );

    const res = await updateDotaAccount({}, accountForm(accountId));

    expect(res?.error).toMatch(/changed in another tab/i);
    expect(
      await prisma.user.findUniqueOrThrow({ where: { id: user.id } }),
    ).toMatchObject({
      // PostgreSQL's rollout trigger treats this one-column write exactly as
      // an old-binary unlink and mirrors it. SQLite has no rollout trigger.
      dotaAccountIdV2: ON_POSTGRES ? null : accountId,
      legacyDotaAccountId: null,
      rankTier: 42,
    });
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("doesn't clear metadata from an account linked in another tab", async () => {
    const user = await makeUser("Clear Relink Racer");
    await prisma.user.update({
      where: { id: user.id },
      data: {
        steamId: `not-numeric-${user.id}`,
        dotaAccountIdV2: null,
        rankTier: 42,
        fhUnavailable: true,
        pubStats: JSON.stringify(PUB_FIXTURE),
        pubStatsAt: new Date("2026-07-01T00:00:00Z"),
      },
    });
    mockRequireUser.mockResolvedValue(
      sessionFor(
        await prisma.user.findUniqueOrThrow({ where: { id: user.id } }),
      ),
    );
    setRaceHook(
      onceAt(
        "registration.updateDotaAccount.beforeClearMetadata",
        async () => {
          await prisma.user.update({
            where: { id: user.id },
            data: {
              dotaAccountIdV2: 999888,
              rankTier: 73,
              fhUnavailable: false,
              pubStats: JSON.stringify(PUB_FIXTURE),
              pubStatsAt: new Date("2026-08-01T00:00:00Z"),
            },
          });
        },
      ),
    );

    const res = await updateDotaAccount({}, new FormData());

    expect(res?.error).toMatch(/changed in another tab/i);
    expect(
      await prisma.user.findUniqueOrThrow({ where: { id: user.id } }),
    ).toMatchObject({
      dotaAccountIdV2: 999888,
      rankTier: 73,
      fhUnavailable: false,
      pubStats: JSON.stringify(PUB_FIXTURE),
    });
  });

  it("doesn't refresh metadata for an account relinked in another tab", async () => {
    const user = await makeUser("Refresh Relink Racer");
    const newerStats: PubStats = { ...PUB_FIXTURE, recentWins: 96 };
    await prisma.user.update({
      where: { id: user.id },
      data: { dotaAccountIdV2: 333111, rankTier: 42 },
    });
    mockRequireUser.mockResolvedValue(sessionFor(user));
    mockPubFetch.mockResolvedValueOnce({ ok: true, stats: PUB_FIXTURE });
    mockFetch.mockImplementationOnce(async () => {
      await prisma.user.update({
        where: { id: user.id },
        data: {
          dotaAccountIdV2: 333222,
          rankTier: null,
          pubStats: JSON.stringify(newerStats),
          pubStatsAt: new Date("2026-08-01T00:00:00Z"),
        },
      });
      return { ok: true, rankTier: 72, fhUnavailable: false };
    });

    const res = await refreshRank({}, new FormData());

    expect(res?.error).toMatch(/changed in another tab/i);
    const current = await prisma.user.findUniqueOrThrow({
      where: { id: user.id },
    });
    expect(current.dotaAccountIdV2).toBe(333222);
    expect(current.rankTier).toBeNull();
    expect(current.fhUnavailable).toBeNull();
    expect(current.pubStats).toBe(JSON.stringify(newerStats));
  });

  it("clears metadata from the old account even when the new fetch fails", async () => {
    const user = await makeUser("New Account Fetch Failure");
    const verifiedUser = await prisma.user.update({
      where: { id: user.id },
      data: {
        steamId: accountIdToSteamId64(444222),
        dotaAccountIdV2: 444111,
        rankTier: 53,
        fhUnavailable: true,
        pubStats: JSON.stringify(PUB_FIXTURE),
        pubStatsAt: new Date("2026-07-01T00:00:00Z"),
      },
    });
    mockRequireUser.mockResolvedValue(sessionFor(verifiedUser));
    mockFetch.mockResolvedValueOnce({
      ok: false,
      rankTier: null,
      fhUnavailable: null,
    });

    const res = await updateDotaAccount({}, accountForm(444222));

    expect(res?.message).toMatch(/couldn't fetch medal/i);
    const current = await prisma.user.findUniqueOrThrow({
      where: { id: user.id },
    });
    expect(current.dotaAccountIdV2).toBeNull();
    expect(current.rankTier).toBeNull();
    expect(current.fhUnavailable).toBeNull();
    expect(current.pubStats).toBeNull();
    expect(current.pubStatsAt).toBeNull();
  });

  it("preserves valid metadata when retrying the same account during an outage", async () => {
    const user = await makeUser("Same Account Fetch Failure");
    await prisma.user.update({
      where: { id: user.id },
      data: { dotaAccountIdV2: 555222, rankTier: 53, fhUnavailable: false },
    });
    mockRequireUser.mockResolvedValue(sessionFor(user));
    mockFetch.mockResolvedValueOnce({
      ok: false,
      rankTier: null,
      fhUnavailable: null,
    });

    const res = await updateDotaAccount({}, accountForm(555222));

    const current = await prisma.user.findUniqueOrThrow({
      where: { id: user.id },
    });
    expect(res?.message).toMatch(/legacy account refreshed/i);
    expect(current.dotaAccountIdV2).toBe(555222);
    expect(current.rankTier).toBe(53);
    expect(current.fhUnavailable).toBe(false);
  });
});

describe("pub-scouting snapshot capture (User.pubStats)", () => {
  beforeEach(() => mockFetch.mockReset());

  async function pubOf(userId: string) {
    const u = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
    return { raw: u.pubStats, at: u.pubStatsAt };
  }

  it("refreshPlayerData stores the snapshot beside the medal and reports it", async () => {
    const season = await makeSeason();
    const user = await makePlayer(season.id, "Scouted Player", 3000);
    await prisma.user.update({
      where: { id: user.id },
      data: { dotaAccountIdV2: 777 },
    });
    mockFetch.mockResolvedValue({ ok: true, rankTier: 55, fhUnavailable: null });
    mockPubFetch.mockResolvedValue({ ok: true, stats: PUB_FIXTURE });

    const res = await refreshPlayerData({}, new FormData());

    const { raw, at } = await pubOf(user.id);
    expect(raw && JSON.parse(raw)).toEqual(PUB_FIXTURE);
    expect(at).not.toBeNull();
    // Anchored: "1 scouting profile" singular — the plural would also match a
    // bare /1 scouting profile/, which is how a hard-coded "s" slipped by.
    expect(res?.message).toMatch(/1 scouting profile(?!s)/);
  });

  it("a failed pub fetch never wipes a stored snapshot (the rankTier rule)", async () => {
    const season = await makeSeason();
    const user = await makePlayer(season.id, "Kept Player", 3000);
    await prisma.user.update({
      where: { id: user.id },
      data: {
        dotaAccountIdV2: 778,
        pubStats: JSON.stringify(PUB_FIXTURE),
        pubStatsAt: new Date("2026-07-01T00:00:00Z"),
      },
    });
    mockFetch.mockResolvedValue({ ok: true, rankTier: 55, fhUnavailable: null });
    // Default mockPubFetch is ok:false — the failure case under test.

    await refreshPlayerData({}, new FormData());

    const { raw } = await pubOf(user.id);
    expect(raw && JSON.parse(raw)).toEqual(PUB_FIXTURE); // NOT wiped
  });

  it("ensurePubStats fetches only when the snapshot is MISSING — never a recurring login cost", async () => {
    const now = Date.UTC(2026, 7, 1);
    const user = await makeUser("Login Player");
    await prisma.user.update({
      where: { id: user.id },
      data: { dotaAccountIdV2: 779 },
    });
    const shape = {
      id: user.id,
      steamId: user.steamId,
      dotaAccountIdV2: 779,
      legacyDotaAccountId: null,
      pubStatsAt: null as Date | null,
    };
    mockPubFetch.mockResolvedValue({ ok: true, stats: PUB_FIXTURE });

    // Missing → fetches and stamps.
    await ensurePubStats(prisma, shape, now);
    expect(mockPubFetch).toHaveBeenCalledTimes(1);
    const first = await pubOf(user.id);
    expect(first.at?.getTime()).toBe(now);

    // Present — even a stale month-old snapshot — → no fetch at all. Login is
    // a one-time fill (the ensureRankTier rule); the admin sync owns staleness.
    await ensurePubStats(
      prisma,
      { ...shape, pubStatsAt: new Date(now - 30 * 86_400_000) },
      now,
    );
    expect(mockPubFetch).toHaveBeenCalledTimes(1);
  });

  it("ensurePubStats drops the result if the account was relinked mid-fetch", async () => {
    const now = Date.UTC(2026, 7, 1);
    const user = await makeUser("Relink Racer");
    // The fetch decision read dotaAccountIdV2 785…
    const shape = {
      id: user.id,
      steamId: user.steamId,
      dotaAccountIdV2: 785,
      legacyDotaAccountId: null,
      pubStatsAt: null as Date | null,
    };
    // …but by the time the write lands the row holds a DIFFERENT override
    // (a /me relink committed mid-flight). The WHERE must refuse the write —
    // the old account's scouting data must not describe the new link.
    await prisma.user.update({
      where: { id: user.id },
      data: { dotaAccountIdV2: 786 },
    });
    mockPubFetch.mockResolvedValue({ ok: true, stats: PUB_FIXTURE });

    await ensurePubStats(prisma, shape, now);

    const { raw, at } = await pubOf(user.id);
    expect(raw).toBeNull();
    expect(at).toBeNull();
  });

  it("doesn't overwrite a newer same-account snapshot that won the race", async () => {
    const now = Date.UTC(2026, 7, 1);
    const newerStats: PubStats = { ...PUB_FIXTURE, recentWins: 99 };
    const user = await makeUser("Snapshot Racer");
    await prisma.user.update({
      where: { id: user.id },
      data: { dotaAccountIdV2: 787 },
    });
    mockPubFetch.mockImplementationOnce(async () => {
      await prisma.user.update({
        where: { id: user.id },
        data: {
          pubStats: JSON.stringify(newerStats),
          pubStatsAt: new Date(now + 1_000),
        },
      });
      return { ok: true, stats: PUB_FIXTURE };
    });

    await ensurePubStats(
      prisma,
      {
        id: user.id,
        steamId: user.steamId,
        dotaAccountIdV2: 787,
        legacyDotaAccountId: null,
        pubStatsAt: null,
      },
      now,
    );

    const current = await pubOf(user.id);
    expect(current.raw && JSON.parse(current.raw)).toEqual(newerStats);
    expect(current.at?.getTime()).toBe(now + 1_000);
  });

  it("ensurePubStats writes nothing when OpenDota is unreachable", async () => {
    const user = await makeUser("Blip Player");
    // Default mockPubFetch is ok:false.
    await ensurePubStats(
      prisma,
      {
        id: user.id,
        steamId: user.steamId,
        dotaAccountIdV2: 780,
        legacyDotaAccountId: null,
        pubStatsAt: null,
      },
      Date.UTC(2026, 7, 1),
    );
    const { raw, at } = await pubOf(user.id);
    expect(raw).toBeNull();
    expect(at).toBeNull();
  });

  it("clearing the Dota account clears the snapshot with the medal", async () => {
    const user = await makeUser("Unlink Player");
    await prisma.user.update({
      where: { id: user.id },
      data: {
        // No derivable account: a non-numeric steamId means "clear" leaves
        // accountId null and takes the wipe branch.
        steamId: `x-${user.id}`,
        dotaAccountIdV2: 781,
        rankTier: 53,
        pubStats: JSON.stringify(PUB_FIXTURE),
        pubStatsAt: new Date(),
      },
    });
    mockRequireUser.mockResolvedValue(
      sessionFor(
        await prisma.user.findUniqueOrThrow({ where: { id: user.id } }),
      ),
    );

    const fd = new FormData();
    fd.set("dotaAccountId", "");
    const res = await updateDotaAccount({}, fd);
    expect(res?.error).toBeUndefined();

    const { raw, at } = await pubOf(user.id);
    expect(raw).toBeNull();
    expect(at).toBeNull();
  });
});
