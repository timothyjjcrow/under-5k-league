import type { NextRequest } from "next/server";
import { captainsHref } from "@/lib/captains";

/** Captains became part of My Team (2026-12-28). Old links keep the match and
 * scrim they name, and the browser carries their #section across. A route
 * handler, because a page streams its loading screen before it can redirect. */
export function GET(req: NextRequest) {
  const one = (key: string) => {
    const values = req.nextUrl.searchParams.getAll(key);
    return values.length === 1 ? values[0].slice(0, 128) : null;
  };
  // A path, not a full address: behind the tunnel this server does not know
  // its public name.
  return new Response(null, {
    status: 308,
    headers: { Location: captainsHref({ match: one("match"), scrim: one("scrim") }) },
  });
}
