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
import { OVERLAY_MATCH_ID } from "@/lib/stream-overlay-page";

// Starts Connect Twitch from the studio, profile or a match. A session is required, so the
// callback knows which site account the proven channel belongs to; state and
// that user ride a short-lived httpOnly cookie, as the Discord link does.
export async function GET(req: NextRequest) {
  const matches = req.nextUrl.searchParams.getAll("match");
  if (matches.length > 1 || (matches.length && !OVERLAY_MATCH_ID.test(matches[0]))) {
    return new NextResponse(null, { status: 400 });
  }
  const plan = req.nextUrl.searchParams.getAll("plan");
  if (plan.length && (plan.length !== 1 || plan[0] !== "1" || !matches.length)) {
    return new NextResponse(null, { status: 400 });
  }
  const studio = req.nextUrl.searchParams.getAll("studio");
  if (studio.length && (studio.length !== 1 || studio[0] !== "1" || plan.length)) {
    return new NextResponse(null, { status: 400 });
  }
  const next = studio.length
    ? "/watch/studio" + (matches.length ? "?match=" + matches[0] : "")
    : matches.length ? `/matches/${matches[0]}#${plan.length ? "cast-plans" : "streams"}` : null;
  const user = await getSessionUser();
  if (!user) {
    const login = next ? `/login?next=${encodeURIComponent(next)}` : "/login?next=/me";
    return NextResponse.redirect(new URL(login, publicOrigin(req)));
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
    packOauthCookie(state, randomOauthValue(), user.id, next),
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
