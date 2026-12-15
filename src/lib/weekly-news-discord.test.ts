import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLeagueConfig } from "./league-config";
import { deleteCommunityLink, postCommunityLink, resolvePublicTextChannels } from "./discord-roles";
import { readMatchNightDiscussion } from "./weekly-news-discord";

vi.mock("./prisma", () => ({ prisma: {} }));
vi.mock("./discord", () => ({ getInhousePingRoleId: vi.fn() }));

const guildId = "111111111111111111";
const channelId = "222222222222222222";
const other = "333333333333333333";
const cfg = { token: "unit-test-bot", guildId };
const channel = {
  id: channelId, type: 0, guild_id: guildId,
  name: "general", permission_overwrites: [],
};
const from = new Date("2026-10-26T00:00:00Z");
const until = new Date("2026-10-26T05:00:00Z");
const signal = new AbortController().signal;
const read = () => readMatchNightDiscussion({ from, until, signal });
const fetchMock = vi.fn<typeof fetch>();
function message(person: number, content: string, extra = {}) {
  return {
    author: { id: `40000000000000000${person}`, username: "secret" },
    channel_id: channelId,
    id: `50000000000000000${person}`,
    type: 0,
    timestamp: from.toISOString(),
    content,
    ...extra,
  };
}

function serve(channels: unknown[] = [channel], base = "66560") {
  fetchMock
    .mockResolvedValueOnce(Response.json([{ id: guildId, permissions: base }]))
    .mockResolvedValueOnce(Response.json(channels));
}

beforeEach(() => {
  vi.stubEnv("LEAGUE_DEPLOY_ENV", "production");
  vi.stubEnv("VERCEL_ENV", undefined);
  vi.stubEnv("DISCORD_BOT_TOKEN", cfg.token);
  vi.stubEnv("DISCORD_GUILD_ID", guildId);
  vi.stubEnv("DISCORD_WEEKLY_NEWS_CHANNEL_IDS", undefined);
  vi.stubEnv("DISCORD_API_BASE", undefined);
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("public Discord channel resolution", () => {
  it("keeps dota-gamers in the US and defaults to discussion rooms only", () => {
    const shared = ["general", "captains-general", "captains", "captains-chat", "captain-general"];
    const community = ["season-reviews", "questions", "standin-requests", "🎙️-casting"];
    expect(createLeagueConfig({ NEXT_PUBLIC_LEAGUE_REGION: "us" }).weeklyNewsChannels)
      .toEqual([...shared, "dota-gamers", ...community]);
    expect(createLeagueConfig({ NEXT_PUBLIC_LEAGUE_REGION: "eu" }).weeklyNewsChannels)
      .toEqual([...shared, ...community]);
  });

  it("applies @everyone overrides to the guild's own base permissions", async () => {
    serve([{
      ...channel, name: "community-content",
      permission_overwrites: [{ id: guildId, type: 0, allow: "65536", deny: "0" }],
    }], "1024");
    expect(await resolvePublicTextChannels(cfg, ["#community-content"], signal)).toEqual([channelId]);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      `https://discord.com/api/v10/guilds/${guildId}/roles`,
      `https://discord.com/api/v10/guilds/${guildId}/channels`,
    ]);
  });

  it.each([
    ["a similarly named channel", [{ ...channel, name: "general-2" }]],
    ["ambiguous names", [channel, { ...channel, id: other }]],
    ["the publishing channel", [{ ...channel, name: "community-content" }]],
    ["a DM", [{ ...channel, type: 1 }]],
    ["a private thread", [{ ...channel, type: 12 }]],
    ["a different guild", [{ ...channel, guild_id: other }]],
    ["an adult channel", [{ ...channel, nsfw: true }]],
    ["unknown overrides", [{ ...channel, permission_overwrites: null }]],
    ["hidden history", [{ ...channel, permission_overwrites: [{ id: guildId, type: 0, deny: "65536", allow: "0" }] }]],
    ["private chat", [{ ...channel, permission_overwrites: [{ id: guildId, type: 0, deny: "1024", allow: "0" }] }]],
  ] as const)("never reads the history of %s", async (_label, channels) => {
    serve([...channels]);
    expect(await read()).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each(["0", "1024", "not-a-bitfield"])("fails closed for @everyone permissions %s", async (base) => {
    serve([channel], base);
    expect(await read()).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not let an override bypass the public channel check or fall back to a default", async () => {
    vi.stubEnv("DISCORD_WEEKLY_NEWS_CHANNEL_IDS", other);
    serve([channel, { ...channel, id: other, guild_id: other }]);
    expect(await read()).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe("weekly news Discord discussion", () => {
  it.each([
    ["DISCORD_BOT_TOKEN", undefined],
    ["DISCORD_GUILD_ID", undefined],
    ["DISCORD_WEEKLY_NEWS_CHANNEL_IDS", ""],
    ["DISCORD_WEEKLY_NEWS_CHANNEL_IDS", `${channelId},/not-an-id`],
    ["DISCORD_WEEKLY_NEWS_CHANNEL_IDS", Array.from({ length: 7 }, (_, i) => `40000000000000000${i}`).join(",")],
    ["LEAGUE_DEPLOY_ENV", "staging"],
    ["VERCEL_ENV", "preview"],
  ])("does no reads with %s set to %s", async (key, value) => {
    vi.stubEnv(key!, value);
    expect(await read()).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports only shared topics, counting each human once per topic across the sample", async () => {
    vi.stubEnv("DISCORD_WEEKLY_NEWS_CHANNEL_IDS", `${channelId}, ${other}, ${other}`);
    serve([channel, { ...channel, name: "match-chat", id: other }]);
    fetchMock.mockResolvedValueOnce(Response.json([
      message(1, "Rosh plus draft. @everyone secret!"),
      message(1, "Rosh Rosh Rosh"),
      message(2, "Aegis and last pick", { type: 19 }),
      message(3, "Roshan https://example.org/draft"),
      message(4, "gg"),
      message(5, "draft", { webhook_id: other }),
      message(5, "draft", { author: { id: other, bot: true } }),
      message(5, "draft", { type: 6 }),
      message(5, "draft", { channel_id: other }),
      message(5, "draft", { guild_id: other }),
      message(5, "draft", { timestamp: until.toISOString() }),
      message(5, "draft", { timestamp: new Date(from.getTime() - 1).toISOString() }),
      message(5, "draft", { edited_timestamp: until.toISOString() }),
      message(5, "> Rosh"),
      message(5, "<:rosh:333333333333333333>"),
    ])).mockResolvedValueOnce(Response.json([
      message(2, "Draft", { channel_id: other }),
      message(6, "ROSH and counterpick", { channel_id: other }),
    ]));
    expect(await read()).toBe(
      "Roshan or the Aegis drew comments from 4 of the 5 people in this week’s Discord sample. 3 of them mentioned the draft in the same posts.",
    );
    expect(fetchMock).toHaveBeenCalledTimes(4);
    for (const [, options] of fetchMock.mock.calls) {
      expect(options).toMatchObject({
        method: "GET", cache: "no-store", redirect: "error",
        headers: { Authorization: `Bot ${cfg.token}` },
      });
      expect(options?.signal).toBe(fetchMock.mock.calls[0][1]?.signal);
    }
  });

  it("reports talk of a dispute without repeating allegations or declaring a ruling", async () => {
    serve([{ ...channel, name: "captains-chat" }]);
    fetchMock.mockResolvedValueOnce(Response.json([
      message(1, "secret cheater dispute over a stand-in"),
      message(2, "did a referee rule on the standin?"),
      message(3, "no ruling yet, the substitute did nothing wrong"),
      message(4, "which league rules?"),
    ]));
    expect(await read()).toBe(
      "Rules or officiating drew comments from all 4 people in this week’s Discord sample. 3 of them mentioned stand-ins in the same posts.",
    );
  });

  it("does not infer a link from separate messages or one prolific speaker", async () => {
    serve();
    fetchMock.mockResolvedValueOnce(Response.json([
      message(1, "rules and stand-ins"), message(1, "rules stand-ins"), message(1, "rule standin"),
      message(2, "stand-in rules"), message(3, "rules"), message(3, "stand-ins"),
    ]));
    expect(await read()).toBe(
      "Rules or officiating drew comments from all 3 people in this week’s Discord sample. 3 people brought up stand-ins.",
    );
  });

  it("samples at most two pages newest-first, starting immediately before the cutoff", async () => {
    serve();
    const page = Array.from({ length: 100 }, (_, i) => message(i % 2, "buyback"));
    fetchMock.mockResolvedValueOnce(Response.json(page))
      .mockResolvedValueOnce(Response.json([...page.slice(1), message(3, "buy back")]));
    expect(await read()).toBe("Buybacks drew comments from all 3 people in this week’s Discord sample.");
    const cutoff = (BigInt(until.getTime() - 1420070400000) << BigInt(22)).toString();
    expect(fetchMock.mock.calls.slice(2).map(([url]) => url)).toEqual(
      [cutoff, page[99].id].map((before) =>
        `https://discord.com/api/v10/channels/${channelId}/messages?limit=100&before=${before}`,
      ),
    );
  });

  it("omits chatter on a weak signal or without Message Content access", async () => {
    serve();
    fetchMock.mockResolvedValueOnce(Response.json([
      message(1, "Rosh"), message(1, "Rosh"), message(2, "Rosh"), message(3, ""), message(4, "gg"),
    ]));
    expect(await read()).toBeNull();
  });

  it.each([403, 429, 503])("ignores unsuccessful HTTP %s responses even with valid JSON", async (status) => {
    serve();
    fetchMock.mockResolvedValueOnce(Response.json([1, 2, 3].map((n) => message(n, "Roshan")), { status }));
    expect(await read()).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it.each(["timeout", "cancel"] as const)("reads rooms concurrently and handles %s", async (reason) => {
    const caller = new AbortController();
    const timer = new AbortController();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValueOnce(timer.signal);
    serve([channel, { ...channel, name: "questions", id: other }]);
    // Hang the first room. The second must finish both pages before the deadline.
    fetchMock.mockImplementationOnce(async (_, options) => new Promise<Response>((_, reject) => {
      options?.signal?.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
    }));
    const page = Array.from({ length: 100 }, () => message(1, "standin", { channel_id: other }));
    fetchMock.mockResolvedValueOnce(Response.json(page)).mockResolvedValueOnce(Response.json(
      [2, 3].map((n) => message(n, "stand-in", { channel_id: other })),
    ));
    const pending = readMatchNightDiscussion({ from, until, signal: caller.signal });
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(fetchMock).toHaveBeenCalledTimes(5);
    expect(timeout).toHaveBeenCalledWith(4000);
    (reason === "timeout" ? timer : caller).abort();
    expect(await pending).toBe(reason === "cancel"
      ? null
      : "Stand-ins drew comments from all 3 people in this week’s Discord sample.");
  });

  it("keeps successful reads but starts no further pages after a rate limit", async () => {
    serve([channel, { ...channel, name: "questions", id: other }]);
    fetchMock.mockResolvedValueOnce(Response.json({}, { status: 429 }));
    const page = Array.from({ length: 100 }, (_, n) => message(n % 3, "draft", { channel_id: other }));
    fetchMock.mockImplementationOnce(async () => {
      await new Promise<void>((resolve) => setImmediate(resolve));
      return Response.json(page);
    });
    expect(await read()).toBe("The draft drew comments from all 3 people in this week’s Discord sample.");
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it("retains the first page if a second page fails", async () => {
    serve();
    const page = Array.from({ length: 100 }, (_, n) => message(n % 3, "buyback"));
    fetchMock.mockResolvedValueOnce(Response.json(page)).mockRejectedValueOnce(new Error("offline"));
    expect(await read()).toBe("Buybacks drew comments from all 3 people in this week’s Discord sample.");
  });

  it("stops silently on a network error or an aborted read", async () => {
    serve();
    fetchMock.mockRejectedValueOnce(new Error("offline"));
    expect(await read()).toBeNull();
    expect(await readMatchNightDiscussion({ from, until, signal: AbortSignal.abort() })).toBeNull();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});

describe("weekly recap delivery to #community-content", () => {
  const room = { ...channel, name: "community-content" };
  const messageId = "999999999999999999";
  const content = "📰 Week 2 recap\n<https://league.example/news?post=week2>";
  const nonce = "0123456789abcdef01234567";
  const post = () => postCommunityLink(content, nonce, signal);
  const endpoint = `https://discord.com/api/v10/channels/${channelId}/messages`;

  it("sends a silent, deduplicated link only to the publishing room", async () => {
    vi.stubEnv("DISCORD_WEEKLY_NEWS_CHANNEL_IDS", other);
    serve([{ ...channel, id: other }, room]);
    fetchMock.mockResolvedValueOnce(Response.json({ id: messageId, channel_id: channelId }));
    expect(await post()).toEqual({ messageId });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    const [url, init] = fetchMock.mock.calls[2];
    expect(url).toBe(endpoint);
    expect(init).toMatchObject({
      method: "POST",
      signal,
      redirect: "error",
      headers: { Authorization: `Bot ${cfg.token}` },
    });
    expect(JSON.parse(String(init?.body))).toEqual({
      content, nonce, enforce_nonce: true, allowed_mentions: { parse: [] }, flags: 4096,
    });
  });

  it("removes only the stored message in the same public room", async () => {
    serve([room]);
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    expect(await deleteCommunityLink(messageId)).toBe("deleted");
    expect(fetchMock).toHaveBeenLastCalledWith(`${endpoint}/${messageId}`,
      expect.objectContaining({ method: "DELETE", body: undefined }));
  });

  it.each([
    ["absent", [channel]],
    ["ambiguous", [room, { ...room, id: other }]],
    ["another league", [{ ...room, guild_id: other }]],
    ["private", [{ ...room, permission_overwrites: [{ id: guildId, type: 0, deny: "1024", allow: "0" }] }]],
  ] as const)("makes no writes when the room is %s", async (_reason, rooms) => {
    serve([...rooms]);
    serve([...rooms]);
    expect(await post()).toBe("retry");
    expect(await deleteCommunityLink(messageId)).toBe("failed");
    expect(fetchMock.mock.calls.map(([, init]) => init?.method)).toEqual(["GET", "GET", "GET", "GET"]);
  });

  it.each([
    ["VERCEL_ENV", "preview"],
    ["LEAGUE_DEPLOY_ENV", "staging"],
    ["DISCORD_BOT_TOKEN", ""],
    ["DISCORD_GUILD_ID", ""],
  ])("does nothing with %s set to %s", async (key, value) => {
    vi.stubEnv(key, value);
    expect(await post()).toBe("retry");
    expect(await deleteCommunityLink(messageId)).toBe("failed");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("can retry after an aborted or failed lookup because no POST was attempted", async () => {
    expect(await postCommunityLink(content, nonce, AbortSignal.abort())).toBe("retry");
    expect(fetchMock).not.toHaveBeenCalled();
    fetchMock.mockRejectedValueOnce(new Error("offline")).mockResolvedValueOnce(Response.json([room]));
    expect(await post()).toBe("retry");
    expect(fetchMock.mock.calls.map(([, init]) => init?.method)).toEqual(["GET", "GET"]);
  });

  it.each([403, 429])("can retry a refused POST (%s)", async (status) => {
    serve([room]);
    fetchMock.mockResolvedValueOnce(Response.json({ id: messageId, channel_id: channelId }, { status }));
    expect(await post()).toBe("retry");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it.each([
    ["server error", () => new Response(null, { status: 502 })],
    ["invalid JSON", () => new Response("{")],
    ["wrong room", () => Response.json({ id: messageId, channel_id: other })],
    ["bad message id", () => Response.json({ id: "bad/id", channel_id: channelId })],
    ["lost response", () => { throw new Error("connection closed"); }],
  ] as const)("does not blindly retry an uncertain POST after %s", async (_reason, respond) => {
    serve([room]);
    fetchMock.mockImplementationOnce(async () => respond());
    expect(await post()).toBe("uncertain");
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it("reports failed deletes and never builds a DELETE path from a malformed id", async () => {
    serve([room]);
    fetchMock.mockResolvedValueOnce(Response.json({}, { status: 403 }));
    expect(await deleteCommunityLink(messageId)).toBe("failed");
    serve([room]);
    expect(await deleteCommunityLink("../bad-id")).toBe("failed");
    const deletes = fetchMock.mock.calls.filter(([, init]) => init?.method === "DELETE");
    expect(deletes.map(([url]) => url)).toEqual([`${endpoint}/${messageId}`]);
  });
});
