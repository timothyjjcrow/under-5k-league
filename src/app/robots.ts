import type { MetadataRoute } from "next";
import { resolveSiteUrl } from "@/lib/site-url";

export default function robots(): MetadataRoute.Robots {
  const base = resolveSiteUrl();
  return {
    rules: {
      userAgent: "*",
      allow: "/",
      // Private / auth-gated areas shouldn't be crawled, nor the casters'
      // stream overlay (a tool for OBS, every page of it noindex anyway).
      disallow: [
        "/admin", "/mod", "/api", "/me", "/my-team", "/captains", "/draft", "/login", "/overlay", "/watch/studio", "/watch/archive?",
        // Keep Schedule open, but not the scenarios people share from it, nor
        // the older addresses that redirect there.
        "/schedule?whatif=", "/simulator?", "/rooting?",
      ],
    },
    sitemap: `${base}/sitemap.xml`,
  };
}
