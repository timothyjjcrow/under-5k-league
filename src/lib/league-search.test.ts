import { describe, expect, it } from "vitest";
import { leagueSearch } from "./league-search";

const pages = [
  { label: "Home", href: "/" },
  { label: "Players", href: "/players" },
  { label: "Teams", href: "/teams" },
  { label: "Pick'em", href: "/pickem" },
  { label: "Schedule", href: "/schedule" },
];
const directory = {
  players: [
    { id: "1", name: "Sir Frost", avatar: null },
    { id: "2", name: "Fröst", avatar: null },
    { id: "3", name: "x", avatar: null },
  ],
  teams: [{ id: "t", name: "Frost Giants", logoUrl: null }],
};

describe("league search", () => {
  it("uses hero shorthand only where the meta is listed and prioritizes exact league names", () => {
    const stats = [...pages, { label: "Hero meta", href: "/meta" }];
    const pool = { ...directory, players: [{ id: "p", name: "AM", avatar: null }] };
    expect(leagueSearch(stats, pool, "am").slice(0, 2).map(m => m.href))
      .toEqual(["/players/p", "/meta/anti-mage"]);
    expect(leagueSearch(pages, pool, "jugg")).toHaveLength(0);
    expect(leagueSearch(stats, null, "jugg")[0].href).toBe("/meta/juggernaut");
  });
  it("opens on visible pages only and never invents a hidden destination", () => {
    expect(leagueSearch(pages, directory, "  ").map((r) => r.href)).toEqual(
      pages.map((p) => p.href),
    );
    expect(leagueSearch(pages, directory, "fantasy")).toEqual([]);
    expect(leagueSearch([], null, "matches")).toEqual([]);
    expect(leagueSearch(pages, null, "matches")[0].href).toBe("/schedule");
  });

  it("ignores stale names when the corresponding pages are unavailable", () => {
    expect(leagueSearch([], directory, "frost")).toEqual([]);
    const poolOnly = [{ href: "/players", label: "Players" }];
    expect(leagueSearch(poolOnly, directory, "giants")).toEqual([]);
  });

  it("finds the signup form either side of sign-in", () => {
    for (const href of ["/me", "/login?next=/me"]) {
      const signup = [{ href, label: "Join Season 9" }];
      expect(leagueSearch(signup, null, "sign up")[0]?.href).toBe(href);
      expect(leagueSearch(signup, null, "registration")[0]?.href).toBe(href);
    }
  });

  it("ranks exact names before prefixes and substrings and accepts one-character names", () => {
    expect(
      leagueSearch(pages, directory, " FROST ").map((r) => r.href),
    ).toEqual(["/players/2", "/teams/t", "/players/1"]);
    expect(leagueSearch(pages, directory, "x")[0].href).toBe("/players/3");
    expect(leagueSearch(pages, directory, "pickem")[0].href).toBe("/pickem");
  });
});

describe("search destinations", () => {
  it("finds a section by its everyday name and accepts partial and reversed names", async () => {
    const { searchPages } = await import("./site-nav");
    const visible = searchPages([...pages, { label: "Inhouse", href: "/inhouse" }], [], null, null);
    expect(leagueSearch(visible, null, "in-house leaderboard")[0].href).toBe("/inhouse#inhouse-ladder");
    expect(leagueSearch(visible, null, "1v1 elo")[0].href).toBe("/inhouse#inhouse-1v1");
    expect(leagueSearch(visible, null, "5v5 results")[0].href).toBe("/inhouse/history");
    expect(leagueSearch(visible, directory, "giant   fröst")[0].href).toBe("/teams/t");
    expect(leagueSearch(pages, null, "1v1")).toEqual([]);
  });
  it("finds the TV guide by activity only when it is offered", () => {
    for (const query of ["watch", "Twitch", "live streams", "caster", "pov", "multiview", "pubs", "player streams"]) {
      const tv = { href: "/watch", label: "GGD2L Europe TV" };
      expect(leagueSearch([...pages, tv], null, query)[0]?.href).toBe("/watch");
      expect(leagueSearch(pages, null, query).some((item) => item.href === "/watch")).toBe(false);
    }
  });
  it("finds the rooting guide through search only during the regular season", async () => {
    const { searchPages } = await import("./site-nav");
    const menu = (phase: string | null) => searchPages(pages, [], null, null, { phase });
    for (const query of ["rooting guide", "who should I root for", "cheer", "other games that matter"]) {
      expect(leagueSearch(menu("REGULAR_SEASON"), null, query)[0]?.href).toBe("/schedule?whatif=1#sim-rooting");
    }
    for (const phase of [null, "SIGNUPS", "DRAFT", "PLAYOFFS", "COMPLETE"]) {
      expect(menu(phase).some(({ href }) => href === "/schedule?whatif=1#sim-rooting")).toBe(false);
    }
    expect(searchPages([], [], null, null, { phase: "REGULAR_SEASON" })).toEqual([]);
  });
  it("offers league tools in the right account, team and streaming context", async () => {
    const { searchPages } = await import("./site-nav");
    const context = { activeTeam: "t", streaming: true, phase: "REGULAR_SEASON" };
    const signedIn = searchPages(pages, [], "p", null, context);
    const guest = searchPages(pages, [], null, null, context);
    const noTeam = searchPages(pages, [], "p", null);
    for (const [query, href] of [
      ["notifications", "/me/notifications"], ["discord dms", "/me/following"], ["weekly hours", "/me/availability"], ["drills", "/me/coach"],
      ["browser source", "/watch/studio#studio-obs"], ["link twitch", "/me#profile-streaming"],
      ["career", "/players/p/career"], ["rivals", "/players/p/rivals"], ["wrapped", "/players/p/wrapped"],
      ["team room", "/teams/t/room"],
    ]) {
      expect(leagueSearch(signedIn, null, query)[0]?.href).toBe(href);
      expect(leagueSearch(guest, null, query)).toEqual([]);
    }
    expect(leagueSearch(guest, null, "mock draft")[0].href).toBe("/draft/practice");
    for (const query of ["team room", "wrapped", "obs", "link twitch"]) {
      expect(leagueSearch(noTeam, null, query)).toEqual([]);
    }
    const closed = searchPages(pages, [], "p", null, { ...context, phase: "COMPLETE" });
    expect(leagueSearch(closed, null, "team room")).toEqual([]);
  });
  it("keeps public TV destinations visible and the studio account-only", async () => {
    const { searchPages } = await import("./site-nav");
    const tv = [{ group: "league" as const, label: "League", links: [{ label: "TV", href: "/watch" }] }];
    const destinations = (user: string | null, streaming = true) =>
      searchPages([], tv, user, null, { streaming }).map(({ href }) => href);
    expect(destinations(null)).toEqual(expect.arrayContaining(["/watch/casters", "/watch/archive"]));
    expect(destinations(null)).not.toContain("/watch/studio");
    expect(destinations("player")).toContain("/watch/studio");
    expect(destinations("player", false)).not.toContain("/watch/studio");
  });
  it("offers the private following feed only when signed in", async () => {
    const { searchPages } = await import("./site-nav");
    const signedIn = searchPages(pages, [], "player", null);
    expect(leagueSearch(signedIn, null, "followed players")[0]?.href).toBe("/me/following");
    expect(leagueSearch(signedIn, null, "bell")[0]?.href).toBe("/me/notifications");
    expect(leagueSearch(signedIn, null, "notification settings")[0]?.href).toBe("/me/notifications#settings");
    expect(searchPages(pages, [], null, null).some(p =>
      p.href === "/me/following" || p.href.startsWith("/me/notifications"))).toBe(false);
  });
  it("keeps login context and restricts the admin shortcuts", async () => {
    const { searchPages } = await import("./site-nav");
    const loginHref = "/login?next=%2Fpickem";
    const anonymous = searchPages(pages, [], null, null, { loginHref });
    expect(leagueSearch(anonymous, null, "steam")[0]?.href).toBe(loginHref);
    for (const list of [anonymous, searchPages(pages, [], "player", null)]) {
      expect(list.some(({ href }) => href.startsWith("/admin"))).toBe(false);
    }
    const admin = searchPages(pages, [], "admin", null, { admin: true });
    expect(leagueSearch(admin, null, "approvals")[0]?.href).toBe("/admin/people");
    expect(leagueSearch(admin, null, "automation")[0]?.href).toBe("/admin/system");
  });
});
