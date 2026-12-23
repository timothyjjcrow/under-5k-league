import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { patchWebhookMessage, postLiveStreamMessage } from "@/lib/discord";
import { liveBoardMode, onLiveBoard, syncLiveBoards } from "@/lib/live-stream-board";
import { LIVE_BOARD_MODE } from "@/lib/live-stream-board-layout";
import { postLiveStream } from "@/lib/live-stream-service";
import { prisma } from "@/lib/prisma";
import { SETTING_KEYS, setSetting } from "@/lib/settings";
import { makeSeason, makeTeam, makeUser, raceN } from "./factories";

vi.mock("@/lib/discord", async (original) => ({
  ...(await original<typeof import("@/lib/discord")>()),
  postLiveStreamMessage: vi.fn(),
  patchWebhookMessage: vi.fn(),
}));
const post = vi.mocked(postLiveStreamMessage);
const patch = vi.mocked(patchWebhookMessage);
const now = Date.parse("2026-12-17T19:00:00Z");
const minute = 60_000;
const role = "80000000000012345";
const url = "https://discord.com/api/webhooks/123456789012345678/live-token-abcdefghijkl";

beforeEach(async () => {
  vi.stubGlobal("fetch", vi.fn(() => { throw new Error("Unexpected network request"); }));
  vi.stubEnv("TWITCH_CLIENT_ID", "test");
  vi.stubEnv("TWITCH_CLIENT_SECRET", "secret");
  vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://league.example.test");
  vi.stubEnv("LEAGUE_DEPLOY_ENV", "production");
  vi.stubEnv("VERCEL_ENV", "");
  post.mockReset().mockResolvedValue({ id: "123456" });
  patch.mockReset().mockResolvedValue("ok");
  await setSetting(SETTING_KEYS.LIVE_WEBHOOK_URL, url);
  await setSetting(SETTING_KEYS.LIVE_PING_ROLE_ID, role);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function fixture() {
  const season = await makeSeason({ status: "REGULAR_SEASON" });
  const home = await makeTeam(season.id, "Bears", 1);
  const away = await makeTeam(season.id, "Otters", 2);
  const match = await prisma.match.create({ data: {
    seasonId: season.id, week: 1, homeTeamId: home.id, awayTeamId: away.id, scheduledAt: new Date(now + 30 * minute),
  } });
  async function player(i: number, selected: boolean) {
    const user = await makeUser("Caster" + i);
    return prisma.streamChannel.create({ data: {
      userId: user.id, twitchUserId: String(824512 + i), login: "angle" + i, displayName: user.name,
      shareDota: true, announce: false,
      ...(selected && { matchId: match.id, matchSelectedAt: new Date(now - minute) }),
      streams: { create: { twitchStreamId: String(552000 + i), gameId: "29595", startedAt: new Date(now - 2 * minute),
        verifiedAt: new Date(now) } },
    }, include: { streams: true } });
  }
  return { match, player };
}

describe("opt-in Discord broadcast boards", () => {
  it("groups verified angles once, edits scores and closes the last feed without including pubs", async () => {
    const { match, player } = await fixture();
    const one = await player(1, true);
    await player(2, true);
    await player(3, false);
    expect(await liveBoardMode()).toEqual({ grouped: false, weekly: false });
    await syncLiveBoards(now);
    expect(post).not.toHaveBeenCalled();
    await setSetting(LIVE_BOARD_MODE, "grouped");
    await postLiveStream(one.streams[0].id, now);
    expect(post).not.toHaveBeenCalled();
    await raceN(3, () => syncLiveBoards(now));
    expect(post).toHaveBeenCalledTimes(1);
    const [target, card, ping] = post.mock.calls[0];
    expect(target).toBe(url);
    expect(ping).toBe(role);
    expect(card).toContain("Bears vs Otters");
    expect(card).toContain("/watch?match=" + match.id + "&channel=angle1");
    expect(card).toContain("&channel=angle2");
    expect(card).not.toContain("angle3");
    expect(await onLiveBoard(match.id)).toBe(true);
    await syncLiveBoards(now + minute);
    expect(patch).not.toHaveBeenCalled();
    await prisma.match.update({ where: { id: match.id }, data: { homeScore: 1 } });
    await syncLiveBoards(now + 2 * minute);
    expect(patch).toHaveBeenCalledWith(url, "123456", { content: expect.stringContaining("||1–0||") });
    await prisma.streamChannel.updateMany({ data: { matchId: null } });
    await syncLiveBoards(now + 3 * minute);
    expect(patch.mock.calls.at(-1)?.[2].content).toContain("Coverage ended");
    expect(await onLiveBoard(match.id)).toBe(false);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it("keeps backup-only games open, then edits the volunteer post silently when covered", async () => {
    const { match, player } = await fixture();
    const channel = await player(1, false);
    await prisma.match.update({ where: { id: match.id }, data: { scheduledAt: new Date(now + 24 * 60 * minute) } });
    await prisma.castPlan.create({ data: { channelId: channel.id, matchId: match.id, backup: true, kind: "pov" } });
    await setSetting(LIVE_BOARD_MODE, "weekly");
    await syncLiveBoards(now);
    expect(post).toHaveBeenCalledWith(url, expect.stringContaining("Backup available"), null);
    expect(post.mock.calls[0][1]).not.toContain("Caster1");
    await prisma.castPlan.updateMany({ data: { backup: false } });
    await syncLiveBoards(now + 31 * minute);
    expect(patch).toHaveBeenCalledWith(url, "123456", { content: expect.stringContaining("No open casts") });
  });

  it("does not post in a preview or repeat a POST with a missing response", async () => {
    const { player } = await fixture();
    await player(1, true);
    await setSetting(LIVE_BOARD_MODE, "grouped");
    vi.stubEnv("VERCEL_ENV", "preview");
    await syncLiveBoards(now);
    expect(post).not.toHaveBeenCalled();
    vi.stubEnv("VERCEL_ENV", "");
    post.mockResolvedValueOnce(null);
    await syncLiveBoards(now + minute);
    await syncLiveBoards(now + 2 * minute);
    expect(post).toHaveBeenCalledTimes(1);
  });
});
