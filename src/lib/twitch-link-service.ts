// Connect Twitch (/me's Streaming card): the sign-in that proves a channel is
// the player's. /api/auth/twitch starts it and /api/auth/twitch/callback is a
// thin shell over handleTwitchCallback, which holds every guard and branch
// (live-stream.itest.ts). The one-shot cookie reuses the Discord link's
// format and checks (discord-oauth.ts): state AND the site user who started
// the flow, so a sign-in swap in another tab can't take the channel. Twitch
// has no PKCE, so the cookie's verifier slot carries an unused random value.

import { deploymentCookieName } from "./cookie-policy";
import { isDiscordOauthValue, packOauthCookie, safeEqual, unpackOauthCookie } from "./discord-oauth";
import { exchangeTwitchCode } from "./twitch-api";
import { twitchConfigured } from "./twitch";
import {
  connectStreamChannel,
  finishDisconnect,
  watchStreamChannel,
} from "./live-stream-service";

export const TWITCH_OAUTH_COOKIE = deploymentCookieName("ld2l_twitch_oauth");
export const TWITCH_OAUTH_MAX_AGE = 600;

/** The `?twitch=` codes /me knows how to explain (twitchLinkNote). */
export type TwitchLinkCode =
  | "connected"
  | "taken"
  | "denied"
  | "state"
  | "error"
  | "unconfigured";

export function twitchLandingPath(code: TwitchLinkCode): string {
  return `/me?twitch=${code}#profile-streaming`;
}

/** /me's note for each `?twitch=` code; unknown codes get none. */
export function twitchLinkNote(
  code: string | undefined,
): { tone: "success" | "danger"; text: string } | null {
  switch (code) {
    case "connected":
      return { tone: "success", text: "Twitch connected." };
    case "taken":
      return {
        tone: "danger",
        text: "That Twitch channel is already connected to another player's account. Ask an admin if it's yours.",
      };
    case "denied":
      return { tone: "danger", text: "Twitch sign-in was cancelled. Nothing changed." };
    case "state":
      return {
        tone: "danger",
        text: "That sign-in expired or was started in another tab. Press Connect Twitch again.",
      };
    case "unconfigured":
      return { tone: "danger", text: "Twitch isn't set up for this league yet." };
    case "error":
      return { tone: "danger", text: "Twitch didn't answer. Try again in a moment." };
    default:
      return null;
  }
}

type TwitchFlow = {
  userId: string | null;
  state: string | null;
  cookie: string | null;
};

function boundTwitchCookie(input: TwitchFlow) {
  const packed = unpackOauthCookie(input.cookie);
  if (
    !input.userId || !input.state || !isDiscordOauthValue(input.state) ||
    !packed || !safeEqual(packed.state, input.state) || !safeEqual(packed.userId, input.userId)
  ) return null;
  // The shared unpacker drops malformed return paths. Reject those cookies
  // here: falling back to the profile flow would enable general announcements.
  const { state, verifier, userId, next } = packed;
  if (input.cookie !== packOauthCookie(state, verifier, userId, next)) return null;
  if (next && !/^\/matches\/[A-Za-z0-9_-]{1,64}#(?:streams|cast-plans)$/.test(next)
    && !/^\/watch\/studio(?:\?match=[A-Za-z0-9_-]{1,64})?$/.test(next)) return null;
  return packed;
}

/**
 * Only a bound callback may spend the rate limit, reach Twitch or clear the
 * cookie, so a forged callback can't cancel a real sign-in open in another tab.
 */
export function twitchFlowBound(input: TwitchFlow): boolean {
  return boundTwitchCookie(input) !== null;
}

/**
 * A successful connection returns to the source of the request. Studio
 * and match connections leave all sharing decisions to the broadcaster.
 */
export type TwitchCallbackResult = {
  redirect: string;
  afterResponse: (() => Promise<void>) | null;
};

export async function handleTwitchCallback(input: {
  userId: string | null;
  code: string | null;
  state: string | null;
  errorParam: string | null;
  cookie: string | null;
  redirectUri: string;
}): Promise<TwitchCallbackResult> {
  const done = (code: TwitchLinkCode): TwitchCallbackResult => ({
    redirect: twitchLandingPath(code),
    afterResponse: null,
  });
  if (!twitchConfigured()) return done("unconfigured");
  // Bind before anything else: the state and the site user who started it.
  const bound = boundTwitchCookie(input);
  if (!bound) return done("state");
  const { userId, next } = bound;
  if (input.errorParam) return done("denied");
  if (!input.code) return done("error");

  const identity = await exchangeTwitchCode({
    code: input.code,
    redirectUri: input.redirectUri,
  });
  if (!identity) return done("error");
  // Only the legacy profile flow enables automatic Discord announcements.
  // Studio and match connections require a separate, explicit opt-in.
  const result = await connectStreamChannel(userId, identity, !next);
  if (!result.ok) return done("taken");
  const { channelId, replaced } = result;
  return {
    redirect: next ?? twitchLandingPath("connected"),
    afterResponse: async () => {
      if (replaced) await finishDisconnect(replaced);
      await watchStreamChannel(channelId);
    },
  };
}
