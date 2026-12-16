import { createHmac, timingSafeEqual } from "node:crypto";
import { LEAGUE_CONFIG, type LeagueRegion } from "./league-config";

type SourceIdentity = { id: string; twitchUserId: string; overlayRevision: number };
const CHANNEL_ID = /^[a-zA-Z0-9_-]{1,64}$/;
const SOURCE_TOKEN = /^([a-zA-Z0-9_-]{1,64})\.[a-zA-Z0-9_-]{43}$/;

// A private Browser Source is a read-only pointer to one channel. Sign it
// separately from session cookies and pin the league even in local fixtures.
// The owner can revoke it by bumping the revision or removing the channel.
export function overlaySourceToken(
  channel: SourceIdentity, region: LeagueRegion = LEAGUE_CONFIG.region,
): string | null {
  const configured = process.env.AUTH_SECRET;
  const key = configured && configured.length >= 32 ? configured :
    process.env.NODE_ENV === "development" || process.env.NODE_ENV === "test"
      ? "insecure-local-overlay-source-only" : null;
  if (!key || !CHANNEL_ID.test(channel.id)) return null;
  const signature = createHmac("sha256", key)
    .update(JSON.stringify(["obs-source-v1", region, channel.id, channel.twitchUserId, channel.overlayRevision]))
    .digest("base64url");
  return `${channel.id}.${signature}`;
}

/** Unverified lookup key only. The row must still pass matchesOverlaySource. */
export function overlaySourceChannelId(token: string): string | null {
  return SOURCE_TOKEN.exec(token)?.[1] ?? null;
}

export function matchesOverlaySource(token: string, channel: SourceIdentity): boolean {
  const expected = overlaySourceToken(channel);
  return !!expected && !!overlaySourceChannelId(token) && expected.length === token.length &&
    timingSafeEqual(Buffer.from(expected), Buffer.from(token));
}
