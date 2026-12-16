import { LEAGUE_CONFIG } from "./league-config";
import { ogImageResponse } from "./og-assets";
import { OG_CACHE_TTL_MS } from "./og-image";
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

export async function playerImage(
  kind: "career" | "wrapped", args: (string | undefined)[], read: () => Promise<Picture>,
): Promise<Response> {
  try {
    const key = JSON.stringify([LEAGUE_CONFIG.region, kind, ...args]);
    const { value, ageMs } = await pool.cards.get(key, async () => {
      if (pool.drawing >= 4) return null;
      pool.drawing++;
      try { return await read(); } finally { pool.drawing--; }
    });
    if (value === "missing") return missingImage();
    if (value) {
      const response = ogImageResponse(value, ageMs);
      response.headers.set("X-Content-Type-Options", "nosniff");
      return response;
    }
  } catch {
    // A temporary failure never includes private database or rendering details.
  }
  return new Response(null, { status: 503, headers: { "cache-control": "no-store", "retry-after": "5" } });
}
