import { afterEach, expect, it, vi } from "vitest";
import { getLiveStreamAdminStatus, loadMyStreamChannel } from "@/lib/live-stream-service";
import { STREAM_RECONNECT_MS } from "@/lib/match-stream";
import { loadMatchStreams } from "@/lib/match-stream-service";
import { prisma } from "@/lib/prisma";
import { setSetting } from "@/lib/settings";
import { TWITCH_DOTA_GAME_ID } from "@/lib/twitch";
import { makeSeason, makeTeam, makeUser } from "./factories";

afterEach(() => vi.unstubAllEnvs());

it("keeps a legacy league URL and a live, linked channel off unselected playoff matches", async () => {
  vi.stubEnv("TWITCH_CLIENT_ID", "local");
  vi.stubEnv("TWITCH_CLIENT_SECRET", "local-test-secret");
  const now = new Date();
  const season = await makeSeason({ status: "PLAYOFFS" });
  const home = await makeTeam(season.id, "Home", 1);
  const away = await makeTeam(season.id, "Away", 2);
  const match = await prisma.match.create({
    data: {
      seasonId: season.id, homeTeamId: home.id, awayTeamId: away.id,
      week: 1, phase: "PLAYOFF", scheduledAt: now,
    },
  });

  // Old deployments may still have this row after the manual setting retires.
  await setSetting("leagueStreamUrl", "https://www.twitch.tv/oldcaster");
  expect((await getLiveStreamAdminStatus()).channels).toEqual([]);
  expect(await loadMatchStreams(undefined, now.getTime())).toMatchObject({
    choices: [{ id: match.id }],
    streams: [],
  });

  const user = await makeUser("Caster");
  await prisma.streamChannel.create({
    data: {
      userId: user.id, twitchUserId: "12345", login: "oldcaster",
      displayName: "OldCaster", announce: true,
      streams: {
        create: {
          twitchStreamId: "90012345", startedAt: now, verifiedAt: now,
          gameId: TWITCH_DOTA_GAME_ID,
        },
      },
    },
  });
  expect((await getLiveStreamAdminStatus()).channels).toMatchObject([
    { login: "oldcaster", liveNow: true, announce: true },
  ]);
  expect(await loadMatchStreams(user.id, now.getTime())).toMatchObject({
    mine: { state: "idle", matchId: null },
    streams: [],
  });
  expect((await loadMatchStreams(undefined, now.getTime()))?.streams).toEqual([]);
  expect((await loadMyStreamChannel(user.id))?.liveNow).toBe(true);
  await prisma.liveStream.update({
    where: { twitchStreamId: "90012345" },
    data: { verifiedAt: new Date(now.getTime() - STREAM_RECONNECT_MS) },
  });
  expect((await loadMyStreamChannel(user.id))?.liveNow).toBe(false);
  expect((await getLiveStreamAdminStatus()).channels[0].liveNow).toBe(false);
});
