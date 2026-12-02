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
});
