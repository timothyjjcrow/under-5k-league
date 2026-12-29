import { describe, expect, it } from "vitest";
import { signInContext } from "./sign-in-context";

describe("sign-in context", () => {
  it("returns visitors to a public destination without including action or query values", () => {
    expect(signInContext("/matches/fixture-1?bad=value#game-1").guest)
      .toEqual({ href: "/matches/fixture-1", label: "View the match" });
    expect(signInContext("/inhouse?join=1").guest?.href).toBe("/inhouse");
    expect(signInContext("/inhouse?imin=1").purpose).toContain("accept the inhouse night invite");
    expect(signInContext("/inhouse?imin=1&imin=1").purpose).not.toContain("accept");
    expect(signInContext("/standins?match=123").guest?.href).toBe("/standins");
  });
  it.each(["/me", "/my-team", "/captains", "/admin", "/api/auth/steam", "//example.com", "/matches/../me", "/matches/%2e%2e", "/unlisted"])("keeps %s out of guest navigation", path => {
    expect(signInContext(path).guest).toBeUndefined();
  });
});
