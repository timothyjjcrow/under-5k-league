import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  EVENTSUB_MAX_AGE_MS,
  buildTwitchAuthUrl,
  channelInfosFromHelix,
  eventsubCallbackUrl,
  eventsubChallenge,
  eventsubTimestampFresh,
  isEventsubSecret,
  parseEventsubNotification,
  parseTwitchTime,
  revokedTwitchUserId,
  subscriptionLive,
  subscriptionsFromHelix,
  twitchConfigured,
  twitchIdentityFromUsers,
  twitchWatchConfigured,
  verifyEventsubSignature,
} from "./twitch";

const SECRET = "a-test-eventsub-secret";

function sign(messageId: string, timestamp: string, body: string, secret = SECRET) {
  return `sha256=${createHmac("sha256", secret)
    .update(messageId + timestamp + body)
    .digest("hex")}`;
}

describe("Twitch configuration", () => {
  const env = (extra: Record<string, string>) =>
    ({ NODE_ENV: "test", ...extra }) as unknown as NodeJS.ProcessEnv;

  it("needs the client id and secret for Connect Twitch", () => {
    expect(twitchConfigured(env({}))).toBe(false);
    expect(twitchConfigured(env({ TWITCH_CLIENT_ID: "id" }))).toBe(false);
    expect(
      twitchConfigured(env({ TWITCH_CLIENT_ID: "id", TWITCH_CLIENT_SECRET: "s" })),
    ).toBe(true);
  });

  it("follows Twitch's rule for the webhook secret", () => {
    expect(isEventsubSecret(undefined)).toBe(false);
    expect(isEventsubSecret("short")).toBe(false);
    expect(isEventsubSecret("x".repeat(10))).toBe(true);
    expect(isEventsubSecret("x".repeat(100))).toBe(true);
    expect(isEventsubSecret("x".repeat(101))).toBe(false);
    expect(isEventsubSecret("has a space here")).toBe(false);
  });

  it("delivers only to a public https origin on the default port", () => {
    expect(eventsubCallbackUrl(env({ APP_URL: "https://us.ggd2l.com" }))).toBe(
      "https://us.ggd2l.com/api/twitch/eventsub",
    );
    expect(eventsubCallbackUrl(env({ APP_URL: "http://localhost:3000" }))).toBeNull();
    expect(eventsubCallbackUrl(env({ APP_URL: "https://x.test:8443" }))).toBeNull();
    expect(eventsubCallbackUrl(env({}))).toBeNull();
  });

  it("watches only with the app, a valid secret and a callback", () => {
    const full = {
      TWITCH_CLIENT_ID: "id",
      TWITCH_CLIENT_SECRET: "s",
      TWITCH_EVENTSUB_SECRET: SECRET,
      APP_URL: "https://us.ggd2l.com",
    };
    expect(twitchWatchConfigured(env(full))).toBe(true);
    expect(twitchWatchConfigured(env({ ...full, TWITCH_EVENTSUB_SECRET: "short" }))).toBe(false);
    expect(twitchWatchConfigured(env({ ...full, APP_URL: "http://localhost:3000" }))).toBe(false);
  });
});

describe("Connect Twitch", () => {
  it("asks for no scopes and always shows Twitch's consent screen", () => {
    const url = new URL(
      buildTwitchAuthUrl({
        clientId: "cid",
        redirectUri: "https://us.ggd2l.com/api/auth/twitch/callback",
        state: "st",
      }),
    );
    expect(url.origin + url.pathname).toBe("https://id.twitch.tv/oauth2/authorize");
    expect(url.searchParams.get("scope")).toBe("");
    expect(url.searchParams.get("force_verify")).toBe("true");
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("state")).toBe("st");
    expect(url.searchParams.get("redirect_uri")).toBe(
      "https://us.ggd2l.com/api/auth/twitch/callback",
    );
  });

  it("stores only an identity Twitch clearly asserted", () => {
    expect(
      twitchIdentityFromUsers({
        data: [{ id: "141981764", login: "twitchdev", display_name: "TwitchDev" }],
      }),
    ).toEqual({ twitchUserId: "141981764", login: "twitchdev", displayName: "TwitchDev" });
    // A missing display name falls back to the login.
    expect(
      twitchIdentityFromUsers({ data: [{ id: "1", login: "abc" }] })?.displayName,
    ).toBe("abc");
    for (const bad of [
      null,
      {},
      { data: [] },
      { data: [{ id: "1", login: "a" }, { id: "2", login: "b" }] },
      { data: [{ id: "abc", login: "x" }] },
      { data: [{ id: "1", login: "Has Space" }] },
      { data: [{ id: 1, login: "x" }] },
    ]) {
      expect(twitchIdentityFromUsers(bad)).toBeNull();
    }
  });

  it("reads each channel's title and category, skipping malformed rows", () => {
    expect(
      channelInfosFromHelix({
        data: [
          {
            broadcaster_id: "1",
            broadcaster_login: "abc",
            broadcaster_name: "Abc",
            title: "ranked grind",
            game_id: "29595",
            game_name: "Dota 2",
          },
          { broadcaster_id: "nope", broadcaster_login: "x" },
        ],
      }),
    ).toEqual([
      {
        twitchUserId: "1",
        login: "abc",
        displayName: "Abc",
        title: "ranked grind",
        gameId: "29595",
        gameName: "Dota 2",
      },
    ]);
    expect(channelInfosFromHelix(null)).toEqual([]);
  });
});

describe("EventSub deliveries", () => {
  const id = "e76c6bd4-55c9-4987-8304-da1588d8988b";
  const ts = "2026-12-11T18:00:00.123456789Z";
  const body = '{"subscription":{"type":"stream.offline"}}';

  it("accepts a correctly signed delivery and nothing else", () => {
    const signature = sign(id, ts, body);
    expect(verifyEventsubSignature({ secret: SECRET, messageId: id, timestamp: ts, body, signature })).toBe(true);
    // Any byte of the body, id or timestamp changes the signature.
    expect(verifyEventsubSignature({ secret: SECRET, messageId: id, timestamp: ts, body: body + " ", signature })).toBe(false);
    expect(verifyEventsubSignature({ secret: SECRET, messageId: id + "x", timestamp: ts, body, signature })).toBe(false);
    expect(verifyEventsubSignature({ secret: SECRET, messageId: id, timestamp: ts + "x", body, signature })).toBe(false);
    // Another secret, a missing header, a malformed one.
    expect(verifyEventsubSignature({ secret: SECRET, messageId: id, timestamp: ts, body, signature: sign(id, ts, body, "another-secret-x") })).toBe(false);
    expect(verifyEventsubSignature({ secret: SECRET, messageId: null, timestamp: ts, body, signature })).toBe(false);
    expect(verifyEventsubSignature({ secret: SECRET, messageId: id, timestamp: ts, body, signature: signature.slice(7) })).toBe(false);
    expect(verifyEventsubSignature({ secret: SECRET, messageId: id, timestamp: ts, body, signature: "sha256=zz" })).toBe(false);
    expect(verifyEventsubSignature({ secret: "", messageId: id, timestamp: ts, body, signature })).toBe(false);
  });

  it("parses Twitch's nanosecond timestamps", () => {
    expect(parseTwitchTime(ts)).toBe(Date.parse("2026-12-11T18:00:00.123Z"));
    expect(parseTwitchTime("2026-12-11T18:00:00Z")).toBe(Date.parse("2026-12-11T18:00:00Z"));
    expect(parseTwitchTime("yesterday")).toBeNaN();
    expect(parseTwitchTime(42)).toBeNaN();
  });

  it("refuses a delivery outside the replay window", () => {
    const at = parseTwitchTime(ts);
    expect(eventsubTimestampFresh(ts, at)).toBe(true);
    expect(eventsubTimestampFresh(ts, at + EVENTSUB_MAX_AGE_MS)).toBe(true);
    expect(eventsubTimestampFresh(ts, at + EVENTSUB_MAX_AGE_MS + 1)).toBe(false);
    // A clock a minute behind Twitch is fine; further is not.
    expect(eventsubTimestampFresh(ts, at - 60_000)).toBe(true);
    expect(eventsubTimestampFresh(ts, at - 60_001)).toBe(false);
    expect(eventsubTimestampFresh(null, at)).toBe(false);
  });

  const online = (event: Record<string, unknown>) => ({
    subscription: { type: "stream.online" },
    event: {
      id: "9001",
      broadcaster_user_id: "1337",
      broadcaster_user_login: "cool_user",
      broadcaster_user_name: "Cool_User",
      type: "live",
      started_at: "2026-12-11T18:00:00.123456Z",
      ...event,
    },
  });

  it("reads a live broadcast going online", () => {
    expect(parseEventsubNotification(online({}))).toEqual({
      kind: "online",
      twitchUserId: "1337",
      login: "cool_user",
      displayName: "Cool_User",
      streamId: "9001",
      startedAtMs: Date.parse("2026-12-11T18:00:00.123Z"),
    });
  });

  it("ignores reruns, premieres and malformed online events", () => {
    for (const type of ["rerun", "premiere", "playlist", "watch_party"]) {
      expect(parseEventsubNotification(online({ type }))).toBeNull();
    }
    expect(parseEventsubNotification(online({ id: "" }))).toBeNull();
    expect(parseEventsubNotification(online({ started_at: "soon" }))).toBeNull();
    expect(parseEventsubNotification(online({ broadcaster_user_id: "x" }))).toBeNull();
    expect(parseEventsubNotification(online({ broadcaster_user_login: "Bad Login" }))).toBeNull();
  });

  it("reads offline and channel updates, and ignores other types", () => {
    expect(
      parseEventsubNotification({
        subscription: { type: "stream.offline" },
        event: { broadcaster_user_id: "1337" },
      }),
    ).toEqual({ kind: "offline", twitchUserId: "1337" });
    expect(
      parseEventsubNotification({
        subscription: { type: "channel.update" },
        event: {
          broadcaster_user_id: "1337",
          broadcaster_user_login: "cool_user",
          broadcaster_user_name: "Cool_User",
          title: "now Dota",
          category_id: "29595",
          category_name: "Dota 2",
        },
      }),
    ).toEqual({
      kind: "update",
      twitchUserId: "1337",
      login: "cool_user",
      displayName: "Cool_User",
      title: "now Dota",
      gameId: "29595",
      gameName: "Dota 2",
    });
    expect(
      parseEventsubNotification({
        subscription: { type: "channel.follow" },
        event: { broadcaster_user_id: "1337" },
      }),
    ).toBeNull();
    expect(parseEventsubNotification(null)).toBeNull();
    expect(parseEventsubNotification({ subscription: { type: "stream.offline" } })).toBeNull();
  });

  it("echoes only a sane challenge and reads a revocation's channel", () => {
    expect(eventsubChallenge({ challenge: "pogchamp-kappa-360noscope-vohiyo" })).toBe(
      "pogchamp-kappa-360noscope-vohiyo",
    );
    expect(eventsubChallenge({ challenge: "" })).toBeNull();
    expect(eventsubChallenge({ challenge: "x".repeat(1025) })).toBeNull();
    expect(eventsubChallenge({})).toBeNull();
    expect(
      revokedTwitchUserId({
        subscription: { condition: { broadcaster_user_id: "1337" } },
      }),
    ).toBe("1337");
    expect(revokedTwitchUserId({ subscription: {} })).toBeNull();
  });

  it("lists subscriptions with their channel, callback and next page", () => {
    expect(
      subscriptionsFromHelix({
        data: [
          {
            id: "s1",
            type: "stream.online",
            status: "enabled",
            condition: { broadcaster_user_id: "1337" },
            transport: { method: "webhook", callback: "https://us.ggd2l.com/api/twitch/eventsub" },
          },
          { id: 5, type: "x" },
        ],
        pagination: { cursor: "next" },
      }),
    ).toEqual({
      subscriptions: [
        {
          id: "s1",
          type: "stream.online",
          status: "enabled",
          twitchUserId: "1337",
          callback: "https://us.ggd2l.com/api/twitch/eventsub",
        },
      ],
      cursor: "next",
    });
    expect(subscriptionsFromHelix({ data: [], pagination: {} }).cursor).toBeNull();
    expect(subscriptionLive("enabled")).toBe(true);
    expect(subscriptionLive("webhook_callback_verification_pending")).toBe(true);
    expect(subscriptionLive("authorization_revoked")).toBe(false);
    expect(subscriptionLive("notification_failures_exceeded")).toBe(false);
  });
});
