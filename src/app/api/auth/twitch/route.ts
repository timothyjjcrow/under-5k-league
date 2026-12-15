import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { packOauthCookie, randomOauthValue } from "@/lib/discord-oauth";
import { buildTwitchAuthUrl, twitchConfigured } from "@/lib/twitch";
import {
  TWITCH_OAUTH_COOKIE,
  TWITCH_OAUTH_MAX_AGE,
  twitchLandingPath,
} from "@/lib/twitch-link-service";
import { providerReturnBase, publicOrigin } from "@/lib/public-origin";

// Starts Connect Twitch (/me's Streaming card). A session is required, so the
// callback knows which site account the proven channel belongs to; state and
// that user ride a short-lived httpOnly cookie, as the Discord link does.
export async function GET(req: NextRequest) {
  const user = await getSessionUser();
  if (!user) {
    return NextResponse.redirect(new URL("/login?next=/me", publicOrigin(req)));
  }
  const clientId = process.env.TWITCH_CLIENT_ID;
  if (!clientId || !twitchConfigured()) {
    return NextResponse.redirect(
      new URL(twitchLandingPath("unconfigured"), publicOrigin(req)),
    );
  }
  const state = randomOauthValue();
  const res = NextResponse.redirect(
    buildTwitchAuthUrl({
      clientId,
      redirectUri: `${providerReturnBase(req)}/api/auth/twitch/callback`,
      state,
    }),
  );
  res.cookies.set(
    TWITCH_OAUTH_COOKIE,
    // Twitch has no PKCE: the verifier slot holds an unused random value.
    packOauthCookie(state, randomOauthValue(), user.id),
    {
      httpOnly: true,
      sameSite: "lax", // the callback arrives as a top-level nav from twitch.tv
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: TWITCH_OAUTH_MAX_AGE,
    },
  );
  return res;
}
