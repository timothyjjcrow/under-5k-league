// Connect Twitch (/me's Streaming card): the sign-in that proves a channel is
// the player's. /api/auth/twitch starts it and /api/auth/twitch/callback is a
// thin shell over handleTwitchCallback, which holds every guard and branch
// (live-stream.itest.ts). The one-shot cookie reuses the Discord link's
// format and checks (discord-oauth.ts): state AND the site user who started
// the flow, so a sign-in swap in another tab can't take the channel. Twitch
// has no PKCE, so the cookie's verifier slot carries an unused random value.

import { deploymentCookieName } from "./cookie-policy";
import { isDiscordOauthValue, safeEqual, unpackOauthCookie } from "./discord-oauth";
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

/**
 * Whether a callback belongs to the flow this browser started for this site
 * user: the state matches the one-shot cookie's and so does the user. Only a
 * bound callback may spend the rate limit, reach Twitch or clear the cookie,
 * so a forged callback can't cancel a real sign-in open in another tab.
 */
export function twitchFlowBound(input: {
  userId: string | null;
  state: string | null;
  cookie: string | null;
}): boolean {
  const packed = unpackOauthCookie(input.cookie);
  return (
    !!input.userId &&
    !!input.state &&
    isDiscordOauthValue(input.state) &&
    !!packed &&
    safeEqual(packed.state, input.state) &&
    safeEqual(packed.userId, input.userId)
  );
}

/**
 * Every exit of the callback: a fixed landing path, and the work to run after
 * the response (watching the new channel, cleaning up a replaced one).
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
  const userId = input.userId;
  if (!userId || !twitchFlowBound(input)) return done("state");
  if (input.errorParam) return done("denied");
  if (!input.code) return done("error");

  const identity = await exchangeTwitchCode({
    code: input.code,
    redirectUri: input.redirectUri,
  });
  if (!identity) return done("error");
  const result = await connectStreamChannel(userId, identity);
  if (!result.ok) return done("taken");
  const { channelId, replaced } = result;
  return {
    redirect: twitchLandingPath("connected"),
    afterResponse: async () => {
      if (replaced) await finishDisconnect(replaced);
      await watchStreamChannel(channelId);
    },
  };
}
