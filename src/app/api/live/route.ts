import { NextResponse } from "next/server";
import { getLiveGames } from "@/lib/live-game-service";

export const dynamic = "force-dynamic";

/**
 * Public and read-only: the league series being played now, by match id, and
 * the inhouse games and 1v1s, by lobby or 1v1 id. A
 * request costs a lookup in this process; the first one in 30 seconds also
 * asks Valve (live-game-service.ts). It writes nothing.
 */
export async function GET() {
  return NextResponse.json(await getLiveGames(), { headers: { "cache-control": "no-store" } });
}
