import { beforeEach, describe, expect, it, vi } from "vitest";
import { resolveOverlaySource } from "@/lib/overlay-source";
import { PUBLIC_GET_LIMITS } from "@/lib/public-get-limit";
import { __resetRateLimits } from "@/lib/rate-limit";
import { GET } from "./route";

vi.mock("@/lib/overlay-source", () => ({ resolveOverlaySource: vi.fn() }));
const resolve = vi.mocked(resolveOverlaySource);
const request = (authorization = "", query = "") =>
  GET(new Request(`https://example.test/api/overlay-source${query}`, {
    headers: { authorization, cookie: "session=test", "x-forwarded-for": "203.0.113.8" },
  }));

beforeEach(() => {
  __resetRateLimits();
  resolve.mockReset();
});

describe("the private OBS pointer", () => {
  it("accepts only a bearer header and does not cache replies", async () => {
    for (const [header, query] of [["", ""], ["Basic invalid", ""], ["", "?token=test"], ["Bearer test", "?token=test"]]) {
      const missing = await request(header, query);
      expect(missing.status).toBe(404);
      expect(await missing.text()).toBe("");
      expect(missing.headers.get("cache-control")).toContain("no-store");
    }
    expect(resolve).not.toHaveBeenCalled();
    resolve.mockResolvedValueOnce(null);
    expect((await request("Bearer revoked")).status).toBe(404);
    resolve.mockResolvedValueOnce({ matchId: null, delaySeconds: 32 });
    const ok = await request("Bearer valid");
    expect(resolve).toHaveBeenCalledWith("valid", expect.any(Number));
    expect(await ok.json()).toEqual({ matchId: null, delaySeconds: 32 });
    expect(ok.headers.get("cache-control")).toContain("no-store");
  });

  it("limits repeated source polling before resolving the token", async () => {
    const limit = PUBLIC_GET_LIMITS.overlaySource.limit;
    resolve.mockResolvedValue({ matchId: "test", delaySeconds: 0 });
    for (let i = 0; i < limit; ++i) await request("Bearer example");
    const refused = await request("Bearer example");
    expect(refused.status).toBe(429);
    expect(refused.headers.get("cache-control")).toContain("no-store");
    expect(resolve).toHaveBeenCalledTimes(limit);
  });
});
