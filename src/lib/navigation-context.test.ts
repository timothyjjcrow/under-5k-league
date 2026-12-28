import { describe, expect, it } from "vitest";
import { isLeagueDetail, parseNavigationContext, readingPath, sectionHash } from "./navigation-context";

it("keeps the new section on a cached return without rewriting other fragments", () => {
  expect(sectionHash("#fixtures#fixtures")).toBe("#fixtures");
  expect(sectionHash("#inhouse-ladder#inhouse-1v1")).toBe("#inhouse-1v1");
  for (const hash of ["", "#fixtures", "#part%23two", "#:~:text=team#1"]) {
    expect(sectionHash(hash)).toBe(hash);
  }
});

describe("filters through sign-in", () => {
  const path = (href: string) => readingPath(new URL(href, "https://league.invalid"));
  it("retains a matchup, directory search or selected week", () => {
    expect(path("/teams?compare=a&against=b&compareWeek=2#compare-teams")).toBe("/teams?compare=a&against=b&compareWeek=2#compare-teams");
    expect(path("/players?pos=4&sort=name&q=Wind%20Runner")).toBe("/players?pos=4&sort=name&q=Wind+Runner");
    expect(path("/schedule?week=3&team=t#fixtures")).toBe("/schedule?week=3&team=t#fixtures");
    expect(path("/schedule?slate=2&team=t")).toBe("/schedule?slate=2&team=t");
  });
  it("never copies actions, errors, unknown keys or oversized inputs", () => {
    expect(path("/inhouse?imin=1&join=1&ladder=month#inhouse-ladder")).toBe("/inhouse?ladder=month#inhouse-ladder");
    expect(path("/me?discord=error&join=1#signup")).toBe("/me");
    expect(path("/teams?q=" + "a".repeat(600))).toBe("/teams");
  });
});

const context = {
  href: "/schedule?team=dire&weeks=1%2C2#fixtures",
  scrollY: 750,
  anchorHref: "/matches/example",
  anchorIndex: 0,
  anchorTop: 250,
};

describe("remembered list context", () => {
  it("restores the source of a game or player visit with only its reading filters", () => {
    const source = (href: string) => parseNavigationContext(JSON.stringify({ ...context, href }), null)?.href;
    expect(source("/players/p?season=s&join=true#player-matches")).toBe("/players/p?season=s");
    expect(source("/inhouse/history?q=Frost&mine=1&game=x&delete=1")).toBe("/inhouse/history?q=Frost&mine=1&game=x");
    expect(source("/inhouse?imin=1&rankPlayer=abc")).toBe("/inhouse?rankPlayer=abc");
    expect(source("/admin")).toBeUndefined();
    expect(source("/players/abc/extra")).toBeUndefined();
    expect(source("//example.org/teams/dire")).toBeUndefined();
    expect(source("/schedule")).toBeUndefined();
  });
  it("restores only the home match filter and week, and does not override the schedule link", () => {
    const trip = { ...context, href: "/?slate=group-B&week=2&join=1#standings" };
    expect(parseNavigationContext(JSON.stringify(trip), "/")?.href).toBe("/?slate=group-B&week=2");
    expect(parseNavigationContext(JSON.stringify(trip), "/schedule")).toBeNull();
    expect(parseNavigationContext(JSON.stringify({ ...trip, anchorHref: "/players/abc" }), "/")).toBeNull();
  });

  it("retains filters, opened weeks, anchor and position for the same list", () => {
    expect(
      parseNavigationContext(JSON.stringify(context), "/schedule#fixtures"),
    ).toEqual(context);
  });
  it("keeps season archives separate from the active schedule", () => {
    expect(
      parseNavigationContext(JSON.stringify(context), "/seasons/old"),
    ).toBeNull();
    const archived = { ...context, href: "/seasons/old#matches" };
    expect(
      parseNavigationContext(JSON.stringify(archived), "/seasons/old"),
    ).toEqual(archived);
    expect(
      parseNavigationContext(JSON.stringify(archived), "/seasons/new"),
    ).toBeNull();
  });
  it.each([
    "https://evil.example/schedule",
    "//evil.example/schedule",
    "/\\evil.example/schedule",
    "javascript:alert(1)",
    "/admin",
    "/api/auth/logout",
  ])("rejects non-list destinations: %s", (href) => {
    expect(
      parseNavigationContext(JSON.stringify({ ...context, href }), "/schedule"),
    ).toBeNull();
  });
  it("falls back when storage is absent, damaged or contains invalid positions", () => {
    for (const raw of [
      null,
      "invalid",
      "null",
      "{}",
      JSON.stringify({ ...context, scrollY: -1 }),
      JSON.stringify({ ...context, anchorHref: "http://[" }),
    ]) {
      expect(parseNavigationContext(raw, "/schedule")).toBeNull();
    }
  });
  it("does not mistake the comparison tool for a player profile", () => {
    expect(isLeagueDetail("/players/compare")).toBe(false);
    expect(isLeagueDetail("/players/123")).toBe(true);
  });
  it("only remembers comparison trips from the player pool", () => {
    const comparison = {
      ...context,
      href: "/players?pos=1&scout=p",
      anchorHref: "/players/compare?a=p&b=q",
    };
    expect(parseNavigationContext(JSON.stringify(comparison), "/players")).toEqual(comparison);
    expect(parseNavigationContext(JSON.stringify({ ...comparison, href: "/teams" }), "/teams")).toBeNull();
  });
});
