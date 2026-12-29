import type { NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { whatIfHref } from "@/lib/rooting-link";
import { getActiveSeason } from "@/lib/season";

/** The playoff race moved into Schedule as its What if switch (2026-12-28).
 * Shared scenarios keep their team and picks, and the browser carries an old
 * link's #section across. A past season's link opens that season. A route
 * handler, because a page streams its loading screen before it can redirect. */
export async function GET(req: NextRequest) {
  const read = (key: string, max: number) => {
    const values = req.nextUrl.searchParams.getAll(key);
    const [value] = values;
    return values.length === 1 && value.length <= max && /^[A-Za-z0-9_.-]+$/.test(value) ? value : null;
  };
  const seasonId = read("season", 128);
  const active = await getActiveSeason();
  if (seasonId && seasonId !== active?.id) {
    const past = await prisma.season.findUnique({ where: { id: seasonId }, select: { id: true } });
    return to(past ? "/seasons/" + encodeURIComponent(past.id) + "#playoffs" : "/seasons");
  }
  const query = new URLSearchParams();
  for (const [key, max] of [["p", 4096], ["b", 650]] as const) {
    const value = read(key, max);
    if (value) query.set(key, value);
  }
  return to(whatIfHref(read("team", 128)) + (query.size ? "&" + query : ""));
}

// A path, not a full address: behind the tunnel this server does not know
// its public name.
function to(path: string) {
  return new Response(null, { status: 307, headers: { Location: path, "Cache-Control": "private, no-store" } });
}
