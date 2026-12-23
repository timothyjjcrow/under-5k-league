import { resolveOverlaySource } from "@/lib/overlay-source";
import { limitPublicGet } from "@/lib/public-get-limit";

export const dynamic = "force-dynamic";

const headers = {
  "cache-control": "private, no-store",
  "x-robots-tag": "noindex",
  "referrer-policy": "no-referrer",
};

export async function GET(request: Request) {
  const now = Date.now();
  const limited = limitPublicGet(request, "overlaySource", now);
  if (limited) return limited;

  // The OBS browser reads its URL fragment locally. A URL parameter, a
  // session cookie or a Twitch access token never identifies a source here.
  const auth = request.headers.get("authorization");
  const source = auth?.startsWith("Bearer ") && !new URL(request.url).search
    ? await resolveOverlaySource(auth.slice(7), now) : null;
  if (!source) return new Response(null, { status: 404, headers });
  return Response.json(source, { headers });
}
