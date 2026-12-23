import { unstable_getResponseFromNextConfig } from "next/experimental/testing/server";
import { describe, expect, it } from "vitest";
import nextConfig from "../../next.config";
import { TEAM_LOGO_UPLOAD_MAX_BYTES } from "./team-logo-upload";

describe("global response security headers", () => {
  it("bounds Server Action request bodies, with room for a shrunk logo", () => {
    expect(nextConfig.experimental?.serverActions).toMatchObject({
      bodySizeLimit: "64kb",
    });
    // The one upload stays well inside the cap with its multipart framing.
    expect(TEAM_LOGO_UPLOAD_MAX_BYTES).toBeLessThanOrEqual(64 * 1024 - 8 * 1024);
  });

  it("applies the hydration-safe CSP and baseline protections to every route", async () => {
    expect(typeof nextConfig.headers).toBe("function");
    const entries = await nextConfig.headers!();
    const global = entries.find((entry) => entry.source === "/:path*");
    const headers = new Map(
      global?.headers.map((header) => [header.key, header.value]),
    );

    expect(headers.get("Content-Security-Policy")).toBe(
      "base-uri 'self'; form-action 'self'; frame-ancestors 'none'; object-src 'none'",
    );
    expect(headers.get("X-Frame-Options")).toBe("DENY");
    expect(headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(headers.get("Referrer-Policy")).toBe(
      "strict-origin-when-cross-origin",
    );
    expect(headers.get("Strict-Transport-Security")).toContain(
      "includeSubDomains",
    );
  });

  it("only allows same-site embedding for the public chooser preview", async () => {
    for (const [path, preview] of [
      ["/overlay/abc123?widget=hud&embed=1", true],
      ["/overlay/league?embed=1", true],
      ["/overlay/channel?embed=1", false],
      ["/overlay/series?preview=1", false],
      ["/overlay/series?embed=0", false],
      ["/overlay?embed=1", false],
      ["/watch/studio?embed=1", false],
    ] as const) {
      const response = await unstable_getResponseFromNextConfig({
        url: "https://league.test" + path, nextConfig,
      });
      expect(response.headers.get("X-Frame-Options"), path).toBe(preview ? "SAMEORIGIN" : "DENY");
      expect(response.headers.get("Content-Security-Policy"), path).toContain(
        preview ? "frame-ancestors 'self'" : "frame-ancestors 'none'",
      );
    }
  });
});
