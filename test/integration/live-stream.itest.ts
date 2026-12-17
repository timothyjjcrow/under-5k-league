import { createHmac } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Live stream alerts (docs/features/discord.md#live-streams): a player
// connects Twitch, Twitch tells the site when they go live, and #live gets
// one post, edited when they stop. Twitch and Discord are mocked at the
// module edge; everything between is real, down to the database.

vi.mock("next/cache", () => ({
  revalidatePath: vi.fn(),
  revalidateTag: vi.fn(),
  updateTag: vi.fn(),
}));
vi.mock("@/lib/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth")>()),
  requireUser: vi.fn(),
  requireAdmin: vi.fn(),
  getSessionUser: vi.fn(async () => null),
}));
vi.mock("@/lib/twitch-api", () => ({
  fetchChannelInfos: vi.fn(),
  fetchLiveStreams: vi.fn(),
  createEventSubscription: vi.fn(async () => "created" as const),
  listEventSubscriptions: vi.fn(async () => []),
  deleteEventSubscription: vi.fn(async () => true),
  exchangeTwitchCode: vi.fn(),
}));
vi.mock("@/lib/discord", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/discord")>()),
  postLiveStreamMessage: vi.fn(),
  patchWebhookMessage: vi.fn(async () => "ok" as const),
  deleteWebhookMessage: vi.fn(async () => true),
}));

import { NextRequest } from "next/server";
import { POST as eventsubPost } from "@/app/api/twitch/eventsub/route";
import { packOauthCookie, randomOauthValue } from "@/lib/discord-oauth";
import {
  deleteWebhookMessage,
  patchWebhookMessage,
  postLiveStreamMessage,
} from "@/lib/discord";
import {
  connectStreamChannel,
  disconnectStreamChannel,
  finishDisconnect,
  postLiveStream,
  recordChannelUpdate,
  recordStreamOffline,
  recordStreamOnline,
  refreshLivePost,
  setStreamAnnounce,
  syncLiveStreamsFromWorker,
  afterChannelUpdate,
  afterStreamOnline,
} from "@/lib/live-stream-service";
import { LIVE_PING_COOLDOWN_MS, LIVE_STREAM_STALE_MS } from "@/lib/live-stream";
import { STREAM_RECONNECT_MS } from "@/lib/match-stream";
import { loadMatchStreams, syncMatchStreams, updatePlayerStream } from "@/lib/match-stream-service";
import { prisma } from "@/lib/prisma";
import { onceAt, setRaceHook } from "@/lib/race-hook";
import { SETTING_KEYS, setSetting } from "@/lib/settings";
import { TWITCH_DOTA_GAME_ID } from "@/lib/twitch";
import { handleTwitchCallback } from "@/lib/twitch-link-service";
import {
  createEventSubscription,
  deleteEventSubscription,
  exchangeTwitchCode,
  fetchChannelInfos,
  fetchLiveStreams,
  listEventSubscriptions,
} from "@/lib/twitch-api";
import { ON_POSTGRES, makeSeason, makeTeam, makeUser } from "./factories";

const SECRET = "integration-eventsub-secret";
const WEBHOOK = "https://discord.com/api/webhooks/123456789012345678/live-token-abcdefghijkl";
const ROLE = "223456789012345678";
const CALLBACK = "https://us.ggd2l.com/api/twitch/eventsub";

const mockPost = vi.mocked(postLiveStreamMessage);
const mockPatch = vi.mocked(patchWebhookMessage);
const mockDelete = vi.mocked(deleteWebhookMessage);
const mockInfos = vi.mocked(fetchChannelInfos);
const mockCreateSub = vi.mocked(createEventSubscription);
const mockListSubs = vi.mocked(listEventSubscriptions);
const mockDeleteSub = vi.mocked(deleteEventSubscription);
const mockExchange = vi.mocked(exchangeTwitchCode);

const ENV_KEYS = [
  "TWITCH_CLIENT_ID",
  "TWITCH_CLIENT_SECRET",
  "TWITCH_EVENTSUB_SECRET",
  "APP_URL",
  "NEXT_PUBLIC_SITE_URL",
] as const;
let savedEnv: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>> = {};

let messageSeq = 0;
beforeEach(async () => {
  savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  process.env.TWITCH_CLIENT_ID = "test-client";
  process.env.TWITCH_CLIENT_SECRET = "test-client-secret";
  process.env.TWITCH_EVENTSUB_SECRET = SECRET;
  process.env.APP_URL = "https://us.ggd2l.com";
  process.env.NEXT_PUBLIC_SITE_URL = "https://us.ggd2l.com";
  vi.clearAllMocks();
  mockPost.mockImplementation(async () => ({ id: `m${++messageSeq}` }));
  mockInfos.mockImplementation(async (ids: string[]) => {
    const map = new Map();
    for (const id of ids) {
      map.set(id, {
        twitchUserId: id,
        login: `chan${id}`,
        displayName: `Chan${id}`,
        title: "ranked grind",
        gameId: TWITCH_DOTA_GAME_ID,
        gameName: "Dota 2",
      });
    }
    return map;
  });
  await setSetting(SETTING_KEYS.LIVE_WEBHOOK_URL, WEBHOOK);
  await setSetting(SETTING_KEYS.LIVE_PING_ROLE_ID, ROLE);
});

afterEach(() => {
  setRaceHook(null);
  for (const key of ENV_KEYS) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
});

let twitchSeq = 1000;
async function connected(name = "Streamer", announce = true) {
  const user = await makeUser(name);
  const twitchUserId = String(++twitchSeq);
  const res = await connectStreamChannel(user.id, {
    twitchUserId,
    login: `chan${twitchUserId}`,
    displayName: `Chan${twitchUserId}`,
  }, announce);
  if (!res.ok) throw new Error("connect failed");
  return { user, twitchUserId, channelId: res.channelId };
}

function onlineEvent(twitchUserId: string, streamId: string, startedAtMs: number) {
  return {
    kind: "online" as const,
    twitchUserId,
    login: `chan${twitchUserId}`,
    displayName: `Chan${twitchUserId}`,
    streamId,
    startedAtMs,
  };
}

/** A stream that went live (recorded, title read, posted) at `at`. */
async function goLive(twitchUserId: string, streamId: string, at = Date.now()) {
  const record = await recordStreamOnline(onlineEvent(twitchUserId, streamId, at), at);
  if (!record) throw new Error("not recorded");
  await afterStreamOnline(record, twitchUserId, at);
  return record.liveStreamId;
}

function stream(id: string) {
  return prisma.liveStream.findUniqueOrThrow({ where: { id } });
}

describe("connecting a Twitch channel", () => {
  it("connects, refreshes a renamed channel, and refuses one another player holds", async () => {
    const a = await makeUser("A");
    const b = await makeUser("B");
    const identity = { twitchUserId: "77", login: "old_name", displayName: "Old" };
    const first = await connectStreamChannel(a.id, identity);
    expect(first.ok).toBe(true);
    const again = await connectStreamChannel(a.id, { ...identity, login: "new_name" });
    expect(again).toMatchObject({ ok: true, replaced: null });
    expect(
      (await prisma.streamChannel.findUniqueOrThrow({ where: { userId: a.id } })).login,
    ).toBe("new_name");
    expect(await connectStreamChannel(b.id, identity)).toEqual({ ok: false, reason: "taken" });
  });

  it("replaces a player's old channel and closes its live post", async () => {
    const { user, twitchUserId } = await connected();
    const id = await goLive(twitchUserId, "s1");
    expect((await stream(id)).messageId).toBeTruthy();
    const res = await connectStreamChannel(user.id, {
      twitchUserId: "99999",
      login: "second",
      displayName: "Second",
    });
    expect(res.ok && res.replaced?.endedPosts).toHaveLength(1);
    if (!res.ok || !res.replaced) throw new Error("expected a replacement");
    await finishDisconnect(res.replaced);
    expect(mockPatch).toHaveBeenCalledTimes(1);
    expect(String(mockPatch.mock.calls[0][2].content)).toContain("was live on Twitch");
    // The old channel's subscriptions go only when nobody here holds it.
    expect(mockListSubs).toHaveBeenCalledWith(twitchUserId);
    expect(await prisma.liveStream.count()).toBe(0);
  });

  it("binds the sign-in to the browser's flow and the site user who started it", async () => {
    const user = await makeUser("Linker");
    const other = await makeUser("Other");
    const state = randomOauthValue();
    const cookie = packOauthCookie(state, randomOauthValue(), user.id);
    mockExchange.mockResolvedValue({ twitchUserId: "5150", login: "linker", displayName: "Linker" });
    const base = {
      code: "abc",
      state,
      errorParam: null,
      cookie,
      redirectUri: "https://us.ggd2l.com/api/auth/twitch/callback",
    };

    // Another site user, a swapped state, or no cookie: refused before Twitch.
    expect((await handleTwitchCallback({ ...base, userId: other.id })).redirect).toContain("twitch=state");
    expect((await handleTwitchCallback({ ...base, userId: user.id, state: randomOauthValue() })).redirect).toContain("twitch=state");
    expect((await handleTwitchCallback({ ...base, userId: user.id, cookie: null })).redirect).toContain("twitch=state");
    expect(mockExchange).not.toHaveBeenCalled();
    // Cancelled on Twitch's screen.
    expect((await handleTwitchCallback({ ...base, userId: user.id, errorParam: "access_denied" })).redirect).toContain("twitch=denied");

    const ok = await handleTwitchCallback({ ...base, userId: user.id });
    expect(ok.redirect).toBe("/me?twitch=connected#profile-streaming");
    await ok.afterResponse?.();
    expect(mockCreateSub).toHaveBeenCalledTimes(3);
    expect(mockCreateSub.mock.calls.map(([a]) => a.callback)).toEqual([CALLBACK, CALLBACK, CALLBACK]);
    const row = await prisma.streamChannel.findUniqueOrThrow({ where: { userId: user.id } });
    expect(row.twitchUserId).toBe("5150");
    expect(row.watchedAt).not.toBeNull();

    // The same channel for another account is taken.
    const otherCookie = packOauthCookie(state, randomOauthValue(), other.id);
    expect(
      (await handleTwitchCallback({ ...base, userId: other.id, cookie: otherCookie })).redirect,
    ).toContain("twitch=taken");
  });

  it("leaves a channel unwatched when Twitch refuses a subscription", async () => {
    mockCreateSub.mockResolvedValueOnce("failed");
    const user = await makeUser("Unlucky");
    const state = randomOauthValue();
    mockExchange.mockResolvedValue({ twitchUserId: "6060", login: "unlucky", displayName: "Unlucky" });
    const res = await handleTwitchCallback({
      userId: user.id,
      code: "abc",
      state,
      errorParam: null,
      cookie: packOauthCookie(state, randomOauthValue(), user.id),
      redirectUri: "https://us.ggd2l.com/api/auth/twitch/callback",
    });
    await res.afterResponse?.();
    expect(
      (await prisma.streamChannel.findUniqueOrThrow({ where: { userId: user.id } })).watchedAt,
    ).toBeNull();
  });
});

describe("the EventSub route", () => {
  let msg = 0;
  function delivery(
    type: string,
    body: unknown,
    opts: { secret?: string; timestamp?: string } = {},
  ) {
    const raw = JSON.stringify(body);
    const id = `msg-${++msg}`;
    const timestamp = opts.timestamp ?? new Date().toISOString();
    const signature = `sha256=${createHmac("sha256", opts.secret ?? SECRET)
      .update(id + timestamp + raw)
      .digest("hex")}`;
    return new NextRequest(CALLBACK, {
      method: "POST",
      body: raw,
      headers: {
        "content-type": "application/json",
        "twitch-eventsub-message-id": id,
        "twitch-eventsub-message-timestamp": timestamp,
        "twitch-eventsub-message-signature": signature,
        "twitch-eventsub-message-type": type,
      },
    });
  }
  const online = (twitchUserId: string, id: string) => ({
    subscription: { type: "stream.online", version: "1" },
    event: {
      id,
      broadcaster_user_id: twitchUserId,
      broadcaster_user_login: `chan${twitchUserId}`,
      broadcaster_user_name: `Chan${twitchUserId}`,
      type: "live",
      started_at: new Date().toISOString(),
    },
  });

  it("refuses a delivery with a wrong signature or an old timestamp", async () => {
    const { twitchUserId } = await connected();
    const forged = await eventsubPost(delivery("notification", online(twitchUserId, "1"), { secret: "not-the-secret" }));
    expect(forged.status).toBe(403);
    const stale = await eventsubPost(
      delivery("notification", online(twitchUserId, "1"), {
        timestamp: new Date(Date.now() - 11 * 60_000).toISOString(),
      }),
    );
    expect(stale.status).toBe(403);
    expect(await prisma.liveStream.count()).toBe(0);
    expect(mockPost).not.toHaveBeenCalled();
  });

  it("answers Twitch's challenge with the challenge as plain text", async () => {
    const res = await eventsubPost(
      delivery("webhook_callback_verification", {
        challenge: "pogchamp-kappa-360noscope-vohiyo",
        subscription: { type: "stream.online" },
      }),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/plain");
    expect(await res.text()).toBe("pogchamp-kappa-360noscope-vohiyo");
  });

  it("is off where the league has no Twitch app", async () => {
    delete process.env.TWITCH_EVENTSUB_SECRET;
    const res = await eventsubPost(delivery("notification", {}));
    expect(res.status).toBe(404);
  });

  it("posts a stream once, however often Twitch delivers it, and edits it at the end", async () => {
    const { twitchUserId, user } = await connected("Poster");
    const first = await eventsubPost(delivery("notification", online(twitchUserId, "4242")));
    expect(first.status).toBe(204);
    // Twitch retries a delivery it thinks failed: same event, new message id.
    await eventsubPost(delivery("notification", online(twitchUserId, "4242")));
    expect(await prisma.liveStream.count()).toBe(1);
    expect(mockPost).toHaveBeenCalledTimes(1);
    const [url, content, pingRoleId] = mockPost.mock.calls[0];
    expect(url).toBe(WEBHOOK);
    expect(content).toContain(`**${user.name}**`);
    expect(content).toContain("ranked grind");
    expect(content).toContain(`<@&${ROLE}>`);
    expect(pingRoleId).toBe(ROLE);

    await eventsubPost(
      delivery("notification", {
        subscription: { type: "stream.offline", version: "1" },
        event: { broadcaster_user_id: twitchUserId },
      }),
    );
    const row = await prisma.liveStream.findFirstOrThrow();
    expect(row.endedAt).not.toBeNull();
    expect(mockPatch).toHaveBeenCalledTimes(1);
    expect(mockPatch.mock.calls[0][1]).toBe(row.messageId);
    expect(String(mockPatch.mock.calls[0][2].content)).toContain("was live on Twitch for");
  });

  it("marks a channel unwatched when Twitch revokes it, and only that channel", async () => {
    const revoked = await connected("Revoked");
    const kept = await connected("Kept");
    await prisma.streamChannel.updateMany({ data: { watchedAt: new Date() } });
    const res = await eventsubPost(
      delivery("revocation", {
        subscription: {
          type: "stream.online",
          status: "authorization_revoked",
          condition: { broadcaster_user_id: revoked.twitchUserId },
        },
      }),
    );
    expect(res.status).toBe(204);
    const rows = await prisma.streamChannel.findMany({ select: { userId: true, watchedAt: true } });
    expect(rows.find((r) => r.userId === revoked.user.id)?.watchedAt).toBeNull();
    expect(rows.find((r) => r.userId === kept.user.id)?.watchedAt).not.toBeNull();
  });
});

describe("which streams post", () => {
  it("never re-advertises stale Dota after a settings change, and verifies Discord-only streams privately", async () => {
    const { user, twitchUserId, channelId } = await connected("Pubs");
    const start = Date.now() - STREAM_RECONNECT_MS - 1000;
    await prisma.streamChannel.update({ where: { id: channelId }, data: { shareDota: true } });
    const id = await goLive(twitchUserId, "123", start);
    await refreshLivePost(id);
    expect(mockPatch.mock.calls.at(-1)?.[2].content).toContain("no longer sharing");
    await updatePlayerStream(user.id, channelId, "hide");
    await setStreamAnnounce(user.id, false, channelId);
    await setStreamAnnounce(user.id, true, channelId);
    expect(mockPatch).toHaveBeenCalledTimes(1);
    vi.mocked(fetchLiveStreams).mockResolvedValueOnce(new Map([[twitchUserId, {
      ...onlineEvent(twitchUserId, "123", start), title: "Still playing", gameId: TWITCH_DOTA_GAME_ID, gameName: "Dota 2",
    }]]));
    await syncMatchStreams(Date.now());
    expect(fetchLiveStreams).toHaveBeenCalledWith([twitchUserId], expect.any(AbortSignal));
    expect(mockPatch.mock.calls.at(-1)?.[2].content).toContain("Still playing");
    expect(mockPatch.mock.calls.at(-1)?.[2].content).not.toContain("/watch");
    expect(await loadMatchStreams()).toMatchObject({ streams: [], players: [] });
    expect(mockPost).toHaveBeenCalledTimes(1);
  });

  it("adds and removes the player TV link on the original #live post without a second ping", async () => {
    const { user, twitchUserId, channelId } = await connected();
    const id = await goLive(twitchUserId, "pub");
    const message = (await stream(id)).messageId;
    expect(mockPost.mock.calls[0][1]).not.toContain("/watch");
    expect(mockPost.mock.calls[0][2]).toBe(ROLE);
    await updatePlayerStream(user.id, channelId, "show");
    const content = mockPatch.mock.calls.at(-1)?.[2].content;
    expect(content).toContain("ranked grind");
    expect(content).toContain(`https://us.ggd2l.com/watch?channel=chan${twitchUserId}`);
    expect(content).not.toMatch(/Series score|\/matches\//);
    await setSetting(SETTING_KEYS.LIVE_GAMES, "any");
    await recordChannelUpdate({
      kind: "update", twitchUserId, login: `chan${twitchUserId}`, displayName: "X",
      title: "Break", gameId: "743", gameName: "Chess",
    });
    await afterChannelUpdate(id);
    expect(mockPatch.mock.calls.at(-1)?.[2].content).toContain("Chess");
    expect(mockPatch.mock.calls.at(-1)?.[2].content).not.toContain("/watch");
    await recordChannelUpdate({
      kind: "update", twitchUserId, login: `chan${twitchUserId}`, displayName: "X",
      title: "Back to pubs", gameId: TWITCH_DOTA_GAME_ID, gameName: "Dota 2",
    });
    await afterChannelUpdate(id);
    expect(mockPatch.mock.calls.at(-1)?.[2].content).toContain("/watch");
    await updatePlayerStream(user.id, channelId, "hide");
    expect(mockPatch.mock.calls.at(-1)?.[2].content).not.toContain("/watch");
    expect(mockPatch.mock.calls.at(-1)?.[2].content).toContain("Back to pubs");
    expect(mockPost).toHaveBeenCalledTimes(1);
    expect(mockPatch).toHaveBeenCalledTimes(4);
    for (const [, target, body] of mockPatch.mock.calls) {
      expect(target).toBe(message);
      expect(body.content).not.toContain("<@&");
    }
  });

  it("allows TV only, then an explicit Discord opt-in mid-broadcast, and closes the post on stop", async () => {
    const { user, twitchUserId, channelId } = await connected("Player", false);
    await prisma.streamChannel.update({ where: { id: channelId }, data: { shareDota: true } });
    const id = await goLive(twitchUserId, "pub");
    expect(mockPost).not.toHaveBeenCalled();
    await setStreamAnnounce(user.id, true, channelId);
    expect(mockPost.mock.calls[0][1]).toContain("Player stream");
    expect(mockPost.mock.calls[0][1]).toContain("/watch?channel=");
    await setStreamAnnounce(user.id, false, channelId);
    expect(mockPatch.mock.calls.at(-1)?.[2].content).toContain("no longer sharing");
    await setStreamAnnounce(user.id, true, channelId);
    expect(mockPatch.mock.calls.at(-1)?.[2].content).toContain("/watch?channel=");
    await recordStreamOffline(twitchUserId);
    await refreshLivePost(id);
    expect(mockPatch.mock.calls.at(-1)?.[2].content).toContain("was live");
    expect(mockPatch.mock.calls.at(-1)?.[2].content).not.toContain("/watch");
    expect(mockPost).toHaveBeenCalledTimes(1);
  });

  it("waits on another game, and posts when the channel moves to Dota 2", async () => {
    const { twitchUserId } = await connected();
    mockInfos.mockResolvedValueOnce(
      new Map([[twitchUserId, { twitchUserId, login: "x", displayName: "X", title: "chess", gameId: "743", gameName: "Chess" }]]),
    );
    const id = await goLive(twitchUserId, "s1");
    expect(mockPost).not.toHaveBeenCalled();
    const liveId = await recordChannelUpdate({
      kind: "update",
      twitchUserId,
      login: `chan${twitchUserId}`,
      displayName: "X",
      title: "now Dota",
      gameId: TWITCH_DOTA_GAME_ID,
      gameName: "Dota 2",
    });
    expect(liveId).toBe(id);
    await afterChannelUpdate(id);
    expect(mockPost).toHaveBeenCalledTimes(1);
    expect(mockPost.mock.calls[0][1]).toContain("now Dota");
  });

  it("posts nothing for a player who turned posts off, and any game when the league says so", async () => {
    const off = await connected("Off");
    await prisma.streamChannel.updateMany({ where: { userId: off.user.id }, data: { announce: false } });
    await goLive(off.twitchUserId, "s-off");
    expect(mockPost).not.toHaveBeenCalled();

    await setSetting(SETTING_KEYS.LIVE_GAMES, "any");
    const any = await connected("Any");
    mockInfos.mockResolvedValueOnce(
      new Map([[any.twitchUserId, { twitchUserId: any.twitchUserId, login: "x", displayName: "X", title: "chess", gameId: "743", gameName: "Chess" }]]),
    );
    await goLive(any.twitchUserId, "s-any");
    expect(mockPost).toHaveBeenCalledTimes(1);
  });

  it("pings a streamer's role at most once per cooldown", async () => {
    const { twitchUserId } = await connected();
    const t0 = Date.now() - 3 * 60 * 60_000;
    const a = await goLive(twitchUserId, "s1", t0);
    await recordStreamOffline(twitchUserId, t0 + 60 * 60_000);
    // Back two hours later: past the restart window, inside the ping cooldown.
    const b = await goLive(twitchUserId, "s2", t0 + 2 * 60 * 60_000 + 60_000);
    expect(mockPost).toHaveBeenCalledTimes(2);
    expect(mockPost.mock.calls[0][2]).toBe(ROLE);
    expect(mockPost.mock.calls[1][2]).toBeNull();
    expect((await stream(a)).pinged).toBe(true);
    expect((await stream(b)).pinged).toBe(false);
    expect(LIVE_PING_COOLDOWN_MS).toBeGreaterThan(2 * 60 * 60_000);
  });
});

describe("the post's words", () => {
  it("names a rostered player's team in the active season, and a withdrawn one's not", async () => {
    const season = await makeSeason();
    const team = await makeTeam(season.id, "Team Kappa", 1);
    const player = await connected("Rostered");
    await prisma.teamMember.create({
      data: { seasonId: season.id, teamId: team.id, userId: player.user.id },
    });
    await goLive(player.twitchUserId, "s-team");
    expect(mockPost.mock.calls[0][1]).toContain("**Rostered** (Team Kappa)");

    await prisma.team.update({ where: { id: team.id }, data: { withdrawn: true } });
    const later = await connected("Later");
    await prisma.teamMember.create({
      data: { seasonId: season.id, teamId: team.id, userId: later.user.id },
    });
    await goLive(later.twitchUserId, "s-gone");
    expect(mockPost.mock.calls[1][1]).toContain("**Later** is live");
  });
});

describe("sharing a series in #live", () => {
  async function series() {
    const season = await makeSeason({ status: "REGULAR_SEASON" });
    const makeSeries = async (home: string, away: string, slot: number) => {
      const a = await makeTeam(season.id, home, slot);
      const b = await makeTeam(season.id, away, slot + 1);
      return prisma.match.create({
        data: {
          seasonId: season.id, week: 1, scheduledAt: new Date(), bestOf: 3,
          homeTeamId: a.id, awayTeamId: b.id,
        },
      });
    };
    const first = await makeSeries("Pandas", "Otters", 1);
    const second = await makeSeries("Sharks", "Whales", 3);
    const { channelId, twitchUserId, user } = await connected("Caster", false);
    const select = (matchId: string | null) => prisma.streamChannel.update({
      where: { id: channelId },
      data: { matchId, matchSelectedAt: matchId ? new Date() : null },
    });
    return { first, second, select, twitchUserId, user, channelId };
  }

  it("shares a long-running broadcast, edits one post for scores and switches, then unlists it", async () => {
    const { first, second, select, twitchUserId } = await series();
    const now = Date.now();
    const id = await goLive(twitchUserId, "long", now - 7 * 60 * 60_000);
    expect(mockPost).not.toHaveBeenCalled();
    await select(first.id);
    await afterChannelUpdate(id, now);
    expect(mockPost).not.toHaveBeenCalled(); // Twitch confirmation is stale.

    await prisma.liveStream.update({ where: { id }, data: { verifiedAt: new Date(now) } });
    await afterChannelUpdate(id, now);
    const messageId = (await stream(id)).messageId;
    const [, initial, role] = mockPost.mock.calls[0];
    expect(initial).toContain("**Caster** is streaming **Pandas** vs **Otters**");
    expect(initial).toContain("||**0–0**||");
    expect(initial).toContain(`https://us.ggd2l.com/matches/${first.id}?stream=chan${twitchUserId}#streams`);
    expect(initial).toContain(`https://us.ggd2l.com/watch?match=${first.id}&channel=chan${twitchUserId}`);
    expect(initial).toContain("Spectator");
    expect(initial).toContain(`https://twitch.tv/chan${twitchUserId}`);
    expect(initial).not.toContain("ranked grind");
    expect(role).toBe(ROLE);
    await afterChannelUpdate(id, now);
    expect(mockPatch).not.toHaveBeenCalled();

    await prisma.match.update({ where: { id: first.id }, data: { homeScore: 1 } });
    await afterChannelUpdate(id, now);
    await afterChannelUpdate(id, now);
    expect(mockPatch).toHaveBeenCalledTimes(1);
    expect(mockPatch.mock.calls[0][2].content).toContain("1–0");
    await select(second.id);
    await afterChannelUpdate(id, now);
    expect(mockPatch.mock.calls[1][2].content).toContain("**Sharks** vs **Whales**");
    expect(mockPatch.mock.calls[1][2].content).toContain(`/matches/${second.id}?`);
    await select(null);
    await afterChannelUpdate(id, now);
    await afterChannelUpdate(id, now);
    expect(mockPatch).toHaveBeenCalledTimes(3);
    expect(mockPatch.mock.calls[2][2].content).toContain("no longer sharing");
    expect(mockPatch.mock.calls[2][2].content).not.toContain("https://");
    expect((await stream(id)).endedAt).toBeNull();
    expect(mockPost).toHaveBeenCalledTimes(1);
    for (const [, target, body] of mockPatch.mock.calls) {
      expect(target).toBe(messageId);
      expect(body.content).not.toContain("<@&");
    }
    // The ping cooldown runs from the share, hours after the broadcast began.
    await recordStreamOffline(twitchUserId, now);
    await select(first.id);
    await goLive(twitchUserId, "next", now + 40 * 60_000);
    expect(mockPost.mock.calls[1][2]).toBeNull();
  });

  it("edits the perspective silently without replacing the match announcement", async () => {
    const { first, select, twitchUserId } = await series();
    await select(first.id);
    const now = Date.now();
    const id = await goLive(twitchUserId, "on-air", now);
    const messageId = (await stream(id)).messageId;
    expect(mockPost.mock.calls[0][1]).toContain("Spectator");
    await prisma.streamChannel.update({ where: { twitchUserId }, data: { matchKind: "commentary" } });
    await afterChannelUpdate(id, now);
    await afterChannelUpdate(id, now);
    expect(mockPost).toHaveBeenCalledTimes(1);
    expect(mockPatch).toHaveBeenCalledTimes(1);
    expect(mockPatch.mock.calls[0][1]).toBe(messageId);
    expect(mockPatch.mock.calls[0][2].content).toContain("Commentary");
    expect(mockPatch.mock.calls[0][2].content).not.toContain("<@&");
  });

  it("withdraws match coverage outside Dota, when stale or finished, and reuses it on reconnect", async () => {
    const { first, select, twitchUserId } = await series();
    await setSetting(SETTING_KEYS.LIVE_GAMES, "any");
    await select(first.id);
    const now = Date.now();
    const id = await goLive(twitchUserId, "original", now);
    const messageId = (await stream(id)).messageId;
    expect(mockPost.mock.calls[0][1]).toContain(first.id);
    await afterChannelUpdate(id, now + STREAM_RECONNECT_MS);
    expect(mockPatch.mock.calls.at(-1)?.[2].content).toContain("no longer sharing");
    await recordStreamOffline(twitchUserId, now + STREAM_RECONNECT_MS);
    const restarted = await goLive(twitchUserId, "back", now + STREAM_RECONNECT_MS + 1);
    expect((await stream(restarted)).messageId).toBe(messageId);
    expect(mockPatch.mock.calls.at(-1)?.[2].content).toContain(first.id);
    await recordChannelUpdate({
      kind: "update", twitchUserId, login: `chan${twitchUserId}`, displayName: "Caster",
      title: "private", gameId: "743", gameName: "Chess",
    });
    await afterChannelUpdate(restarted);
    expect(mockPatch.mock.calls.at(-1)?.[2].content).toContain("no longer sharing");
    await recordStreamOffline(twitchUserId);
    await refreshLivePost(restarted);
    expect(mockPatch).toHaveBeenCalledTimes(3);
    expect(mockPost).toHaveBeenCalledTimes(1);
    for (const [, , body] of mockPatch.mock.calls) {
      expect(body.content).not.toMatch(/private|Chess|<@&/);
    }
  });

  it("does not carry a selection into a later broadcast while the worker is asleep", async () => {
    const { first, select, twitchUserId } = await series();
    await select(first.id);
    const now = Date.now();
    const id = await goLive(twitchUserId, "first", now);
    const messageId = (await stream(id)).messageId;
    await recordStreamOffline(twitchUserId, now + 60_000);
    await refreshLivePost(id);
    const later = await goLive(twitchUserId, "later", now + 60_000 + STREAM_RECONNECT_MS + 1);
    const channel = await prisma.streamChannel.findUniqueOrThrow({ where: { twitchUserId } });
    expect(channel.matchSelectedAt).toBeNull();
    expect(channel.matchId).toBeNull();
    expect((await stream(later)).messageId).toBe(messageId);
    expect(mockPost).toHaveBeenCalledTimes(1);
    expect(mockPatch.mock.calls.at(-1)?.[2].content).toContain("no longer sharing");
  });

  it("keeps automatic announcements independent of match sharing", async () => {
    const { first, select, twitchUserId, user, channelId } = await series();
    await setStreamAnnounce(user.id, true, channelId);
    await prisma.streamChannel.update({ where: { twitchUserId }, data: { shareDota: true } });
    const id = await goLive(twitchUserId, "general");
    expect(mockPost.mock.calls[0][1]).toContain("Player stream");
    await select(first.id);
    await afterChannelUpdate(id);
    expect(mockPatch.mock.calls.at(-1)?.[2].content).toContain(first.id);
    expect(mockPatch.mock.calls.at(-1)?.[2].content).not.toContain("Player stream");
    await select(null);
    await afterChannelUpdate(id);
    expect(mockPatch.mock.calls.at(-1)?.[2].content).toContain("Player stream");
    expect(mockPatch.mock.calls.at(-1)?.[2].content).toContain("ranked grind");
    await setStreamAnnounce(user.id, false, channelId);
    expect(mockPatch.mock.calls.at(-1)?.[2].content).toContain("no longer sharing");
    expect(mockPost).toHaveBeenCalledTimes(1);
  });

  it("repairs a late response that would undo a newer switch, and retries a failed stop", async () => {
    const { first, second, select, twitchUserId } = await series();
    await select(first.id);
    mockPost.mockImplementationOnce(async () => {
      await select(second.id);
      return { id: "m-switched" };
    });
    const id = await goLive(twitchUserId, "switched");
    expect(mockPatch.mock.calls.at(-1)?.[2].content).toContain(second.id);
    await select(first.id);
    mockPatch.mockImplementationOnce(async () => {
      await select(second.id);
      await afterChannelUpdate(id);
      return "ok" as const;
    });
    await afterChannelUpdate(id);
    expect(mockPatch.mock.calls.at(-1)?.[2].content).toContain(second.id);
    await select(null);
    mockPatch.mockResolvedValueOnce("failed");
    await afterChannelUpdate(id);
    mockPatch.mockClear();
    await syncLiveStreamsFromWorker();
    expect(mockPatch).toHaveBeenCalledTimes(1);
    expect(mockPatch.mock.calls[0][2].content).toContain("no longer sharing");
    expect(mockPost).toHaveBeenCalledTimes(1);
  });
});

describe("restarts", () => {
  it("lets a quick restart take the old post over with no new ping", async () => {
    const { twitchUserId } = await connected();
    const t0 = Date.now() - 20 * 60_000;
    const a = await goLive(twitchUserId, "s1", t0);
    const message = (await stream(a)).messageId;
    await recordStreamOffline(twitchUserId, t0 + 5 * 60_000);
    const b = await goLive(twitchUserId, "s2", t0 + 10 * 60_000);
    expect(mockPost).toHaveBeenCalledTimes(1);
    expect((await stream(b)).messageId).toBe(message);
    expect((await stream(a)).messageId).toBeNull();
    // The post is edited back to live.
    expect(String(mockPatch.mock.calls.at(-1)?.[2].content)).toContain("is live on Twitch");
  });

  it("ends a stream Twitch never ended when the next one starts, on that channel only", async () => {
    const one = await connected("One");
    const two = await connected("Two");
    const t0 = Date.now() - 10 * 60_000;
    const a = await goLive(one.twitchUserId, "a1", t0);
    const aMessage = (await stream(a)).messageId;
    const other = await goLive(two.twitchUserId, "b1", t0);
    const a2 = await goLive(one.twitchUserId, "a2", t0 + 60_000);
    expect((await stream(a)).endedAt?.getTime()).toBe(t0 + 60_000);
    // The still-open stream's post moves to the new one.
    expect(aMessage).toBeTruthy();
    expect((await stream(a2)).messageId).toBe(aMessage);
    expect((await stream(other)).endedAt).toBeNull();
  });
});

describe("the worker", () => {
  it("retries a failed post, closes a stream Twitch never ended, and watches new channels", async () => {
    const { twitchUserId, channelId } = await connected();
    mockPost.mockResolvedValueOnce(null);
    const id = await goLive(twitchUserId, "s1");
    expect((await stream(id)).messageId).toBeNull();
    expect((await stream(id)).postClaimedAt).toBeNull();

    const stale = await connected("Stale");
    const old = Date.now() - LIVE_STREAM_STALE_MS - 60_000;
    const staleId = (
      await prisma.liveStream.create({
        data: { channelId: stale.channelId, twitchStreamId: "old", startedAt: new Date(old), messageId: "m-old", webhookId: "123456789012345678" },
      })
    ).id;

    const outcome = await syncLiveStreamsFromWorker();
    expect(outcome).toMatchObject({ ran: true, posted: 1, closed: 1 });
    expect((await stream(id)).messageId).toBeTruthy();
    expect((await stream(staleId)).endedAt).not.toBeNull();
    expect(mockPatch.mock.calls.some(([, m]) => m === "m-old")).toBe(true);
    expect(
      (await prisma.streamChannel.findUniqueOrThrow({ where: { id: channelId } })).watchedAt,
    ).not.toBeNull();
    // Throttled: the next pass inside the window does nothing.
    expect((await syncLiveStreamsFromWorker()).ran).toBe(false);
  });

  it("deletes only this league's subscriptions for channels nobody connects", async () => {
    const { twitchUserId } = await connected();
    mockListSubs.mockResolvedValue([
      { id: "ours-live", type: "stream.online", status: "enabled", twitchUserId, callback: CALLBACK },
      { id: "ours-orphan", type: "stream.online", status: "enabled", twitchUserId: "1", callback: CALLBACK },
      { id: "eu", type: "stream.online", status: "enabled", twitchUserId: "1", callback: "https://eu.ggd2l.com/api/twitch/eventsub" },
    ]);
    await syncLiveStreamsFromWorker();
    const deleted = mockDeleteSub.mock.calls.map(([id]) => id);
    expect(deleted).toContain("ours-orphan");
    expect(deleted).not.toContain("ours-live");
    expect(deleted).not.toContain("eu");
  });

  it("does nothing until someone connects", async () => {
    expect(await syncLiveStreamsFromWorker()).toMatchObject({ ran: false });
  });
});

describe("disconnecting", () => {
  it("removes the channel, closes its live post and unwatches it", async () => {
    const { user, twitchUserId } = await connected();
    await goLive(twitchUserId, "s1");
    mockListSubs.mockResolvedValue([
      { id: "sub1", type: "stream.online", status: "enabled", twitchUserId, callback: CALLBACK },
    ]);
    const removed = await disconnectStreamChannel(user.id);
    expect(removed).not.toBeNull();
    await finishDisconnect(removed!);
    expect(await prisma.streamChannel.count()).toBe(0);
    expect(String(mockPatch.mock.calls.at(-1)?.[2].content)).toContain("was live");
    expect(mockDeleteSub).toHaveBeenCalledWith("sub1");
    expect(await disconnectStreamChannel(user.id)).toBeNull();
  });
});

// One test per guarded write: each fails with the write's guard deleted
// (sabotage-verified; scripts/mutation-guard.mjs keeps them so).
describe("guards", () => {
  async function liveUnposted() {
    const { twitchUserId, channelId } = await connected();
    const row = await prisma.liveStream.create({
      data: {
        channelId,
        twitchStreamId: `s-${++twitchSeq}`,
        startedAt: new Date(),
        verifiedAt: new Date(),
        gameId: TWITCH_DOTA_GAME_ID,
        gameName: "Dota 2",
      },
    });
    return { id: row.id, twitchUserId };
  }

  it("never posts a stream another delivery is in the middle of posting", async () => {
    const { id } = await liveUnposted();
    // A fresh claim: someone is sending right now.
    await prisma.liveStream.update({ where: { id }, data: { postClaimedAt: new Date() } });
    expect(await postLiveStream(id)).toBe("claimed-elsewhere");
    expect(mockPost).not.toHaveBeenCalled();
  });

  it("never posts a stream that ended between the read and the claim", async () => {
    const { id, twitchUserId } = await liveUnposted();
    let fired = false;
    setRaceHook(
      onceAt("liveStream.postLiveStream.beforeClaim", async () => {
        fired = true;
        await recordStreamOffline(twitchUserId);
      }),
    );
    expect(await postLiveStream(id)).toBe("claimed-elsewhere");
    expect(fired).toBe(true);
    expect(mockPost).not.toHaveBeenCalled();
  });

  it("never re-posts a stream whose stale claim was finished by a rival", async () => {
    const { id } = await liveUnposted();
    // A claim that outlived its lease; a rival takes it over and posts.
    const longAgo = new Date(Date.now() - 10 * 60_000);
    await prisma.liveStream.update({ where: { id }, data: { postClaimedAt: longAgo } });
    let fired = false;
    setRaceHook(
      onceAt("liveStream.postLiveStream.beforeClaim", async () => {
        fired = true;
        await prisma.liveStream.update({
          where: { id },
          data: { messageId: "m-rival", postClaimedAt: longAgo },
        });
      }),
    );
    expect(await postLiveStream(id)).toBe("claimed-elsewhere");
    expect(fired).toBe(true);
    expect(mockPost).not.toHaveBeenCalled();
  });

  it("hands back a failed post's claim only while it is still its own", async () => {
    const { id } = await liveUnposted();
    const callerNow = Date.now() - 5 * 60_000; // its claim is past the lease
    mockPost.mockResolvedValueOnce(null); // the caller's send fails
    let fired = false;
    setRaceHook(
      onceAt("liveStream.postLiveStream.afterSend", async () => {
        fired = true;
        // A rival takes the lapsed claim and posts.
        expect(await postLiveStream(id)).toBe("posted");
      }),
    );
    expect(await postLiveStream(id, callerNow)).toBe("failed");
    expect(fired).toBe(true);
    const row = await stream(id);
    expect(row.messageId).toBeTruthy();
    // The rival's claim stands, so nothing can claim the posted stream again.
    expect(row.postClaimedAt).not.toBeNull();
    expect(row.postClaimedAt!.getTime()).toBeGreaterThan(callerNow);
  });

  it("takes down its duplicate when a rival posted the stream first", async () => {
    const { id } = await liveUnposted();
    const callerNow = Date.now() - 5 * 60_000;
    mockPost.mockResolvedValueOnce({ id: "m-late" });
    let fired = false;
    setRaceHook(
      onceAt("liveStream.postLiveStream.afterSend", async () => {
        fired = true;
        expect(await postLiveStream(id)).toBe("posted");
      }),
    );
    expect(await postLiveStream(id, callerNow)).toBe("claimed-elsewhere");
    expect(fired).toBe(true);
    const row = await stream(id);
    expect(row.messageId).not.toBe("m-late");
    expect(mockDelete).toHaveBeenCalledWith(WEBHOOK, "m-late");
  });

  it("ends a stream once when two offline events cross", async () => {
    const { id, twitchUserId } = await liveUnposted();
    const rivalAt = Date.now();
    let fired = false;
    let rivalEnded: string[] = [];
    setRaceHook(
      onceAt("liveStream.recordStreamOffline.beforeEnd", async () => {
        fired = true;
        rivalEnded = await recordStreamOffline(twitchUserId, rivalAt);
      }),
    );
    const ended = await recordStreamOffline(twitchUserId, rivalAt + 60_000);
    expect(fired).toBe(true);
    expect(rivalEnded).toEqual([id]);
    expect(ended).toEqual([]);
    expect((await stream(id)).endedAt?.getTime()).toBe(rivalAt);
  });

  it("posts each stream once when deliveries race", async () => {
    const { id } = await liveUnposted();
    const results = await Promise.all([postLiveStream(id), postLiveStream(id), postLiveStream(id)]);
    expect(results.filter((r) => r === "posted")).toHaveLength(1);
    expect(mockPost).toHaveBeenCalledTimes(1);
  });

  // In-transaction seam: Postgres only (SQLite holds one writer).
  it.skipIf(!ON_POSTGRES)(
    "moves an old post to one restart only when two restarts cross",
    async () => {
      const { twitchUserId, channelId } = await connected();
      const t0 = Date.now() - 20 * 60_000;
      await prisma.liveStream.create({
        data: {
          channelId,
          twitchStreamId: "prev",
          startedAt: new Date(t0),
          endedAt: new Date(t0 + 5 * 60_000),
          messageId: "m-prev",
          webhookId: "123456789012345678",
          postClaimedAt: new Date(t0),
        },
      });
      let fired = false;
      setRaceHook(
        onceAt("liveStream.recordStreamOnline.beforeTakeover", async () => {
          fired = true;
          await recordStreamOnline(onlineEvent(twitchUserId, "rival", t0 + 9 * 60_000));
        }),
      );
      await recordStreamOnline(onlineEvent(twitchUserId, "caller", t0 + 10 * 60_000));
      expect(fired).toBe(true);
      expect(await prisma.liveStream.count({ where: { messageId: "m-prev" } })).toBe(1);
    },
  );
});
