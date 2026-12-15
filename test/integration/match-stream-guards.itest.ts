import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { STREAM_RECONNECT_MS } from "@/lib/match-stream";
import { syncMatchStreams } from "@/lib/match-stream-service";
import { prisma } from "@/lib/prisma";
import { TWITCH_DOTA_GAME_ID } from "@/lib/twitch";
import { fetchLiveStreams } from "@/lib/twitch-api";
import { makeSeason, makeTeam, makeUser } from "./factories";

vi.mock("@/lib/twitch-api", () => ({ fetchLiveStreams: vi.fn() }));
vi.mock("@/lib/discord", () => ({
  getLiveWebhookUrl: vi.fn(async () => null),
  getLivePingRoleId: vi.fn(async () => null),
}));

beforeEach(() => {
  vi.stubEnv("TWITCH_CLIENT_ID", "client");
  vi.stubEnv("TWITCH_CLIENT_SECRET", "secret");
  vi.mocked(fetchLiveStreams).mockReset();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const now = Date.parse("2026-12-15T18:00:00Z");
const start = new Date(now - 30 * 60_000);
const live = {
  twitchUserId: "777", login: "caster", displayName: "Caster",
  streamId: "999", startedAtMs: start.getTime(),
  gameId: TWITCH_DOTA_GAME_ID, gameName: "Dota 2", title: "Original",
};

async function fixture() {
  const user = await makeUser("Caster");
  const season = await makeSeason({ status: "REGULAR_SEASON" });
  const home = await makeTeam(season.id, "Pandas", 1);
  const away = await makeTeam(season.id, "Otters", 2);
  const match = await prisma.match.create({
    data: {
      seasonId: season.id, week: 1, homeTeamId: home.id, awayTeamId: away.id,
      scheduledAt: start,
    },
  });
  const channel = await prisma.streamChannel.create({
    data: {
      userId: user.id, twitchUserId: live.twitchUserId, login: live.login,
      displayName: live.displayName, announce: false,
      matchId: match.id, matchSelectedAt: start,
    },
  });
  const stream = await prisma.liveStream.create({
    data: {
      channelId: channel.id, twitchStreamId: live.streamId, startedAt: start,
      title: live.title, gameId: live.gameId, gameName: live.gameName, verifiedAt: start,
    },
  });
  return { stream, channel };
}

// Let a second, newer worker pass complete during the first pass's Twitch
// read. Both writes reach the real database, even on single-writer SQLite.
describe("match stream worker guards", () => {
  it("restores a brief same-ID disconnect only after a newer positive observation", async () => {
    const { stream } = await fixture();
    vi.mocked(fetchLiveStreams)
      .mockImplementationOnce(async () => {
        await syncMatchStreams(now + 1000);
        return new Map([[live.twitchUserId, live]]);
      })
      .mockResolvedValueOnce(new Map())
      .mockResolvedValue(new Map([[live.twitchUserId, live]]));

    await syncMatchStreams(now);
    expect(await prisma.liveStream.findUniqueOrThrow({ where: { id: stream.id } }))
      .toMatchObject({ endedAt: new Date(now + 1000) });
    await syncMatchStreams(now + 60_000);
    expect(await prisma.liveStream.findUniqueOrThrow({ where: { id: stream.id } }))
      .toMatchObject({ endedAt: null, verifiedAt: new Date(now + 60_000) });
    expect(await prisma.liveStream.count()).toBe(1);
  });

  it("doesn't restore an ended stream when a replacement arrived during the read", async () => {
    const { stream } = await fixture();
    await prisma.liveStream.update({
      where: { id: stream.id }, data: { endedAt: new Date(now - 60_000) },
    });
    vi.mocked(fetchLiveStreams).mockImplementationOnce(async () => {
      await prisma.liveStream.create({
        data: { channelId: stream.channelId, twitchStreamId: "1000", startedAt: new Date(now + 1) },
      });
      return new Map([[live.twitchUserId, live]]);
    });
    await syncMatchStreams(now);
    expect(await prisma.liveStream.findMany({
      where: { endedAt: null }, select: { twitchStreamId: true },
    })).toEqual([{ twitchStreamId: "1000" }]);
  });

  it.each(["offline", "live"])("ignores a late %s result after a newer confirmation", async (state) => {
    const { stream } = await fixture();
    vi.mocked(fetchLiveStreams)
      .mockImplementationOnce(async () => {
        await syncMatchStreams(now + 1000);
        return state === "offline" ? new Map() : new Map([[live.twitchUserId, live]]);
      })
      .mockResolvedValueOnce(new Map([[live.twitchUserId, { ...live, title: "New title" }]]));

    await syncMatchStreams(now);
    expect(fetchLiveStreams).toHaveBeenCalledTimes(2);
    expect(await prisma.liveStream.findUniqueOrThrow({ where: { id: stream.id } }))
      .toMatchObject({ endedAt: null, verifiedAt: new Date(now + 1000), title: "New title" });
  });

  it("keeps a new selection of the same match made during expiry cleanup", async () => {
    const { stream, channel } = await fixture();
    await prisma.liveStream.update({
      where: { id: stream.id },
      data: { endedAt: new Date(now - STREAM_RECONNECT_MS - 1) },
    });
    const read = prisma.streamChannel.findMany.bind(prisma.streamChannel);
    vi.spyOn(prisma.streamChannel, "findMany").mockImplementationOnce(
      (async (args: Parameters<typeof read>[0]) => {
        const candidates = await read(args);
        // A player selected this same match again after the worker read it.
        await prisma.streamChannel.update({
          where: { id: channel.id },
          data: { matchSelectedAt: new Date(now + 1000) },
        });
        return candidates;
      }) as never,
    );
    await syncMatchStreams(now);
    expect(fetchLiveStreams).not.toHaveBeenCalled();
    expect(await prisma.streamChannel.findUniqueOrThrow({ where: { id: channel.id } }))
      .toMatchObject({ matchId: channel.matchId, matchSelectedAt: new Date(now + 1000) });
  });
});
