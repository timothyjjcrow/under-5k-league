import { describe, expect, it } from "vitest";
import { sourceFiles } from "../../test/support/source-files";
import { COUNTED_PAGES, countedPage, openedPage, pageTotals } from "./page-counts";

const PHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Mobile/15E148 Safari/604.1";
const DESK = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/140 Safari/537.36";
const load = (url: string, headers: Record<string, string> = {}) =>
  openedPage({ method: "GET", url, headers: { "sec-fetch-dest": "document", "user-agent": DESK, ...headers } });
const click = (url: string, from: string, headers: Record<string, string> = {}) =>
  openedPage({ method: "GET", url, headers: {
    rsc: "1", referer: `https://league.example${from}`, "sec-fetch-dest": "empty", "user-agent": DESK, ...headers,
  } });

describe("countedPage", () => {
  it("lists every page there is, and none that's gone", () => {
    const pages = sourceFiles("src/app/**/page.tsx", 50).map((f) => f.path)
      .map((path) => path.replace(/^.*src\/app/, "").replace(/\/page\.tsx$/, "") || "/")
      .filter((path) => !/^\/(?:admin|mod)\//.test(path));
    expect(COUNTED_PAGES.map(([path]) => path).sort()).toEqual(pages.sort());
  });
  it("puts every player, team and match under one page", () => {
    expect(countedPage("/players/abc123")).toBe("/players/[id]");
    expect(countedPage("/players/compare")).toBe("/players/compare");
    expect(countedPage("/seasons/s2/weeks/6")).toBe("/seasons/[id]/weeks/[week]");
    expect(countedPage("/admin/people")).toBe("/admin");
    expect(countedPage("/mod/people")).toBe("/mod");
    expect(countedPage("/")).toBe("/");
    for (const other of ["/api/sync", "/_next/static/x.js", "/overlay/abc", "/wp-login.php", "/players/a/b/c"])
      expect(countedPage(other), other).toBeNull();
  });
});

describe("openedPage", () => {
  it("counts a page load and a link followed inside the site", () => {
    expect(load("/schedule?week=3")).toEqual({ page: "/schedule", phone: false });
    expect(load("/", { "user-agent": PHONE })).toEqual({ page: "/", phone: true });
    expect(click("/teams/t1?_rsc=abc", "/teams")).toEqual({ page: "/teams/[id]", phone: false });
  });
  it("leaves out everything that isn't someone opening a page", () => {
    // An open page refreshing its scores, or changing a filter on itself.
    expect(click("/schedule?_rsc=1", "/schedule")).toBeNull();
    expect(click("/players?role=1&_rsc=1", "/players?role=2")).toBeNull();
    // A link fetched ahead of a click, a script, a monitor, robots, a save.
    expect(click("/teams", "/", { "next-router-prefetch": "1" })).toBeNull();
    expect(load("/", { "sec-purpose": "prefetch;prerender" })).toBeNull();
    expect(load("/", { "sec-fetch-dest": "" })).toBeNull();
    expect(load("/", { "user-agent": "Mozilla/5.0 (compatible; Googlebot/2.1)" })).toBeNull();
    expect(openedPage({ method: "POST", url: "/", headers: { "sec-fetch-dest": "document" } })).toBeNull();
    expect(click("/teams", "", { referer: "" })).toBeNull();
  });
});

it("orders the card by views, with the share on a phone", () => {
  expect(pageTotals([
    { page: "/teams", views: 3, phoneViews: 1 }, { page: "/", views: 10, phoneViews: 7 },
    { page: "/rules", views: 0, phoneViews: 0 },
  ])).toEqual([
    { page: "/", name: "Home", views: 10, phoneShare: 70 },
    { page: "/teams", name: "Teams", views: 3, phoneShare: 33 },
  ]);
});
