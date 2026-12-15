import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createLeagueConfig } from "./league-config";
import { deleteCommunityLink, postCommunityLink, resolvePublicTextChannels } from "./discord-roles";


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
const signal = new AbortController().signal;
const read = () => resolvePublicTextChannels(cfg, ["general"], signal, process.env.DISCORD_WEEKLY_NEWS_CHANNEL_IDS?.split(","));
const fetchMock = vi.fn<typeof fetch>();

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
    const shared = ["community-content", "announcements", "general", "captains-general", "captains", "captains-chat", "captain-general"];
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
    ["a different public channel", [{ ...channel, name: "community-content" }]],
    ["a DM", [{ ...channel, type: 1 }]],
    ["a private thread", [{ ...channel, type: 12 }]],
    ["a different guild", [{ ...channel, guild_id: other }]],
    ["an adult channel", [{ ...channel, nsfw: true }]],
    ["unknown overrides", [{ ...channel, permission_overwrites: null }]],
    ["hidden history", [{ ...channel, permission_overwrites: [{ id: guildId, type: 0, deny: "65536", allow: "0" }] }]],
    ["private chat", [{ ...channel, permission_overwrites: [{ id: guildId, type: 0, deny: "1024", allow: "0" }] }]],
  ] as const)("never reads the history of %s", async (_label, channels) => {
    serve([...channels]);
    expect(await read()).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each(["0", "1024", "not-a-bitfield"])("fails closed for @everyone permissions %s", async (base) => {
    serve([channel], base);
    expect(await read()).toEqual(base === "not-a-bitfield" ? null : []);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not let an override bypass the public channel check or fall back to a default", async () => {
    vi.stubEnv("DISCORD_WEEKLY_NEWS_CHANNEL_IDS", other);
    serve([channel, { ...channel, id: other, guild_id: other }]);
    expect(await read()).toEqual([]);
    expect(fetchMock).toHaveBeenCalledTimes(2);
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
