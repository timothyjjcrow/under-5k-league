import { getSessionUser } from "@/lib/auth";
import { bellPreview } from "@/lib/notification-service";
import { rateLimit } from "@/lib/rate-limit";

const headers = { "Cache-Control": "private, no-store", Vary: "Cookie" };

export async function GET() {
  const viewer = await getSessionUser();
  if (!viewer) return new Response(null, { status: 401, headers });
  if (!rateLimit("bell:" + viewer.id, { limit: 30, windowMs: 60_000 }, Date.now()).allowed)
    return new Response(null, { status: 429, headers });
  return Response.json(await bellPreview(viewer.id), { headers });
}
