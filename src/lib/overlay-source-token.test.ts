import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LEAGUE_CONFIG } from "./league-config";
import { matchesOverlaySource, overlaySourceChannelId, overlaySourceToken } from "./overlay-source-token";

const caster = { id: "test_channel-1", twitchUserId: "5000123", overlayRevision: 2 };
beforeEach(() => vi.stubEnv("AUTH_SECRET", "a".repeat(40)));
afterEach(() => vi.unstubAllEnvs());

describe("the OBS Browser Source credential", () => {
  it("binds the channel, Twitch identity, region, revision and deployment secret", () => {
    const token = overlaySourceToken(caster)!;
    expect(token).toMatch(/^test_channel-1\.[A-Za-z0-9_-]{43}$/);
    expect(overlaySourceChannelId(token)).toBe(caster.id);
    expect(matchesOverlaySource(token, caster)).toBe(true);
    expect(matchesOverlaySource(token, { ...caster, id: "other" })).toBe(false);
    expect(matchesOverlaySource(token, { ...caster, twitchUserId: "8000123" })).toBe(false);
    expect(matchesOverlaySource(token, { ...caster, overlayRevision: 3 })).toBe(false);
    const other = LEAGUE_CONFIG.region === "us" ? "eu" : "us";
    expect(matchesOverlaySource(overlaySourceToken(caster, other)!, caster)).toBe(false);
    vi.stubEnv("AUTH_SECRET", "b".repeat(40));
    expect(matchesOverlaySource(token, caster)).toBe(false);
  });

  it("does not sign with an unavailable or short production key", () => {
    vi.stubEnv("NODE_ENV", "production");
    for (const key of ["", "x".repeat(31)]) {
      vi.stubEnv("AUTH_SECRET", key);
      expect(overlaySourceToken(caster)).toBeNull();
    }
    vi.stubEnv("NODE_ENV", "development");
    expect(overlaySourceToken(caster)).toBeTruthy();
  });

  it("rejects malformed input before a channel lookup and verifies the whole signature", () => {
    const token = overlaySourceToken(caster)!;
    const signed = token.split(".")[1];
    for (const invalid of ["", "x", token + ".", token + "!", token + " ", token.slice(0, -1),
      "x".repeat(65) + "." + signed, "a/b." + signed, "a?b." + signed]) {
      expect(overlaySourceChannelId(invalid)).toBeNull();
      expect(matchesOverlaySource(invalid, caster)).toBe(false);
    }
    expect(matchesOverlaySource(token.replace(signed, "0".repeat(43)), caster)).toBe(false);
    expect(overlaySourceToken({ ...caster, id: "../" })).toBeNull();
  });
});
