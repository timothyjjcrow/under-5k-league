import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { packOauthCookie, unpackOauthCookie } from "@/lib/discord-oauth";
import { TWITCH_OAUTH_COOKIE, handleTwitchCallback } from "@/lib/twitch-link-service";
import { connectStreamChannel } from "@/lib/live-stream-service";
import { exchangeTwitchCode } from "@/lib/twitch-api";
import { GET } from "./route";

vi.mock("@/lib/auth", () => ({
  getSessionUser: vi.fn().mockResolvedValue({ id: "user-1" }),
}));

vi.mock("@/lib/live-stream-service", () => ({ connectStreamChannel: vi.fn() }));
vi.mock("@/lib/twitch-api", () => ({ exchangeTwitchCode: vi.fn() }));

// Next hands the handler the 127.0.0.1 bind address behind Caddy.
const kickoff = (query = "") =>
  GET(new NextRequest("https://127.0.0.1:3001/api/auth/twitch" + query));

beforeEach(() => {
  vi.stubEnv("TWITCH_CLIENT_ID", "twitch-client");
  vi.stubEnv("TWITCH_CLIENT_SECRET", "twitch-secret");
  vi.stubEnv("LEAGUE_DEPLOY_ENV", "production");
  vi.stubEnv("APP_URL", "https://us.ggd2l.com");
});

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("Connect Twitch kickoff", () => {
  it("sends Twitch the canonical callback, no scopes, and a forced consent screen", async () => {
    const res = await kickoff();
    const target = new URL(res.headers.get("location")!);
    expect(target.origin).toBe("https://id.twitch.tv");
    expect(target.searchParams.get("client_id")).toBe("twitch-client");
    expect(target.searchParams.get("redirect_uri")).toBe(
      "https://us.ggd2l.com/api/auth/twitch/callback",
    );
    expect(target.searchParams.get("scope")).toBe("");
    expect(target.searchParams.get("force_verify")).toBe("true");
    // The secret never leaves the server.
    expect(res.headers.get("location")).not.toContain("twitch-secret");
  });

  it("binds the one-shot cookie to the state it sent and the signed-in user", async () => {
    const res = await kickoff();
    const state = new URL(res.headers.get("location")!).searchParams.get("state");
    const cookie = res.cookies.get(TWITCH_OAUTH_COOKIE);
    expect(cookie?.httpOnly).toBe(true);
    const packed = unpackOauthCookie(cookie?.value);
    expect(packed?.state).toBe(state);
    expect(packed?.userId).toBe("user-1");
  });

  it.each([
    ["?match=game-3_A&plan=1", "/matches/game-3_A#cast-plans", false],
    ["?studio=1", "/watch/studio", false],
    ["?studio=1&match=game-3_A", "/watch/studio?match=game-3_A", false],
    ["?match=game-3_A", "/matches/game-3_A#streams", false],
    ["", "/me?twitch=connected#profile-streaming", true],
  ] as const)("links from %s and honors the right announcement default", async (query, landing, announce) => {
    const res = await kickoff(query);
    const target = new URL(res.headers.get("location")!);
    expect(target.href).not.toContain("game-3_A");
    const cookie = res.cookies.get(TWITCH_OAUTH_COOKIE)?.value ?? null;
    const identity = { twitchUserId: "123", login: "caster", displayName: "Caster" };
    vi.mocked(exchangeTwitchCode).mockResolvedValueOnce(identity);
    vi.mocked(connectStreamChannel).mockResolvedValueOnce({
      ok: true, channelId: "t1", replaced: null,
    });
    const result = await handleTwitchCallback({
      userId: "user-1", code: "abc", state: target.searchParams.get("state"),
      errorParam: null, cookie, redirectUri: target.searchParams.get("redirect_uri")!,
    });
    expect(result.redirect).toBe(landing);
    expect(connectStreamChannel).toHaveBeenCalledWith("user-1", identity, announce);
  });

  it("only accepts one match path segment and never follows arbitrary return paths", async () => {
    for (const query of [
      "?plan=1", "?match=abc&plan=2", "?match=abc&plan=1&plan=1",
      "?studio=2", "?studio=1&studio=1", "?studio=1&match=abc&plan=1",
      "?match=", "?match=a&match=b", "?match=..", "?match=//other.example",
      "?match=game%23streams", "?match=" + "a".repeat(65),
    ]) {
      const res = await kickoff(query);
      expect(res.status).toBe(400);
      expect(res.cookies.get(TWITCH_OAUTH_COOKIE)).toBeUndefined();
    }
    const res = await kickoff("?match=abc");
    const packed = unpackOauthCookie(res.cookies.get(TWITCH_OAUTH_COOKIE)?.value)!;
    const input = {
      userId: "user-1", code: "abc", state: packed.state, errorParam: null,
      redirectUri: "https://us.ggd2l.com/api/auth/twitch/callback",
    };
    for (const next of ["/admin", "/matches/../admin#streams", "/matches/test?share=1#streams",
      "/watch/studio?match=abc&share=1", "/watch/studio/../admin", "/watch/studio?match=//other.example"]) {
      const cookie = packOauthCookie(packed.state, packed.verifier, input.userId, next);
      expect((await handleTwitchCallback({ ...input, cookie })).redirect).toContain("twitch=state");
    }
    const cookie = packOauthCookie(packed.state, packed.verifier, input.userId)
      + "." + Buffer.from("//other.example").toString("base64url");
    expect((await handleTwitchCallback({ ...input, cookie })).redirect).toContain("twitch=state");
    expect(exchangeTwitchCode).not.toHaveBeenCalled();
  });

  it("preserves the series on a sign-in detour", async () => {
    vi.mocked(getSessionUser).mockResolvedValueOnce(null);
    const res = await kickoff("?match=abc");
    const url = new URL(res.headers.get("location")!);
    expect(url.pathname).toBe("/login");
    expect(url.searchParams.get("next")).toBe("/matches/abc#streams");
    vi.mocked(getSessionUser).mockResolvedValueOnce(null);
    const studio = await kickoff("?studio=1&match=abc");
    expect(new URL(studio.headers.get("location")!).searchParams.get("next")).toBe("/watch/studio?match=abc");
  });

  it("sends a signed-out player to the canonical login page", async () => {
    vi.mocked(getSessionUser).mockResolvedValueOnce(null);
    expect((await kickoff()).headers.get("location")).toBe(
      "https://us.ggd2l.com/login?next=/me",
    );
  });

  it("explains on /me when the league has no Twitch app", async () => {
    vi.stubEnv("TWITCH_CLIENT_SECRET", "");
    expect((await kickoff()).headers.get("location")).toBe(
      "https://us.ggd2l.com/me?twitch=unconfigured#profile-streaming",
    );
  });
});
