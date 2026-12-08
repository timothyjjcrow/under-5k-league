import { describe, it, expect, vi, afterEach } from "vitest";
import {
  steamIdToAccountId,
  accountIdToSteamId64,
  parseAccountId,
  parseMatchId,
  parseLeagueId,
  fetchRankTier,
  fetchPubStats,
  fetchOpenDotaMatch,
  fetchRecentMatchIds,
  fetchLeagueMatchIds,
} from "./dota";
import { PUB_MATCH_FIELDS, summarizePubMatches } from "./pub-scout";

describe("bounded OpenDota fetches", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("starts no request when an absolute deadline has insufficient time", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const options = { deadlineMs: Date.now() + 100 };

    expect(await fetchOpenDotaMatch("8880928888", options)).toBeNull();
    expect(await fetchRecentMatchIds(123, 20, options)).toBeNull();
    expect(await fetchLeagueMatchIds("17119", options)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("starts no request after its caller signal is aborted", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const controller = new AbortController();
    controller.abort();

    expect(
      await fetchOpenDotaMatch("8880928888", {
        signal: controller.signal,
      }),
    ).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("fetchOpenDotaMatch's missing report", () => {
  afterEach(() => vi.unstubAllGlobals());

  const answer = (status: number) =>
    vi.fn(async (_url: string) => ({
      ok: status >= 200 && status < 300,
      status,
      json: async () => ({ error: "x" }),
    }));

  it("flags a 404 as missing: OpenDota has no such match", async () => {
    vi.stubGlobal("fetch", answer(404));
    const report = { missing: false };
    expect(await fetchOpenDotaMatch("8880928888", {}, report)).toBeNull();
    expect(report.missing).toBe(true);
  });

  it("leaves a refusal, an outage or a bad body unflagged, for a retry", async () => {
    for (const status of [429, 500, 503, 200]) {
      vi.stubGlobal("fetch", answer(status));
      const report = { missing: false };
      expect(await fetchOpenDotaMatch("8880928888", {}, report)).toBeNull();
      expect(report.missing, `status ${status}`).toBe(false);
    }
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("timeout");
      }),
    );
    const report = { missing: false };
    expect(await fetchOpenDotaMatch("8880928888", {}, report)).toBeNull();
    expect(report.missing).toBe(false);
  });
});

describe("fetchLeagueMatchIds", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("uses the amateur-compatible feed and normalizes unique safe ids", async () => {
    const fetchMock = vi.fn(async (_url: string) => ({
      ok: true,
      json: async () => [
        8973220882,
        "8973213121",
        8973220882,
        "8973220882",
      ],
    }));
    vi.stubGlobal("fetch", fetchMock);

    expect(await fetchLeagueMatchIds("20001")).toEqual([
      8973220882, 8973213121,
    ]);
    const requestedUrl = new URL(String(fetchMock.mock.calls[0]?.[0]));
    expect(requestedUrl.pathname).toBe("/api/leagues/20001/matchIds");
  });

  it("keeps a successful empty league feed distinct from an outage", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, json: async () => [] })),
    );

    expect(await fetchLeagueMatchIds("20001")).toEqual([]);
  });

  it("returns null for a malformed league feed", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, json: async () => ({ matchIds: [] }) })),
    );
    expect(await fetchLeagueMatchIds("20001")).toBeNull();

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => [8973220882, "not-a-match-id"],
      })),
    );
    expect(await fetchLeagueMatchIds("20001")).toBeNull();

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        json: async () => {
          throw new SyntaxError("bad json");
        },
      })),
    );
    expect(await fetchLeagueMatchIds("20001")).toBeNull();
  });

  it("returns null for HTTP and network failures", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false, json: async () => [] })),
    );
    expect(await fetchLeagueMatchIds("20001")).toBeNull();

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("network failure");
      }),
    );
    expect(await fetchLeagueMatchIds("20001")).toBeNull();
  });
});

describe("steamIdToAccountId", () => {
  it("converts a SteamID64 to a 32-bit Dota account id and back", () => {
    expect(steamIdToAccountId("76561198030654385")).toBe(70388657);
    expect(accountIdToSteamId64(70388657)).toBe("76561198030654385");
  });
  it("returns null for values below the Steam64 base or non-numeric", () => {
    expect(steamIdToAccountId("123")).toBeNull();
    expect(steamIdToAccountId("not-a-number")).toBeNull();
    expect(steamIdToAccountId(accountIdToSteamId64(0x100000000))).toBeNull();
  });
});

describe("parseMatchId", () => {
  it("extracts the id from raw values and URLs", () => {
    expect(parseMatchId("8880928888")).toBe("8880928888");
    expect(parseMatchId("https://www.opendota.com/matches/8880928888")).toBe(
      "8880928888",
    );
    expect(parseMatchId("https://www.dotabuff.com/matches/8880928888")).toBe(
      "8880928888",
    );
    expect(parseMatchId("  8880928888 ")).toBe("8880928888");
  });
  it("returns null when there's no id", () => {
    expect(parseMatchId("garbage")).toBeNull();
  });
});

describe("parseLeagueId", () => {
  it("extracts the id from raw values and URLs", () => {
    expect(parseLeagueId("17119")).toBe("17119");
    expect(parseLeagueId("  17119 ")).toBe("17119");
    expect(parseLeagueId("https://www.dota2.com/leagues/17119")).toBe("17119");
  });

  // THE regression: a bare /(\d+)/ took the first digit run, so the domain the
  // admin card itself points at parsed to "2" — and a truthy-but-wrong league id
  // silently switches auto-sync to league-feed-only, disabling all result
  // import. The digit floor is what makes the URL safe to paste.
  it("skips the '2' in dota2.com rather than storing it as the league id", () => {
    expect(parseLeagueId("https://www.dota2.com/leagues/17119")).not.toBe("2");
    expect(parseLeagueId("dota2.com")).toBeNull();
    expect(parseLeagueId("Dota 2 league 17119")).toBe("17119");
  });

  it("returns null when there's no plausible id", () => {
    expect(parseLeagueId("garbage")).toBeNull();
    expect(parseLeagueId("")).toBeNull();
    expect(parseLeagueId("123")).toBeNull(); // under the floor
  });
});

describe("parseAccountId", () => {
  it("accepts a raw 32-bit account id", () => {
    expect(parseAccountId("86745912")).toBe(86745912);
  });
  it("converts a pasted SteamID64", () => {
    expect(parseAccountId("76561198046011640")).toBe(85745912);
  });
  it("extracts the id from Dotabuff/OpenDota player URLs", () => {
    expect(parseAccountId("https://www.dotabuff.com/players/86745912")).toBe(
      86745912,
    );
    expect(parseAccountId("https://www.opendota.com/players/86745912")).toBe(
      86745912,
    );
  });
  it("rejects ids beyond 32 bits (mis-pasted / truncated SteamID64)", () => {
    expect(parseAccountId("4294967296")).toBeNull(); // 2^32
    expect(parseAccountId("9007199254740991")).toBeNull();
  });
  it("accepts the 32-bit boundary and rejects garbage", () => {
    expect(parseAccountId("4294967295")).toBe(4294967295);
    expect(steamIdToAccountId(accountIdToSteamId64(0xffffffff))).toBe(
      0xffffffff,
    );
    expect(parseAccountId("no digits here")).toBeNull();
  });
});

describe("fetchRankTier", () => {
  afterEach(() => vi.unstubAllGlobals());

  const stubFetch = (impl: () => Promise<unknown>) =>
    vi.stubGlobal("fetch", vi.fn(impl));

  it("returns ok:true with the medal on a 200", async () => {
    stubFetch(async () => ({
      ok: true,
      json: async () => ({ rank_tier: 55 }),
    }));
    expect(await fetchRankTier(123)).toEqual({
      ok: true,
      rankTier: 55,
      fhUnavailable: null,
    });
  });

  it("returns ok:true rankTier:null when the profile has no rank", async () => {
    stubFetch(async () => ({
      ok: true,
      json: async () => ({ rank_tier: null }),
    }));
    expect(await fetchRankTier(123)).toEqual({
      ok: true,
      rankTier: null,
      fhUnavailable: null,
    });
  });

  it("carries the private-match-data flag when OpenDota includes it", async () => {
    stubFetch(async () => ({
      ok: true,
      json: async () => ({
        rank_tier: 44,
        profile: { fh_unavailable: true },
      }),
    }));
    expect(await fetchRankTier(123)).toEqual({
      ok: true,
      rankTier: 44,
      fhUnavailable: true,
    });

    stubFetch(async () => ({
      ok: true,
      json: async () => ({ rank_tier: 44, profile: { fh_unavailable: false } }),
    }));
    expect((await fetchRankTier(123)).fhUnavailable).toBe(false);

    // Non-boolean junk → unknown, never a guess.
    stubFetch(async () => ({
      ok: true,
      json: async () => ({ rank_tier: 44, profile: { fh_unavailable: "yes" } }),
    }));
    expect((await fetchRankTier(123)).fhUnavailable).toBeNull();
  });

  it("returns ok:FALSE on a 429 rate limit — not a null medal", async () => {
    stubFetch(async () => ({ ok: false, status: 429, json: async () => ({}) }));
    expect(await fetchRankTier(123)).toEqual({
      ok: false,
      rankTier: null,
      fhUnavailable: null,
    });
  });

  it("returns ok:FALSE when the request throws (timeout / network)", async () => {
    stubFetch(async () => {
      throw new Error("The operation timed out");
    });
    expect(await fetchRankTier(123)).toEqual({
      ok: false,
      rankTier: null,
      fhUnavailable: null,
    });
  });
});

describe("fetchPubStats", () => {
  afterEach(() => vi.unstubAllGlobals());

  const okJson = (body: unknown) => ({ ok: true, json: async () => body });

  // Route by URL: the fetcher fires /wl, /heroes and /matches in parallel.
  const stubEndpoints = (
    wl: () => Promise<unknown> | unknown,
    heroes: () => Promise<unknown> | unknown,
    matches: () => Promise<unknown> | unknown = () => okJson([]),
  ) => {
    const fetchMock = vi.fn(async (url: string) =>
      String(url).includes("/wl")
        ? wl()
        : String(url).includes("/matches")
          ? matches()
          : heroes(),
    );
    vi.stubGlobal("fetch", fetchMock);
    return fetchMock;
  };

  it("distinguishes an unavailable account from a shared provider failure", async () => {
    const missing = () => ({ ok: false, status: 404 });
    vi.stubGlobal("fetch", vi.fn(missing));
    expect(await fetchRankTier(123)).toMatchObject({ ok: false, accountMissing: true });
    stubEndpoints(missing, () => okJson([]));
    expect(await fetchPubStats(123)).toEqual({ ok: false, stats: null, accountMissing: true });
    stubEndpoints(missing, () => ({ ok: false, status: 429 }));
    expect(await fetchPubStats(123)).toEqual({ ok: false, stats: null });
  });

  const NO_SCOUT = summarizePubMatches([]);

  it("composes all three endpoints into one snapshot", async () => {
    const ranked = {
      hero_id: 26,
      player_slot: 1,
      radiant_win: true,
      game_mode: 22,
      lobby_type: 7,
      duration: 2400,
      last_hits: 60,
      average_rank: 63,
      cluster: 122,
    };
    stubEndpoints(
      () => okJson({ win: 54, lose: 46 }),
      () =>
        okJson([
          // hero_id served as a STRING — the endpoint's documented quirk.
          { hero_id: "14", games: 220, win: 121, last_played: 1_722_200_000 },
          { hero_id: 74, games: 180, win: 92, last_played: 1_700_000_000 },
          { hero_id: 99, games: 0, win: 0, last_played: 0 },
        ]),
      () => okJson([ranked, { ...ranked, game_mode: 23, lobby_type: 0 }]),
    );
    expect(await fetchPubStats(123)).toEqual({
      ok: true,
      stats: {
        recentWins: 54,
        recentLosses: 46,
        totalGames: 400,
        lastPlayedAt: 1_722_200_000,
        topHeroes: [
          { heroId: 14, games: 220, wins: 121 },
          { heroId: 74, games: 180, wins: 92 },
        ],
        scout: summarizePubMatches([
          ranked,
          { ...ranked, game_mode: 23, lobby_type: 0 },
        ]),
      },
    });
  });

  it("asks for every mode's last 100 games and only the fields it reads", async () => {
    const fetchMock = stubEndpoints(
      () => okJson({ win: 1, lose: 1 }),
      () => okJson([]),
    );
    await fetchPubStats(123);
    const url = fetchMock.mock.calls
      .map(([u]) => String(u))
      .find((u) => u.includes("/matches"));
    expect(url).toContain("/players/123/matches?limit=100&significant=0&");
    for (const field of PUB_MATCH_FIELDS) {
      expect(url).toContain(`project=${field}`);
    }
  });

  it("an all-zero answer is a REAL answer (private data), not a failure", async () => {
    stubEndpoints(
      () => okJson({ win: 0, lose: 0 }),
      () => okJson([]),
    );
    expect(await fetchPubStats(123)).toEqual({
      ok: true,
      stats: {
        recentWins: 0,
        recentLosses: 0,
        totalGames: 0,
        lastPlayedAt: null,
        topHeroes: [],
        scout: NO_SCOUT,
      },
    });
  });

  it("returns ok:FALSE when either endpoint fails — half an answer is no answer", async () => {
    stubEndpoints(
      () => okJson({ win: 10, lose: 5 }),
      () => ({ ok: false, status: 429, json: async () => ({}) }),
    );
    expect(await fetchPubStats(123)).toEqual({ ok: false, stats: null });

    stubEndpoints(
      () => ({ ok: false, status: 500, json: async () => ({}) }),
      () => okJson([]),
    );
    expect(await fetchPubStats(123)).toEqual({ ok: false, stats: null });

    stubEndpoints(
      () => okJson({ win: 10, lose: 5 }),
      () => okJson([]),
      () => ({ ok: false, status: 429, json: async () => ({}) }),
    );
    expect(await fetchPubStats(123)).toEqual({ ok: false, stats: null });

    stubEndpoints(
      () => okJson({ win: 10, lose: 5 }),
      () => okJson([]),
      () => okJson({ error: "rate limited" }),
    );
    expect(await fetchPubStats(123)).toEqual({ ok: false, stats: null });
  });

  it("returns ok:FALSE on malformed bodies and thrown requests", async () => {
    stubEndpoints(
      () => okJson({ error: "rate limited" }),
      () => okJson([]),
    );
    expect(await fetchPubStats(123)).toEqual({ ok: false, stats: null });

    stubEndpoints(
      () => {
        throw new Error("The operation timed out");
      },
      () => okJson([]),
    );
    expect(await fetchPubStats(123)).toEqual({ ok: false, stats: null });
  });

  it("caps topHeroes at 5, ordered by games", async () => {
    stubEndpoints(
      () => okJson({ win: 1, lose: 1 }),
      () =>
        okJson(
          Array.from({ length: 8 }, (_, i) => ({
            hero_id: i + 1,
            games: 10 + i,
            win: 5,
            last_played: 100 + i,
          })),
        ),
    );
    const res = await fetchPubStats(123);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.stats.topHeroes.map((h) => h.heroId)).toEqual([8, 7, 6, 5, 4]);
      expect(res.stats.lastPlayedAt).toBe(107);
    }
  });
});
