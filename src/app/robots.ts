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
      // A single score link branches into every possible next score. Keep
      // the canonical guides available without walking the entire draw.
      disallow: [
        "/admin", "/api", "/me", "/captains", "/draft", "/login", "/overlay",
        "/simulator?*p=", "/simulator?*b=", "/rooting?*p=", "/rooting?*b=",
      ],
    },
    sitemap: `${base}/sitemap.xml`,
  };
}
