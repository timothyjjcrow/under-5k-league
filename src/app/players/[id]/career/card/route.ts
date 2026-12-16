import { drawCareerCard } from "@/components/career-card-art";
import { careerView, loadCareer } from "@/lib/career-data";
import { LEAGUE_CONFIG } from "@/lib/league-config";
import { ogImageResponse } from "@/lib/og-assets";
import { OG_CACHE_TTL_MS } from "@/lib/og-image";
import { createPictureCache } from "@/lib/picture-cache";
import { singleSearchParam } from "@/lib/search-params";

type Picture = ArrayBuffer | "missing" | null;

// The on-page preview, Discord unfurl and download share one bounded render.
// Coalesce duplicate requests, and keep simultaneous cold draws modest on
// the host shared by the two leagues. Only successful public cards persist.
const cards = createPictureCache<Picture>({
  ttlMs: process.env.NODE_ENV === "production" ? OG_CACHE_TTL_MS : 0,
  maxEntries: 40, maxBytes: 6 * 1024 * 1024,
  keepBytes: png => png instanceof ArrayBuffer ? png.byteLength : null,
});
let drawing = 0;

function missing() {
  return new Response(null, { status: 404, headers: { "cache-control": "no-store" } });
}

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const values = new URL(request.url).searchParams.getAll("season");
  const seasonId = singleSearchParam(values.length > 1 ? values : values[0]);
  if (!id || id.length > 128 || seasonId === null || (seasonId && seasonId.length > 128)) return missing();
  try {
    const key = JSON.stringify([LEAGUE_CONFIG.region, id, seasonId]);
    const { value, ageMs } = await cards.get(key, async () => {
      if (drawing >= 4) return null;
      drawing++;
      try {
        const data = await loadCareer(id);
        const view = data && careerView(data, seasonId);
        return view ? await drawCareerCard(view) : "missing";
      } finally {
        drawing--;
      }
    });
    if (value === "missing") return missing();
    if (value) {
      const response = ogImageResponse(value, ageMs);
      response.headers.set("X-Content-Type-Options", "nosniff");
      return response;
    }
  } catch {
    // The preview can retry without exposing a DB or rendering error.
  }
  return new Response(null, { status: 503, headers: { "cache-control": "no-store", "retry-after": "5" } });
}
