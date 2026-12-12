import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { rateLimit, clientIp } from "@/lib/rate-limit";
import { expireHttpOnlyCookie } from "@/lib/cookie-policy";
import { runAfterResponse } from "@/lib/after-response";
import { providerReturnBase, publicOrigin } from "@/lib/public-origin";
import {
  TWITCH_OAUTH_COOKIE,
  handleTwitchCallback,
  twitchFlowBound,
  twitchLandingPath,
} from "@/lib/twitch-link-service";

// Thin shell over handleTwitchCallback (every guard and branch lives there).
// Every exit lands on a fixed same-origin path, never anything taken from the
// query. Like the Discord callback, only a callback bound to this browser's
// flow spends the shared-IP budget or clears the one-shot cookie.
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  if (req.nextUrl.search.length > 4096) {
    return NextResponse.redirect(
      new URL(twitchLandingPath("error"), publicOrigin(req)),
    );
  }
  const one = (key: string, max: number) => {
    const values = q.getAll(key);
    return values.length === 1 &&
      values[0]!.length > 0 &&
      values[0]!.length <= max
      ? values[0]!
      : null;
  };
  const user = await getSessionUser();
  const input = {
    userId: user?.id ?? null,
    code: one("code", 1024),
    state: one("state", 128),
    errorParam: one("error", 128),
    cookie: req.cookies.get(TWITCH_OAUTH_COOKIE)?.value ?? null,
    redirectUri: `${providerReturnBase(req)}/api/auth/twitch/callback`,
  };
  const bound = twitchFlowBound(input);
  // Each real attempt makes two Twitch calls: cap a household's attempts.
  if (
    bound &&
    !input.errorParam &&
    input.code &&
    !rateLimit(
      `auth:twitch:${clientIp(req)}`,
      { limit: 10, windowMs: 60_000 },
      Date.now(),
    ).allowed
  ) {
    const limited = NextResponse.redirect(
      new URL(twitchLandingPath("error"), publicOrigin(req)),
    );
    expireHttpOnlyCookie(limited.cookies, TWITCH_OAUTH_COOKIE);
    return limited;
  }
  const result = await handleTwitchCallback(input);
  if (result.afterResponse) await runAfterResponse(result.afterResponse);
  const res = NextResponse.redirect(new URL(result.redirect, publicOrigin(req)));
  if (bound) expireHttpOnlyCookie(res.cookies, TWITCH_OAUTH_COOKIE);
  return res;
}
