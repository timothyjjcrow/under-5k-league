import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { unpackOauthCookie } from "@/lib/discord-oauth";
import { TWITCH_OAUTH_COOKIE } from "@/lib/twitch-link-service";
import { GET } from "./route";

vi.mock("@/lib/auth", () => ({
  getSessionUser: vi.fn().mockResolvedValue({ id: "user-1" }),
}));

// Next hands the handler the 127.0.0.1 bind address behind Caddy.
const kickoff = () => GET(new NextRequest("https://127.0.0.1:3001/api/auth/twitch"));

beforeEach(() => {
  vi.stubEnv("TWITCH_CLIENT_ID", "twitch-client");
  vi.stubEnv("TWITCH_CLIENT_SECRET", "twitch-secret");
  vi.stubEnv("LEAGUE_DEPLOY_ENV", "production");
  vi.stubEnv("APP_URL", "https://us.ggd2l.com");
});

afterEach(() => {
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
