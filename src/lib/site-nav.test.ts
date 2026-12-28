import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { homePageSource } from "../../test/support/source-files";
import { LEAGUE_CONFIG } from "./league-config";
import { seasonPhaseLabel } from "./season-copy";
import {
  DRAFT_STATUS,
  REGISTRATION_STATUS,
  SEASON_STATUS,
} from "./constants";
import {
  exploreNav,
  fantasyListed,
  fantasyPickWindowOpen,
  footerNav,
  headerStatus,
  joinSeasonCta,
  notFoundLink,
  menuEntryPaths,
  phoneDock,
  searchNav,
  seasonNav,
  seasonStatsListed,
  type NavContent,
  type NavLink,
  type NavState,
} from "./site-nav";

const PHASES = [null, ...Object.values(SEASON_STATUS)];
const DRAFTS = [null, ...Object.values(DRAFT_STATUS)];

/** A league with nothing on record yet, for a viewer with no stake in it. */
const EMPTY: NavContent = {
  hasHistory: false,
  hasGames: false,
  hasChampion: false,
  hasClips: false,
  fantasyLocked: false,
  fantasyEntered: false,
};
/** A league with games, a champion and past seasons; fantasy picks open. */
const FULL: NavContent = {
  ...EMPTY,
  hasHistory: true,
  hasGames: true,
  hasChampion: true,
  hasClips: true,
};

/** Every combination of what the league has on record. */
function allContents(): NavContent[] {
  let contents: NavContent[] = [EMPTY];
  for (const key of Object.keys(EMPTY) as (keyof NavContent)[]) {
    contents = contents.flatMap((c) => [c, { ...c, [key]: true }]);
  }
  return contents;
}

/** Every state the menus can be rendered in. */
function allStates(): NavState[] {
  return PHASES.flatMap((phase) =>
    DRAFTS.flatMap((draftStatus) =>
      allContents().map((content) => ({ ...content, phase, draftStatus })),
    ),
  );
}

const state = (
  phase: string | null,
  draftStatus: string | null = null,
  content: Partial<NavContent> = {},
): NavState => ({ ...EMPTY, ...content, phase, draftStatus });

const RESULTS_PHASES: (string | null)[] = [
  SEASON_STATUS.REGULAR_SEASON,
  SEASON_STATUS.PLAYOFFS,
  SEASON_STATUS.COMPLETE,
];

const hrefs = (links: NavLink[]) => links.map((link) => link.href);
const exploreHrefs = (s: NavState) =>
  exploreNav(s).flatMap((section) => hrefs(section.links));
/** What league search can find: every page by its own name. */
const searchHrefs = (s: NavState) =>
  searchNav(s).flatMap((section) => hrefs(section.links));
const everyHref = (s: NavState) => [...hrefs(seasonNav(s)), ...exploreHrefs(s)];

describe("site navigation", () => {
  it("gives every page one name in every phase and on every surface", () => {
    const labelFor = new Map<string, string>();
    for (const s of allStates()) {
      for (const link of [
        ...seasonNav(s, "team-1"),
        ...searchNav(s).flatMap((section) => section.links),
        ...footerNav(s),
      ]) {
        const known = labelFor.get(link.href);
        if (known) expect(link.label, link.href).toBe(known);
        labelFor.set(link.href, link.label);
      }
    }
    const labels = [...labelFor.values()];
    expect(new Set(labels).size).toBe(labels.length);
    expect(labelFor.get("/schedule")).toBe("Schedule");
    expect(labelFor.get("/meta")).toBe("Hero meta");
    expect(labelFor.get("/news")).toBe("League news");
    expect(labelFor.get("/seasons")).toBe("Seasons & champions");
    expect(labelFor.get("/how-it-works")).toBe("How it works & rules");
  });

  it("never lists a page in both the primary row and Explore", () => {
    for (const s of allStates()) {
      const primary = new Set(hrefs(seasonNav(s, "team-1")));
      for (const href of exploreHrefs(s)) {
        expect(primary.has(href), href).toBe(false);
      }
      const all = everyHref(s);
      expect(new Set(all).size).toBe(all.length);
    }
  });

  it("groups Explore the same way everywhere", () => {
    const full = exploreNav(
      state(SEASON_STATUS.REGULAR_SEASON, DRAFT_STATUS.COMPLETE, FULL),
    );
    expect(full.map((section) => section.label)).toEqual([
      "Play",
      "League",
    ]);
    expect(full.map((section) => section.links.map((l) => l.label))).toEqual([
      ["Scrims", "Standins", "Fantasy", "Pick'em", "Playoff race"],
      ["Stats", "League news", "Seasons & champions", "How it works & rules"],
    ]);
  });

  // Fewer menu entries must not mean fewer ways to find a page.
  it("keeps every tab findable in search by its own name", () => {
    const s = { ...state(SEASON_STATUS.REGULAR_SEASON, DRAFT_STATUS.COMPLETE, FULL), playerStreams: true };
    const labels = searchNav(s).flatMap((section) => section.links.map((l) => l.label));
    expect(labels).toEqual(expect.arrayContaining([
      "Leaders", "Hero meta", "Record book", "Hall of Fame", "Compare players",
      "Rules", "Highlights", `${LEAGUE_CONFIG.name} TV`, "Seasons & champions",
    ]));
    expect(labels).not.toContain("Stats");
    expect(new Set(searchHrefs(s)).size).toBe(searchHrefs(s).length);
    // Everything else a menu lists, search lists too.
    for (const href of exploreHrefs(s)) expect(searchHrefs(s), href).toContain(href);
  });

  it("marks a menu entry as current on each page it stands for", () => {
    for (const path of ["/leaders", "/meta", "/records", "/hall-of-fame", "/players/compare"]) {
      expect(menuEntryPaths("/leaders"), path).toContain(path);
      expect(menuEntryPaths("/records"), path).toContain(path);
    }
    expect(menuEntryPaths("/how-it-works")).toContain("/rules");
    expect(menuEntryPaths("/watch")).toContain("/overlay");
    expect(menuEntryPaths("/news")).toEqual(["/news"]);
  });

  it("offers Highlights only once a clip is up", () => {
    for (const phase of PHASES) {
      const league = { hasGames: true, hasHistory: true, hasChampion: true };
      expect(searchHrefs(state(phase, null, league))).not.toContain("/highlights");
      expect(searchHrefs(state(phase, null, { hasClips: true }))).toContain("/highlights");
    }
  });

  it("offers the broadcast guide when league matches can be streamed", () => {
    for (const phase of PHASES) {
      expect(searchHrefs(state(phase, null, { playerStreams: true }))).toContain("/watch");
      expect(searchHrefs(state(phase)).includes("/watch")).toBe(
        phase === SEASON_STATUS.REGULAR_SEASON || phase === SEASON_STATUS.PLAYOFFS,
      );
    }
  });

  // The Standins page lists games that need cover, so the menus offer it
  // only while cover can be booked: from the completed auction to the last
  // match. Its address works in every phase.
  it("offers Standins from the completed auction until the season is over", () => {
    const listed = (phase: string, draftStatus: string | null) =>
      everyHref(state(phase, draftStatus)).includes("/standins");
    expect(listed(SEASON_STATUS.SIGNUPS, null)).toBe(false);
    expect(listed(SEASON_STATUS.DRAFT, DRAFT_STATUS.IN_PROGRESS)).toBe(false);
    expect(listed(SEASON_STATUS.DRAFT, DRAFT_STATUS.COMPLETE)).toBe(true);
    expect(listed(SEASON_STATUS.REGULAR_SEASON, DRAFT_STATUS.COMPLETE)).toBe(true);
    expect(listed(SEASON_STATUS.PLAYOFFS, DRAFT_STATUS.COMPLETE)).toBe(true);
    expect(listed(SEASON_STATUS.COMPLETE, DRAFT_STATUS.COMPLETE)).toBe(false);
  });

  // During the live auction these three open onto "opens after the draft"
  // screens, so the menus wait for the whole auction, not just the phase.
  it("offers Schedule, Fantasy and Pick'em only once the auction is complete", () => {
    const locked = ["/schedule", "/fantasy", "/pickem"];
    // A manager who entered keeps Fantasy after the lock, so this holds for
    // anyone who could be offered it.
    const entrant = { fantasyEntered: true };
    for (const draftStatus of [
      null,
      DRAFT_STATUS.NOT_STARTED,
      DRAFT_STATUS.IN_PROGRESS,
      DRAFT_STATUS.PAUSED,
    ]) {
      const listed = everyHref(
        state(SEASON_STATUS.DRAFT, draftStatus, entrant),
      );
      for (const href of locked) expect(listed, href).not.toContain(href);
    }
    const drafted = everyHref(
      state(SEASON_STATUS.DRAFT, DRAFT_STATUS.COMPLETE),
    );
    for (const href of locked) expect(drafted).toContain(href);
    for (const phase of RESULTS_PHASES) {
      const listed = everyHref(state(phase, null, entrant));
      for (const href of locked) expect(listed, href).toContain(href);
    }
    for (const phase of [null, SEASON_STATUS.SIGNUPS]) {
      const listed = everyHref(state(phase, DRAFT_STATUS.COMPLETE, entrant));
      for (const href of locked) expect(listed, href).not.toContain(href);
    }
  });

  it("keeps Scrims and the evergreen pages listed in every phase", () => {
    for (const s of allStates()) {
      const listed = everyHref(s);
      for (const href of [
        "/",
        "/inhouse",
        "/scrims",
        "/news",
        "/how-it-works",
      ]) {
        expect(listed, href).toContain(href);
      }
      expect(searchHrefs(s)).toContain("/rules");
    }
  });

  // Between seasons (a cancelled season, or reactivating an old one) there
  // is no player pool and /players only says so. A finished season rests in
  // Complete, where the pool is still listed.
  it("lists Players whenever a season is active, and not between seasons", () => {
    for (const s of allStates()) {
      expect(everyHref(s).includes("/players"), String(s.phase)).toBe(
        s.phase !== null,
      );
    }
  });

  // A league with no games yet (a new region) used to offer a Record book,
  // Compare players and a Hall of Fame that each opened onto an empty page.
  it("offers the statistics pages once a game is on record and the Hall of Fame once a champion is", () => {
    for (const s of allStates()) {
      const listed = searchHrefs(s);
      const results = RESULTS_PHASES.includes(s.phase);
      for (const href of ["/records", "/players/compare"]) {
        expect(listed.includes(href), href).toBe(s.hasGames);
      }
      for (const href of ["/leaders", "/meta"]) {
        expect(listed.includes(href), href).toBe(s.hasGames && results);
      }
      expect(listed.includes("/hall-of-fame")).toBe(s.hasChampion);
    }
    // The menus' one Stats entry opens the first board with something on it.
    const stats = (s: NavState) =>
      exploreNav(s).flatMap((g) => g.links).find((l) => l.label === "Stats")?.href;
    for (const s of allStates()) {
      expect(stats(s)).toBe(
        !s.hasGames ? undefined : seasonStatsListed(s) ? "/leaders" : "/records",
      );
    }
  });

  // The statistics tab bar links Leaders and Hero meta too; a surface with
  // its own rule promoted boards the menus had hidden (the tab bar during a
  // new season's signups). Home's Leaders and Hero meta tiles, which only
  // repeated the menus, are gone; its one Leaders link is the weekly honors
  // line, which needs official honors and so a game on record.
  it("lists Leaders and Hero meta by one shared rule on every surface", () => {
    for (const s of allStates()) {
      expect(exploreHrefs(s).includes("/leaders")).toBe(seasonStatsListed(s));
    }
    const root = path.resolve(__dirname, "..");
    const statsNav = readFileSync(path.join(root, "components/stats-nav.tsx"), "utf8");
    expect(statsNav).toMatch(/seasonStatsListed\(\{ phase: season\?\.status \?\? null, hasGames \}\)/);
    const home = homePageSource();
    expect(home).not.toMatch(/<SideGameLink\s+href="\/(leaders|meta)"/);
    expect(home).not.toMatch(/href="\/meta"/);
  });

  it("offers Fantasy while picks are open, then only to managers who entered", () => {
    for (const s of allStates()) {
      const listed = exploreHrefs(s).includes("/fantasy");
      expect(listed).toBe(fantasyListed(s));
      if (s.fantasyEntered) continue;
      expect(listed).toBe(fantasyPickWindowOpen(s));
    }
    // Picks open from the completed auction until the first game locks them.
    const window = [
      state(SEASON_STATUS.DRAFT, DRAFT_STATUS.COMPLETE),
      state(SEASON_STATUS.REGULAR_SEASON),
      state(SEASON_STATUS.PLAYOFFS),
    ];
    for (const s of window) {
      expect(fantasyPickWindowOpen(s)).toBe(true);
      expect(fantasyPickWindowOpen({ ...s, fantasyLocked: true })).toBe(false);
    }
    // After the lock, and once the season is complete, only entrants.
    for (const phase of RESULTS_PHASES) {
      const locked = state(phase, null, { fantasyLocked: true });
      expect(fantasyListed(locked)).toBe(false);
      expect(fantasyListed({ ...locked, fantasyEntered: true })).toBe(true);
    }
    expect(fantasyListed(state(SEASON_STATUS.COMPLETE))).toBe(false);
    // Entering never unlocks it before the auction is over.
    expect(
      fantasyListed(
        state(SEASON_STATUS.DRAFT, DRAFT_STATUS.IN_PROGRESS, {
          fantasyEntered: true,
        }),
      ),
    ).toBe(false);
  });

  it("follows the season's own chapters in the primary row", () => {
    expect(hrefs(seasonNav(state(null)))).toEqual(["/", "/inhouse"]);
    expect(hrefs(seasonNav(state(SEASON_STATUS.SIGNUPS)))).toEqual([
      "/",
      "/players",
      "/inhouse",
    ]);
    expect(
      hrefs(seasonNav(state(SEASON_STATUS.DRAFT, DRAFT_STATUS.IN_PROGRESS))),
    ).toEqual(["/", "/players", "/inhouse", "/teams", "/draft"]);
    expect(
      hrefs(seasonNav(state(SEASON_STATUS.DRAFT, DRAFT_STATUS.COMPLETE))),
    ).toEqual(["/", "/players", "/inhouse", "/teams", "/draft", "/schedule"]);
    expect(hrefs(seasonNav(state(SEASON_STATUS.PLAYOFFS)))).toEqual([
      "/",
      "/players",
      "/inhouse",
      "/teams",
      "/schedule",
    ]);
    expect(hrefs(seasonNav(state(SEASON_STATUS.COMPLETE)))).toEqual([
      "/",
      "/players",
      "/inhouse",
      "/teams",
      "/schedule",
      "/recap",
    ]);
  });

  it("links a finished season's recap to that season's own page", () => {
    const complete = { ...state(SEASON_STATUS.COMPLETE), seasonId: "s9" };
    expect(seasonNav(complete).at(-1)).toEqual({
      href: "/seasons/s9",
      label: "Season recap",
    });
    // Before the final the season page only repeats Leaders and the bracket.
    expect(
      hrefs(seasonNav({ ...state(SEASON_STATUS.PLAYOFFS), seasonId: "s9" })),
    ).not.toContain("/seasons/s9");
  });

  // Draft night during signups (draftNightSoon): the waiting room is linked
  // before Start, in the primary row and in the phone tab bar's focus slot.
  it("links the draft room on draft night before the auction starts", () => {
    const soon = { ...state(SEASON_STATUS.SIGNUPS), draftRoomSoon: true };
    expect(hrefs(seasonNav(soon))).toEqual([
      "/",
      "/players",
      "/inhouse",
      "/draft",
    ]);
    expect(hrefs(phoneDock(seasonNav(soon), null).tabs)).toEqual([
      "/",
      "/draft",
      "/inhouse",
      "/players",
    ]);
    // Only during signups; the DRAFT phase lists the room anyway.
    for (const phase of [null, SEASON_STATUS.REGULAR_SEASON]) {
      expect(
        hrefs(seasonNav({ ...state(phase), draftRoomSoon: true })),
      ).not.toContain("/draft");
    }
  });

  it("puts My Team beside Teams, including a captain's team before the draft", () => {
    expect(
      seasonNav(state(SEASON_STATUS.REGULAR_SEASON), "team-1").slice(3, 5),
    ).toEqual([
      { href: "/teams", label: "Teams" },
      { href: "/teams/team-1", label: "My Team" },
    ]);
    expect(hrefs(seasonNav(state(SEASON_STATUS.SIGNUPS), "team-1"))).toEqual([
      "/",
      "/players",
      "/inhouse",
      "/teams/team-1",
    ]);
    expect(hrefs(seasonNav(state(SEASON_STATUS.PLAYOFFS)))).not.toContain(
      "/teams/team-1",
    );
  });

  it("puts Captains right after My Team, for a sitting captain only", () => {
    expect(
      seasonNav(state(SEASON_STATUS.REGULAR_SEASON), "team-1", true).slice(3, 6),
    ).toEqual([
      { href: "/teams", label: "Teams" },
      { href: "/teams/team-1", label: "My Team" },
      { href: "/captains", label: "Captains" },
    ]);
    // Before the draft there is no Teams page, and still a captain's team.
    expect(hrefs(seasonNav(state(SEASON_STATUS.SIGNUPS), "team-1", true))).toEqual([
      "/",
      "/players",
      "/inhouse",
      "/teams/team-1",
      "/captains",
    ]);
    expect(
      hrefs(seasonNav(state(SEASON_STATUS.REGULAR_SEASON), "team-1")),
    ).not.toContain("/captains");
  });

  it("lists statistics from the regular season and history once it exists", () => {
    for (const phase of [null, SEASON_STATUS.SIGNUPS, SEASON_STATUS.DRAFT]) {
      const listed = searchHrefs(state(phase, DRAFT_STATUS.COMPLETE, FULL));
      expect(listed).not.toContain("/leaders");
      expect(listed).not.toContain("/meta");
    }
    expect(
      searchHrefs(state(SEASON_STATUS.REGULAR_SEASON, null, FULL)),
    ).toEqual(expect.arrayContaining(["/leaders", "/meta"]));
    expect(exploreHrefs(state(SEASON_STATUS.SIGNUPS))).not.toContain(
      "/seasons",
    );
    expect(
      exploreHrefs(state(SEASON_STATUS.SIGNUPS, null, { hasHistory: true })),
    ).toContain("/seasons");
  });
});

describe("footer", () => {
  it("keeps a few essentials, never a page the menus don't also offer", () => {
    for (const s of allStates()) {
      const links = hrefs(footerNav(s));
      expect(links.length).toBeLessThanOrEqual(5);
      for (const href of links) expect(everyHref(s)).toContain(href);
    }
    expect(hrefs(footerNav(state(SEASON_STATUS.SIGNUPS)))).toEqual([
      "/inhouse",
      "/scrims",
      "/news",
      "/how-it-works",
    ]);
    expect(
      footerNav(
        state(SEASON_STATUS.REGULAR_SEASON, null, { hasHistory: true }),
      ).map((link) => link.label),
    ).toEqual([
      "Inhouse",
      "Scrims",
      "League news",
      "Seasons & champions",
      "How it works & rules",
    ]);
  });

  // Tim keeps the inhouse queue and scrims promoted: slimming the footer
  // must not drop their links in any phase.
  it("links Inhouse and Scrims in every phase", () => {
    for (const s of allStates()) {
      expect(hrefs(footerNav(s))).toEqual(
        expect.arrayContaining(["/inhouse", "/scrims"]),
      );
    }
  });
});

describe("404 page's way out", () => {
  // It always offered Schedule, which says "Schedule opens after the draft"
  // during signups and between seasons, where the menus hide it.
  it("offers the Schedule only while the menus list it", () => {
    for (const phase of PHASES) {
      for (const draftStatus of DRAFTS) {
        const listed = hrefs(seasonNav(state(phase, draftStatus))).includes(
          "/schedule",
        );
        expect(notFoundLink({ phase, draftStatus })).toEqual(
          listed
            ? { href: "/schedule", label: "Schedule" }
            : { href: "/how-it-works", label: "How it works & rules" },
        );
      }
    }
    expect(notFoundLink({ phase: SEASON_STATUS.SIGNUPS, draftStatus: null }))
      .toEqual({ href: "/how-it-works", label: "How it works & rules" });
    expect(
      notFoundLink({ phase: SEASON_STATUS.REGULAR_SEASON, draftStatus: null })
        .href,
    ).toBe("/schedule");
  });
});

describe("header status chip", () => {
  it("links a running auction and a series in progress from every page", () => {
    expect(
      headerStatus({
        phase: SEASON_STATUS.DRAFT,
        draftStatus: DRAFT_STATUS.IN_PROGRESS,
        seriesLive: false,
      }),
    ).toEqual({ label: "Draft live", href: "/draft", live: true });
    expect(
      headerStatus({
        phase: SEASON_STATUS.REGULAR_SEASON,
        draftStatus: null,
        seriesLive: true,
      }),
    ).toEqual({ label: "Series live", href: "/schedule#this-week", live: true });
    expect(
      headerStatus({
        phase: SEASON_STATUS.PLAYOFFS,
        draftStatus: null,
        seriesLive: true,
      }),
    ).toEqual({ label: "Series live", href: "/schedule", live: true });
  });

  it("otherwise names the phase with the shared label and links Home", () => {
    for (const phase of PHASES) {
      for (const draftStatus of DRAFTS) {
        const status = headerStatus({ phase, draftStatus, seriesLive: false });
        if (phase === null) {
          expect(status).toBeNull();
          continue;
        }
        if (
          phase === SEASON_STATUS.DRAFT &&
          draftStatus === DRAFT_STATUS.IN_PROGRESS
        ) {
          continue;
        }
        expect(status).toEqual({
          label: seasonPhaseLabel(phase, draftStatus),
          href: "/",
          live: false,
        });
      }
    }
  });

  it("only reports a live series while matches can be played", () => {
    for (const phase of [
      SEASON_STATUS.SIGNUPS,
      SEASON_STATUS.DRAFT,
      SEASON_STATUS.COMPLETE,
    ]) {
      expect(
        headerStatus({ phase, draftStatus: null, seriesLive: true })?.live,
      ).toBe(false);
    }
    expect(
      headerStatus({ phase: null, draftStatus: null, seriesLive: true }),
    ).toBeNull();
  });
});

describe("join button during signups", () => {
  const signups = {
    phase: SEASON_STATUS.SIGNUPS,
    seasonName: "Season 7",
    signedIn: true,
    registrationStatus: null,
    onRoster: false,
  };

  it("sends a viewer who hasn't joined to the signup form, through sign-in if needed", () => {
    expect(joinSeasonCta(signups)).toEqual({
      href: "/me",
      label: "Join Season 7",
    });
    expect(
      joinSeasonCta({ ...signups, signedIn: false }),
    ).toEqual({ href: "/login?next=/me", label: "Join Season 7" });
    // A player who withdrew can sign up again.
    expect(
      joinSeasonCta({
        ...signups,
        registrationStatus: REGISTRATION_STATUS.WITHDRAWN,
      }),
    ).not.toBeNull();
  });

  it("stays away from players who joined, were removed, or are on a roster", () => {
    for (const registrationStatus of [
      REGISTRATION_STATUS.ACTIVE,
      REGISTRATION_STATUS.REMOVED,
    ]) {
      expect(joinSeasonCta({ ...signups, registrationStatus })).toBeNull();
    }
    expect(joinSeasonCta({ ...signups, onRoster: true })).toBeNull();
  });

  it("only runs during signups", () => {
    for (const phase of PHASES) {
      if (phase === SEASON_STATUS.SIGNUPS) continue;
      expect(joinSeasonCta({ ...signups, phase })).toBeNull();
      expect(joinSeasonCta({ ...signups, phase, signedIn: false })).toBeNull();
    }
  });

  it("falls back to a short label for a long season name", () => {
    expect(
      joinSeasonCta({ ...signups, seasonName: "Winter Championship 2027" })
        ?.label,
    ).toBe("Join the season");
  });
});

describe("phone tab bar and its sheet", () => {
  it("never lists a page both as a tab and in the sheet, and drops none", () => {
    for (const s of allStates()) {
      for (const myTeamId of [null, "team-1"]) {
        const items = seasonNav(s, myTeamId);
        const { tabs, sheet } = phoneDock(
          items,
          myTeamId ? `/teams/${myTeamId}` : null,
        );
        expect(tabs.length).toBeLessThanOrEqual(4);
        expect(tabs[0]).toMatchObject({ href: "/", label: "Home" });
        const tabHrefs = hrefs(tabs);
        expect(new Set(tabHrefs).size).toBe(tabHrefs.length);
        for (const href of hrefs(sheet)) {
          expect(tabHrefs, href).not.toContain(href);
        }
        expect([...tabHrefs, ...hrefs(sheet)].sort()).toEqual(
          hrefs(items).sort(),
        );
      }
    }
  });

  it("puts Join in the Players slot during signups and keeps Inhouse a tab", () => {
    const signups = seasonNav(state(SEASON_STATUS.SIGNUPS));
    for (const join of [
      { href: "/me", label: "Join Season 7" },
      { href: "/login?next=/me", label: "Join Season 7" },
    ]) {
      const { tabs, sheet } = phoneDock(signups, null, join);
      expect(tabs).toEqual([
        { href: "/", label: "Home", icon: "home" },
        { href: "/inhouse", label: "Inhouse", icon: "inhouse" },
        {
          href: join.href,
          label: "Join",
          ariaLabel: "Join Season 7",
          icon: "join",
        },
      ]);
      expect(hrefs(sheet)).toEqual(["/players"]);
    }
  });

  // The inhouse queue is never de-promoted: a phone reaches it in one tap in
  // every phase, Join or not. It sat in the sheet from the draft to the final.
  it("keeps Inhouse a tab in every phase", () => {
    const join = { href: "/me", label: "Join Season 7" };
    for (const s of allStates()) {
      const items = seasonNav(s);
      for (const cta of [null, join]) {
        expect(hrefs(phoneDock(items, null, cta).tabs)).toContain("/inhouse");
      }
    }
  });

  it("leaves the team slot empty between seasons rather than list no pool", () => {
    const between = phoneDock(seasonNav(state(null, null, FULL)), null);
    expect(hrefs(between.tabs)).toEqual(["/", "/inhouse"]);
    expect(between.sheet).toEqual([]);
  });

  it("keeps the season's current focus and the viewer's team one tap away", () => {
    const signups = seasonNav(state(SEASON_STATUS.SIGNUPS));
    expect(hrefs(phoneDock(signups, null).tabs)).toEqual([
      "/",
      "/inhouse",
      "/players",
    ]);
    expect(phoneDock(signups, null).sheet).toEqual([]);

    const live = seasonNav(
      state(SEASON_STATUS.DRAFT, DRAFT_STATUS.IN_PROGRESS),
    );
    expect(hrefs(phoneDock(live, null).tabs)).toEqual([
      "/",
      "/draft",
      "/inhouse",
      "/teams",
    ]);
    expect(hrefs(phoneDock(live, null).sheet)).toEqual(["/players"]);

    const regular = seasonNav(state(SEASON_STATUS.REGULAR_SEASON), "team-1");
    const dock = phoneDock(regular, "/teams/team-1");
    expect(dock.tabs.map((tab) => tab.label)).toEqual([
      "Home",
      "Schedule",
      "Inhouse",
      "My Team",
    ]);
    expect(dock.sheet.map((link) => link.label)).toEqual([
      "Players",
      "Teams",
    ]);
  });

  it("gives a captain's team tab to Captains and moves My Team to the sheet", () => {
    const captain = seasonNav(
      state(SEASON_STATUS.REGULAR_SEASON),
      "team-1",
      true,
    );
    const dock = phoneDock(captain, "/teams/team-1");
    expect(dock.tabs.at(-1)).toEqual({
      href: "/captains",
      label: "Captains",
      icon: "team",
    });
    expect(hrefs(dock.sheet)).toContain("/teams/team-1");
    expect(hrefs(dock.sheet)).not.toContain("/captains");
    // During signups a captain who hasn't joined still sees Join there.
    const join = { href: "/me", label: "Join Season 3" };
    const signups = seasonNav(state(SEASON_STATUS.SIGNUPS), "team-1", true);
    expect(phoneDock(signups, "/teams/team-1", join).tabs.at(-1)?.label).toBe(
      "Join",
    );
  });
});

describe("navigation surfaces", () => {
  const source = (file: string) =>
    readFileSync(path.resolve(process.cwd(), file), "utf8");
  const header = source("src/components/site-header.tsx");
  const footer = source("src/components/site-footer.tsx");

  // The header and footer used to keep their own page lists and phase-label
  // maps, and drifted into different names for the same page. They must read
  // both from the shared modules, never re-declare them.
  it("builds the header and footer from the shared list, the phase said once", () => {
    for (const [name, file] of [
      ["header", header],
      ["footer", footer],
    ] as const) {
      expect(file, name).toContain('from "@/lib/site-nav"');
      expect(file, name).not.toMatch(/\blabel:\s*["'`]/);
      expect(file, name).not.toMatch(/PHASE_LABEL|PHASE_TONE/);
    }
    expect(header).toContain("seasonNav(");
    expect(header).toContain("exploreNav(");
    // The header's chip takes its phase name from headerStatus, which uses
    // seasonPhaseLabel (pinned above). It names the season on every page, so
    // the footer does not.
    expect(header).toContain("headerStatus(");
    expect(footer).not.toMatch(/seasonName|seasonPhaseLabel/);
    expect(footer).toContain("footerNav(");
    // The footer is no second site map.
    expect(footer).not.toContain("seasonNav(");
    expect(footer).not.toContain("exploreNav(");
  });

  // The current season's page and its /seasons card said "In season" and
  // "Drafting" under a header chip reading "Regular season" and "Draft
  // setup". The archive labels are for archived seasons only.
  it("names the current season's phase in the header chip's words", () => {
    expect(source("src/app/seasons/[id]/page.tsx")).toContain(
      "seasonPhaseLabel(season.status, draftStatus)",
    );
    expect(source("src/app/seasons/page.tsx")).toContain(
      "seasonPhaseLabel(s.status, s.draft?.status)",
    );
  });

  // Home's Fantasy tile used to be shown to everyone all season ("Rosters
  // locked — standings") after the menus stopped listing it.
  it("promotes Fantasy on Home by the menus' rule", () => {
    const home = homePageSource();
    expect(home).toContain("const showFantasy = fantasyListed({");
    expect(home).toMatch(
      /\{showFantasy \? \(\s*<SideGameLink\s+href="\/fantasy"/,
    );
    expect(home.match(/href="\/fantasy"/g)).toHaveLength(1);
  });

  // Home's side-game tiles offer only what is live: Pick'em used to sit there
  // all season as "See the oracle board" with nothing to pick.
  it("offers Pick'em on Home only while a fixture is open for picks", () => {
    const home = homePageSource();
    expect(home).toMatch(
      /\{pickemOpen > 0 \? \(\s*<SideGameLink\s+href="\/pickem"/,
    );
    expect(home.match(/href="\/pickem"/g)).toHaveLength(1);
  });

  // Phones had a ☰ menu, the tab bar's sheet and the footer listing the same
  // pages. The tab bar's sheet is now the only phone menu.
  it("gives phones one menu, built from the tab bar's leftovers", () => {
    expect(header).toContain("phoneDock(");
    expect(header).not.toContain("Open menu");
    expect(header).not.toContain('id="mobile-nav"');
  });
});

// With no active season the menus hide Players (its pool is empty), so the
// profile's "← All players" back link must hide too, or every offseason
// profile links prominently to a page the navigation deliberately leaves out.
describe("links to the player pool", () => {
  it("the profile back link follows the Players menu entry", () => {
    const read = (p: string) =>
      readFileSync(path.join(__dirname, "..", "..", p), "utf8");
    // profile-header.test.ts checks the rendered links for both profile types.
    const page = read("src/app/players/[id]/page.tsx");
    expect(page.match(/poolListed=\{!!season\}/g)?.length ?? 0).toBe(2);
    // The same condition as the menu entry: an active season exists.
    expect(everyHref(state(null)).includes("/players")).toBe(false);
    expect(everyHref(state(SEASON_STATUS.SIGNUPS)).includes("/players")).toBe(
      true,
    );
  });
});
