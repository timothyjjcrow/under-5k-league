import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const stream = {
  id: "9000",
  type: "live",
  started_at: "2026-07-02T16:22:00Z",
  user_id: "123",
  user_login: "player_one",
  user_name: "Player_One",
  title: "League night",
  game_id: "29595",
  game_name: "Dota 2",
};
const http = vi.fn<typeof fetch>();

beforeEach(() => {
  vi.stubEnv("TWITCH_CLIENT_ID", "client");
  vi.stubEnv("TWITCH_CLIENT_SECRET", "secret");
  vi.stubEnv("TWITCH_API_BASE", "https://api.example.test/helix");
  vi.stubEnv("TWITCH_ID_BASE", "https://id.example.test/oauth2");
  vi.stubGlobal("fetch", http);
  http.mockResolvedValueOnce(Response.json({ access_token: "app-token" }));
});

afterEach(() => {
  http.mockReset();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetModules(); // per-process bearer cache
});

describe("fetchLiveStreams", () => {
  it("keeps every live channel when Twitch includes a cursor after all requested IDs", async () => {
    const { fetchLiveStreams } = await import("./twitch-api");
    const other = { ...stream, id: "9001", user_id: "456", user_login: "another", game_id: "", game_name: "" };
    http.mockResolvedValueOnce(Response.json({ data: [other, stream], pagination: { cursor: "next" } }))
      .mockResolvedValueOnce(Response.json({ data: [stream], pagination: { cursor: "next" } }));

    const batch = await fetchLiveStreams(["123", "456", "123"]);
    expect(batch?.get("123")?.gameId).toBe("29595");
    expect(batch?.get("456")?.gameId).toBe("");
    expect((await fetchLiveStreams(["123"]))?.get("123")?.streamId).toBe("9000");
    expect(http).toHaveBeenCalledTimes(3); // token and two complete lookups
  });

  it("never counts a missing channel as offline on an incomplete or invalid page", async () => {
    const { fetchLiveStreams } = await import("./twitch-api");
    for (const data of [[stream], [stream, stream], [stream, { ...stream, id: "9001", user_id: "999" }]]) {
      http.mockResolvedValueOnce(Response.json({ data, pagination: { cursor: "next" } }));
      expect(await fetchLiveStreams(["123", "456"])).toBeNull();
    }
    for (const cursor of [null, 42, "", "  "]) {
      http.mockResolvedValueOnce(Response.json({ data: [stream], pagination: { cursor } }));
      expect(await fetchLiveStreams(["123"])).toBeNull();
    }
  });

  it("looks up the whole batch by Twitch id and keeps non-Dota distinct from offline", async () => {
    const { fetchLiveStreams } = await import("./twitch-api");
    http.mockResolvedValueOnce(Response.json({
      data: [
        stream,
        { ...stream, id: "9001", user_id: "456", user_login: "another", game_id: "", game_name: "" },
      ],
      pagination: {},
    }));
    const live = await fetchLiveStreams(["123", "456", "123", "789"]);
    expect(http).toHaveBeenCalledTimes(2);
    expect(http).toHaveBeenLastCalledWith(
      "https://api.example.test/helix/streams?first=100&user_id=123&user_id=456&user_id=789",
      expect.objectContaining({
        cache: "no-store",
        headers: { Authorization: "Bearer app-token", "Client-Id": "client" },
      }),
    );
    expect(live?.get("123")).toEqual({
      twitchUserId: "123", login: "player_one", displayName: "Player_One",
      streamId: "9000", startedAtMs: Date.parse(stream.started_at),
      title: stream.title, gameId: "29595", gameName: "Dota 2",
    });
    expect(live?.get("456")?.gameId).toBe("");
    expect(live?.has("789")).toBe(false);
  });

  it("retries a revoked token within the same deadline and honors the caller's signal", async () => {
    const { fetchLiveStreams } = await import("./twitch-api");
    http.mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ access_token: "new" }))
      .mockResolvedValueOnce(Response.json({ data: [] }));
    const controller = new AbortController();
    expect(await fetchLiveStreams(["123"], controller.signal)).toEqual(new Map());
    expect(http).toHaveBeenCalledTimes(4);
    const deadline = http.mock.calls[0][1]?.signal;
    expect(deadline?.aborted).toBe(false);
    for (const [, init] of http.mock.calls) expect(init?.signal).toBe(deadline);
    controller.abort();
    expect(deadline?.aborted).toBe(true);
    expect(await fetchLiveStreams(["123"], controller.signal)).toBeNull();
    expect(http).toHaveBeenCalledTimes(4);
  });

  it("never fetches invalid ids, an empty batch, or a partial batch", async () => {
    const { fetchLiveStreams } = await import("./twitch-api");
    expect(await fetchLiveStreams([])).toEqual(new Map());
    expect(await fetchLiveStreams(["123", "456&user_id=789"])).toBeNull();
    expect(await fetchLiveStreams(Array.from({ length: 101 }, (_, i) => String(i + 1)))).toBeNull();
    expect(http).not.toHaveBeenCalled();
  });

  it("treats malformed, partial and failed lookups as unknown", async () => {
    const { fetchLiveStreams } = await import("./twitch-api");
    for (const body of [
      null, {}, { data: [], pagination: { cursor: "more" } },
      { data: [stream, null] },
      { data: [stream, stream] },
      { data: [{ ...stream, user_id: "999" }] },
      { data: [{ ...stream, id: "bad" }] },
      { data: [{ ...stream, user_login: "../bad" }] },
      { data: [{ ...stream, type: "rerun" }] },
      { data: [{ ...stream, started_at: "bad" }] },
      { data: [{ ...stream, game_id: null }] },
    ]) {
      http.mockResolvedValueOnce(Response.json(body));
      expect(await fetchLiveStreams(["123"])).toBeNull();
    }
    http.mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(new Response("not JSON"))
      .mockRejectedValueOnce(new Error("timeout"));
    for (let i = 0; i < 3; ++i) expect(await fetchLiveStreams(["123"])).toBeNull();
  });
});

describe("fetchVerifiedClip", () => {
  const clip = {
    id: "ClutchPlay-_2", title: "Map steal", game_id: "29595", duration: 28.5,
    creator_name: "Angel", broadcaster_name: "LeagueCaster",
  };
  const url = "https://clips.twitch.tv/ClutchPlay-_2?tracking=test";
  it("submits only the slug and reads the clip's creators and metadata from Twitch", async () => {
    const { fetchVerifiedClip } = await import("./twitch-api");
    http.mockResolvedValueOnce(Response.json({ data: [clip] }));
    expect(await fetchVerifiedClip(url)).toEqual({
      clipId: clip.id, broadcaster: "LeagueCaster", creator: "Angel", title: "Map steal", duration: 28.5,
    });
    expect(http.mock.calls[1][0]).toBe("https://api.example.test/helix/clips?id=ClutchPlay-_2");
  });

  it("rejects other hosts before authorizing, and missing, malformed or unrelated clips", async () => {
    const { fetchVerifiedClip } = await import("./twitch-api");
    expect(await fetchVerifiedClip("https://invalid.example/clip/abc")).toBeNull();
    expect(http).not.toHaveBeenCalled();
    for (const data of [[], [{ ...clip, game_id: "0" }], [{ ...clip, id: "other" }], [{...clip, duration: -1}], null]) {
      http.mockResolvedValueOnce(Response.json({ data }));
      expect(await fetchVerifiedClip(url)).toBeNull();
    }
    http.mockRejectedValueOnce(new Error("timeout"));
    expect(await fetchVerifiedClip(url)).toBeNull();
  });
});

it("keeps only public full VODs from the requested broadcaster with a Twitch stream ID", async () => {
  const { fetchArchiveVideos } = await import("./twitch-api");
  const video = { user_id: "123", id: "765", type: "archive", viewable: "public", duration: "3h12m45s", stream_id: "543" };
  http.mockResolvedValueOnce(Response.json({ data: [
    video, { ...video, id: "321", type: "highlight" }, { ...video, viewable: "private", stream_id: "616" },
    { ...video, id: "555", user_id: "456" }, { ...video, stream_id: "" }, { ...video, id: "../bad" },
    { ...video, stream_id: "12", duration: "" },
  ] }));
  expect(await fetchArchiveVideos("123")).toEqual(new Map([["543", { videoId: "765", durationSecs: 11565 }]]));
  expect(http).toHaveBeenCalledTimes(2);
  http.mockResolvedValueOnce(new Response(null, { status: 503 }));
  expect(await fetchArchiveVideos("123")).toBeNull();
});
