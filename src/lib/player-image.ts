import { LEAGUE_CONFIG } from "./league-config";
import { ogImageResponse } from "./og-assets";
import { OG_CACHE_TTL_MS } from "./og-image";
import { loadSignupActivity, type SignupActivity } from "./player-activity";
import { createPictureCache } from "./picture-cache";

type Picture = ArrayBuffer | "missing" | null;

// Both player image routes share one cap per process. Cold renders consume CPU
// on the same host as the websites. Keep completed public PNGs only.
const host = globalThis as typeof globalThis & { ggd2lPlayerImages?: ReturnType<typeof imagePool> };
function imagePool() {
  return {
    drawing: 0,
    cards: createPictureCache<Picture>({
      ttlMs: process.env.NODE_ENV === "production" ? OG_CACHE_TTL_MS : 0,
      maxEntries: 48, maxBytes: 8 * 1024 * 1024,
      keepBytes: png => png instanceof ArrayBuffer ? png.byteLength : null,
    }),
  };
}
const pool = process.env.NODE_ENV === "production"
  ? host.ggd2lPlayerImages ??= imagePool() : imagePool();

export function missingImage() {
  return new Response(null, { status: 404, headers: { "cache-control": "no-store" } });
}

type PlayerImage =
  | { kind: "career"; id: string; seasonId?: string }
  | { kind: "wrapped"; id: string; seasonId: string; slide: string };

export async function playerImage(
  image: PlayerImage, read: (signup?: SignupActivity) => Promise<Picture>,
): Promise<Response> {
  try {
    // Recheck signup visibility before a cache hit. The renderer must use
    // the same snapshot, even if a player withdraws during a cold render.
    const scoped = image.kind === "career" || image.slide === "pubs";
    const signup = scoped ? await loadSignupActivity(image.id) : undefined;
    const key = JSON.stringify([LEAGUE_CONFIG.region, image, signup]);
    const { value, ageMs } = await pool.cards.get(key, async () => {
      if (pool.drawing >= 4) return null;
      pool.drawing++;
      try { return await read(signup); } finally { pool.drawing--; }
    });
    if (value === "missing") return missingImage();
    if (value) {
      const response = ogImageResponse(value, ageMs);
      if (scoped) response.headers.set("Cache-Control", "no-store");
      response.headers.set("X-Content-Type-Options", "nosniff");
      return response;
    }
  } catch {
    // A temporary failure never includes private database or rendering details.
  }
  return new Response(null, { status: 503, headers: { "cache-control": "no-store", "retry-after": "5" } });
}
