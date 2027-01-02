// The site's navigation, defined ONCE.
//
// Every surface that lists pages builds its list from this file: the desktop
// header row, the More dropdown, the phone tab bar and its one menu sheet,
// and the footer. Before this, the header
// and footer each kept their own lists, so the same page had up to three names
// ("Meta"/"Hero meta", "News"/"League news", "Features"/"Feature tour",
// "History"/"Past seasons"/"Seasons & champions") and two different groupings, and
// the schedule was renamed by phase ("Playoffs", "Season results", "Matches").
// A page now has one label, one group and one visibility rule, here.
//
// Pure on purpose (no React, no Prisma): the client header, the server footer
// and the unit tests all import it.

import { LEAGUE_CONFIG } from "./league-config";
import { ADMIN_TABS } from "./admin-tabs";
import { MOD_TABS } from "./mod-tabs";
import { MY_TEAM_HREF } from "./captains";
import { DRAFT_STATUS, REGISTRATION_STATUS, SEASON_STATUS } from "./constants";
import { draftPhasePresentation, seasonPhaseLabel } from "./season-copy";

/**
 * `season` pages are the league's own chapter and sit in the primary row (the
 * desktop header, the phone tab bar and the top of its sheet). The other
 * two are the More menu's groups, in this order everywhere.
 */
export type NavGroup = "season" | "play" | "league";

type ExploreGroup = Exclude<NavGroup, "season">;

const EXPLORE_GROUPS: readonly ExploreGroup[] = ["play", "league"];

const EXPLORE_GROUP_LABEL: Record<ExploreGroup, string> = {
  play: "Play",
  league: "League",
};

/**
 * What the league has on record, and the viewer's own stake in it. A page is
 * only offered once it has something to show: a league with no games yet (a
 * new region, or the first weeks of a new league) used to list a Record book,
 * Compare players and Hall of Fame that each opened onto an empty page.
 */
export type NavContent = {
  /** Personal Dota streams are available in any phase with Twitch configured. */
  playerStreams?: boolean;
  /** At least one archived season exists. */
  hasHistory: boolean;
  /** A league game has been imported, in any season. */
  hasGames: boolean;
  /** Some season has crowned a champion. */
  hasChampion: boolean;
  /** An approved highlight clip exists, in any season. */
  hasClips: boolean;
};

/** What decides which pages a visitor is offered right now. */
export type NavState = NavContent & {
  /** The active season's status; null in the offseason. */
  phase: string | null;
  /** The active season's auction status. Only read during DRAFT. */
  draftStatus: string | null;
  /**
   * Draft night is close and the auction hasn't started (draftNightSoon,
   * SIGNUPS only): the draft room is linked before Start, so people are in
   * the room when the auction goes live.
   */
  draftRoomSoon?: boolean;
  /** The active season's id: a finished season's menus link its own page. */
  seasonId?: string | null;
};

export type NavLink = { href: string; label: string };

type NavPage = NavLink & {
  group: NavGroup;
  visible: (state: NavState) => boolean;
  /** The address when it depends on the state; `href` is the fallback. */
  resolveHref?: (state: NavState) => string;
  /** Also linked from the footer, which is no second site map. */
  footer?: true;
  /**
   * `search`: a page the menus reach through another entry (a tab of Stats,
   * the Rules tab, TV in the top bar). League search still finds it by name.
   * `menu`: the entry that stands for those tabs, which search lists instead.
   */
  only?: "search" | "menu";
};

function linkFor(page: NavPage, state: NavState): NavLink {
  return { href: page.resolveHref?.(state) ?? page.href, label: page.label };
}

const always = () => true;

// A season is active (null is the league between seasons: a cancelled
// season, or an admin reactivating an old one; a finished season rests in
// Complete instead).
const seasonActive = ({ phase }: Pick<NavState, "phase">) => phase !== null;

export const teamsExist = ({ phase }: Pick<NavState, "phase">) =>
  phase === SEASON_STATUS.DRAFT ||
  phase === SEASON_STATUS.REGULAR_SEASON ||
  phase === SEASON_STATUS.PLAYOFFS ||
  phase === SEASON_STATUS.COMPLETE;

// Schedule, Fantasy and Pick'em have nothing to show until the auction has
// sold every roster: before that they open onto "opens after the draft"
// screens (Fantasy narrows this further, below). A completed auction can
// publish fixtures before the admin moves the season on, which is why this
// reads the auction and not only the phase: DRAFT alone is not enough, since
// the auction can still be waiting, live or paused inside it.
const afterAuction = ({
  phase,
  draftStatus,
}: Pick<NavState, "phase" | "draftStatus">) =>
  (phase === SEASON_STATUS.DRAFT && draftStatus === DRAFT_STATUS.COMPLETE) ||
  phase === SEASON_STATUS.REGULAR_SEASON ||
  phase === SEASON_STATUS.PLAYOFFS ||
  phase === SEASON_STATUS.COMPLETE;

// Standin cover is booked from the completed auction to the last match
// (postAuctionWorkOpen): a finished season has nothing left to cover.
const standinsOpen = (state: Pick<NavState, "phase" | "draftStatus">) =>
  afterAuction(state) && state.phase !== SEASON_STATUS.COMPLETE;

const resultsPhase = ({ phase }: Pick<NavState, "phase">) =>
  phase === SEASON_STATUS.REGULAR_SEASON ||
  phase === SEASON_STATUS.PLAYOFFS ||
  phase === SEASON_STATUS.COMPLETE;

// The statistics pages fill from imported games; until the league has one,
// each opens onto "No stats yet".
const gamesOnRecord = ({ hasGames }: NavState) => hasGames;

/**
 * Leaders and Hero meta show the active season, so they also wait for it to
 * reach the regular season (they have a switcher for past seasons). The menus'
 * Stats entry, the statistics tab bar and Home's links use this one rule, so
 * no surface promotes a board another hides.
 */
export function seasonStatsListed(
  state: Pick<NavState, "phase" | "hasGames">,
): boolean {
  return resultsPhase(state) && state.hasGames;
}

type FantasyNavState = Pick<NavState, "phase" | "draftStatus"> & {
  /** The season's fantasy rosters are locked: its first game is in. */
  fantasyLocked: boolean;
  /** The viewer has a fantasy roster in the season. */
  fantasyEntered: boolean;
};

/**
 * Fantasy's pick window: from the completed auction (it picks from the
 * drafted rosters) until rosters lock at the season's first imported game.
 * A completed season is read-only.
 */
function fantasyPickWindowOpen(state: FantasyNavState): boolean {
  return (
    afterAuction(state) &&
    state.phase !== SEASON_STATUS.COMPLETE &&
    !state.fantasyLocked
  );
}

/**
 * Home's Fantasy tile: while picks are open, and after the lock only for the
 * managers who entered, who have standings to follow. The menus' one Side
 * games entry lists both games all season (2026-12-28).
 */
export function fantasyListed(state: FantasyNavState): boolean {
  if (fantasyPickWindowOpen(state)) return true;
  return afterAuction(state) && state.fantasyEntered;
}

/**
 * Every page any menu can list, in display order within its group. Pages that
 * are not listed right now stay reachable by their address.
 */
const NAV_PAGES: readonly NavPage[] = [
  { href: "/", label: "Home", group: "season", visible: always },
  {
    href: "/draft",
    label: "Draft",
    group: "season",
    visible: ({ phase, draftRoomSoon }) =>
      phase === SEASON_STATUS.DRAFT ||
      (phase === SEASON_STATUS.SIGNUPS && draftRoomSoon === true),
  },
  // ONE name in every phase. The page's own heading still says "Playoffs"
  // or names the champion; the link is how people find it, and a link that
  // changes its name with the phase reads as a different page.
  { href: "/schedule", label: "Schedule", group: "season", visible: afterAuction },
  // Inhouse is a standalone pick-up mode: available season or not.
  {
    href: "/inhouse",
    label: "Inhouse",
    group: "season",
    visible: always,
    footer: true,
  },
  { href: "/teams", label: "Teams", group: "season", visible: teamsExist },
  // The active season's player pool. With no active season the page only
  // says there is no pool, so the menus leave it out; its address still works.
  { href: "/players", label: "Players", group: "season", visible: seasonActive },
  // One entry for the statistics pages' tab bar (stats-nav.tsx). It sits in the
  // primary row: Leaders is its first tab; between a new season's signups and its first week only the
  // all-time boards have anything to show.
  {
    href: "/leaders",
    label: "Stats",
    group: "season",
    only: "menu",
    visible: gamesOnRecord,
    resolveHref: (state) => (seasonStatsListed(state) ? "/leaders" : "/records"),
  },
  // A finished season's recap (champion, bracket, stat strip and awards) is
  // that season's own page; /recap only redirects there. Before the final
  // the page only repeats Leaders and the bracket.
  {
    href: "/recap",
    label: "Season recap",
    group: "season",
    visible: ({ phase }) => phase === SEASON_STATUS.COMPLETE,
    resolveHref: ({ seasonId }) =>
      seasonId ? `/seasons/${seasonId}` : "/recap",
  },
  // Scrims are listed in every phase: the archive stays useful between
  // seasons.
  {
    href: "/scrims",
    label: "Scrims",
    group: "play",
    visible: always,
    footer: true,
  },
  // Games that need a standin, and the "I can play" that puts a standin on a
  // captain's list. Listed while cover can be booked: once the auction has
  // sold the rosters, until the season is over.
  { href: "/standins", label: "Standins", group: "play", visible: standinsOpen },
  // One entry for the two side games, which share a page (side-games-bar.tsx).
  { href: "/pickem", label: "Side games", group: "play", only: "menu", visible: afterAuction },
  { href: "/pickem", label: "Pick'em", group: "play", only: "search", visible: afterAuction },
  { href: "/fantasy", label: "Fantasy", group: "play", only: "search", visible: afterAuction },
  { href: "/leaders", label: "Leaders", group: "league", only: "search", visible: seasonStatsListed },
  { href: "/meta", label: "Hero meta", group: "league", only: "search", visible: seasonStatsListed },
  { href: "/records", label: "Record book", group: "league", only: "search", visible: gamesOnRecord },
  // Champion history is what makes it a hall of fame; until a season has
  // one, its boards are empty or repeat Leaders.
  { href: "/hall-of-fame", label: "Hall of Fame", group: "league", only: "search",
    visible: ({ hasChampion }) => hasChampion },
  { href: "/players/compare", label: "Compare players", group: "league", only: "search", visible: gamesOnRecord },
  // The top bar always links TV, at every width, so the menus don't repeat it.
  {
    href: "/watch",
    label: `${LEAGUE_CONFIG.name} TV`,
    group: "league",
    only: "search",
    visible: ({ phase, playerStreams }) =>
      !!playerStreams || phase === SEASON_STATUS.REGULAR_SEASON || phase === SEASON_STATUS.PLAYOFFS,
  },
  // Clips are a tab of TV. An empty gallery is only a dead end.
  { href: "/highlights", label: "Highlights", group: "league", only: "search", visible: (state) => state.hasClips },
  {
    href: "/news",
    label: "League news",
    group: "league",
    visible: always,
    footer: true,
  },
  {
    href: "/seasons",
    label: "Seasons & champions",
    group: "league",
    visible: ({ hasHistory }) => hasHistory,
    footer: true,
  },
  {
    href: "/how-it-works",
    label: "How it works & rules",
    group: "league",
    visible: always,
    footer: true,
  },
  // The second tab of How it works: series lengths, standings, forfeits and
  // standins, built from the settings the site enforces (league-rules.ts).
  { href: "/rules", label: "Rules", group: "league", only: "search", visible: always },
];

/**
 * The primary row: the season's own pages that are useful right now. The
 * viewer's own team ("My Team") comes right after Home whenever they are on a
 * roster, including a captain whose team exists before the draft: the page
 * they run it from while the season is on (`myTeamOpen`), the public team
 * page once it is over.
 */
export function seasonNav(
  state: NavState,
  myTeamId: string | null = null,
  teamOpen = false,
): NavLink[] {
  const links: NavLink[] = [];
  for (const page of NAV_PAGES) {
    if (page.group !== "season" || page.only === "search") continue;
    if (page.visible(state)) links.push(linkFor(page, state));
    // A player's own team comes first, right after Home.
    if (page.href === "/" && myTeamId) {
      links.push({
        href: teamOpen ? MY_TEAM_HREF : `/teams/${myTeamId}`,
        label: "My Team",
      });
    }
  }
  return links;
}

export type HeaderStatus = { label: string; href: string; live: boolean };

/**
 * The header's status chip: what is happening in the league right now.
 * While the auction runs it reads "Draft live" and opens the draft room;
 * while any series is being played it reads "Series live" and opens this
 * week's fixtures. Otherwise it names the phase and links Home. It used to
 * name the phase only, so nothing in the header said a draft or a match was
 * on. `null` in the offseason.
 */
export function headerStatus({
  phase,
  draftStatus,
  seriesLive,
}: {
  phase: string | null;
  draftStatus: string | null;
  /** A match in the active season is LIVE. */
  seriesLive: boolean;
}): HeaderStatus | null {
  if (!phase) return null;
  if (
    phase === SEASON_STATUS.DRAFT &&
    draftPhasePresentation(draftStatus).live
  ) {
    return { label: "Draft live", href: "/draft", live: true };
  }
  if (seriesLive && phase === SEASON_STATUS.REGULAR_SEASON) {
    return { label: "Series live", href: "/schedule#this-week", live: true };
  }
  // The playoff schedule leads with the bracket; it has no week anchor.
  if (seriesLive && phase === SEASON_STATUS.PLAYOFFS) {
    return { label: "Series live", href: "/schedule", live: true };
  }
  return {
    label: seasonPhaseLabel(phase, draftStatus),
    href: "/",
    live: false,
  };
}

/** A button that takes a visitor to the signup form. */
export type JoinCta = { href: string; label: string };

/**
 * During signups, the header and the phone tab bar offer "Join Season N" to
 * anyone who hasn't joined yet, on every page (only Home and Players had a
 * join button before). The rule is Home's: no active signup, not a signup an
 * admin removed, and not already on a roster. It goes where Home's button
 * goes: the signup form on /me, through sign-in when needed.
 */
export function joinSeasonCta({
  phase,
  seasonName,
  signedIn,
  registrationStatus,
  onRoster,
}: {
  phase: string | null;
  seasonName: string | null;
  signedIn: boolean;
  /** The viewer's signup in the active season; null when there is none. */
  registrationStatus: string | null;
  onRoster: boolean;
}): JoinCta | null {
  if (phase !== SEASON_STATUS.SIGNUPS || !seasonName || onRoster) return null;
  if (
    registrationStatus === REGISTRATION_STATUS.ACTIVE ||
    registrationStatus === REGISTRATION_STATUS.REMOVED
  ) {
    return null;
  }
  return {
    href: signedIn ? "/me" : "/login?next=/me",
    // Season names are admin-typed; a long one would crowd the header.
    label:
      seasonName.length <= 16 ? `Join ${seasonName}` : "Join the season",
  };
}

export type DockIconName = "home" | "matches" | "inhouse" | "team" | "join";

export type DockTab = NavLink & {
  icon: DockIconName;
  /** The full name when the tab's visible label is shortened. */
  ariaLabel?: string;
};

/**
 * The phone tab bar and its one menu sheet. The bar holds Home, the season's
 * current focus (the draft room or Schedule), Inhouse, and the viewer's team
 * or the player list, then a last slot that opens the sheet. The inhouse queue
 * is never de-promoted: a phone reaches it in one tap in every phase. During
 * signups it is the focus itself, so there is no fourth page; between seasons
 * there is no player list either. The sheet lists every OTHER primary page,
 * so no page is ever both a tab and a sheet entry; the More groups follow
 * it. Phones used to have a ☰ menu as well, which listed the same pages a
 * third time.
 *
 * During signups, a viewer who hasn't joined gets "Join" in the last page
 * slot, where Players would be, and Players moves to the sheet. From draft
 * night on (draftRoomSoon) the draft room joins the bar before Inhouse.
 */
export function phoneDock(
  items: NavLink[],
  myTeamHref: string | null,
  join: JoinCta | null = null,
): { tabs: DockTab[]; sheet: NavLink[] } {
  const has = (href: string) => items.some((item) => item.href === href);
  const pick = (href: string, icon: DockIconName): DockTab[] => {
    const item = items.find((link) => link.href === href);
    return item ? [{ ...item, icon }] : [];
  };
  const focusHref = has("/draft")
    ? "/draft"
    : has("/schedule")
      ? "/schedule"
      : "/inhouse";
  // My Team while the season runs; a finished season's team page after it.
  const teamHref = has(MY_TEAM_HREF)
    ? MY_TEAM_HREF
    : myTeamHref && has(myTeamHref)
      ? myTeamHref
      : has("/teams")
        ? "/teams"
        : "/players";
  const teamTab: DockTab[] = pick(teamHref, "team");
  const tabs: DockTab[] = [
    ...pick("/", "home"),
    ...pick(focusHref, focusHref === "/inhouse" ? "inhouse" : "matches"),
    ...(focusHref === "/inhouse" ? [] : pick("/inhouse", "inhouse")),
    ...(join
      ? [
          {
            href: join.href,
            label: "Join",
            ariaLabel: join.label,
            icon: "join" as const,
          },
        ]
      : teamTab),
  ];
  const inTabs = new Set(tabs.map((tab) => tab.href));
  return { tabs, sheet: items.filter((item) => !inTabs.has(item.href)) };
}

export type NavSection = { group: NavGroup; label: string; links: NavLink[] };

/** The More menu's groups (Play, League), skipping empty ones. */
export function exploreNav(state: NavState): NavSection[] {
  return navSections(state, "search");
}

/** The same groups for league search, which lists each tab by its own name. */
export function searchNav(state: NavState): NavSection[] {
  return navSections(state, "menu");
}

function navSections(state: NavState, leaveOut: "search" | "menu"): NavSection[] {
  return EXPLORE_GROUPS.map((group) => ({
    group,
    label: EXPLORE_GROUP_LABEL[group],
    links: NAV_PAGES.filter(
      (page) =>
        page.group === group && page.only !== leaveOut && page.visible(state),
    ).map((page) => linkFor(page, state)),
  })).filter((section) => section.links.length > 0);
}

const STATS_PATHS = ["/leaders", "/meta", "/records", "/hall-of-fame", "/players/compare"];

/** The pages a menu entry stands for, so it reads as current on each tab. */
export function menuEntryPaths(href: string): readonly string[] {
  if (href === "/leaders" || href === "/records") return STATS_PATHS;
  if (href === "/pickem") return ["/pickem", "/fantasy"];
  if (href === "/watch") return ["/watch", "/highlights", "/overlay"];
  if (href === "/how-it-works") return ["/how-it-works", "/rules"];
  return [href];
}

/** Search mirrors the current menus, including personal shortcuts and the
 * table inside Schedule. A hidden page never appears in the results. */
export function searchPages(
  items: NavLink[],
  sections: NavSection[],
  userId: string | null,
  join: JoinCta | null,
  { admin, moderator, loginHref, phase, streaming, activeTeam }: {
    admin?: boolean; moderator?: boolean; loginHref?: string | null; phase?: string | null;
    streaming?: boolean; activeTeam?: string | null;
  } = {},
): NavLink[] {
  // Search lists each statistics page by its own name, not the menus' Stats.
  const pages = items.filter((item) => item.label !== "Stats");
  if (streaming && sections.some(section => section.links.some(link => link.href === "/watch"))) {
    pages.push(
      { href: "/watch/casters", label: "Casters and channels" },
      { href: "/watch?tab=upcoming", label: "Upcoming broadcasts" },
      { href: "/watch/archive", label: "Replays" },
    );
    if (userId) pages.push({ href: "/watch/studio", label: "Stream a match" });
    pages.push({ href: "/overlay", label: "OBS graphics" });
  }
  if (items.some((item) => item.href === "/schedule")) {
    pages.push({ href: "/schedule#standings", label: "Standings" });
    // The switch on Schedule's Table and Bracket views.
    if (phase === SEASON_STATUS.REGULAR_SEASON || phase === SEASON_STATUS.PLAYOFFS) {
      pages.push({ href: "/schedule?whatif=1", label: "Playoff race: What if?" });
    }
    if (phase === SEASON_STATUS.REGULAR_SEASON) {
      pages.push({ href: "/schedule?whatif=1#sim-rooting", label: "Who should I root for?" });
    }
    if (items.some(item => item.href === "/teams")) {
      pages.push({ href: "/teams?compare=auto#compare-teams", label: "Compare teams" });
    }
  }
  if (items.some((item) => item.href === "/inhouse")) {
    pages.push(
      { href: "/inhouse#inhouse-ladder", label: "Inhouse ladder" },
      { href: "/inhouse#inhouse-1v1", label: "1v1 ladder" },
      { href: "/inhouse/history", label: "Inhouse history" },
      { href: "/inhouse/history/duels", label: "1v1 results" },
      { href: "/inhouse#play-later", label: "Play later" },
      { href: "/inhouse#opendota-setup", label: "Inhouse setup" },
    );
    if (userId) pages.push(
      { href: "/inhouse/history?mine=1", label: "My 5v5 games" },
      { href: "/inhouse/history/duels?mine=1", label: "My 1v1 duels" },
    );
  }
  if (items.some(item => item.href === "/teams" || item.href === "/draft")) {
    pages.push({ href: "/draft/practice", label: "Practice auction" });
  }
  if (userId) {
    pages.push({ href: "/me", label: join?.href === "/me" ? join.label : "Settings" });
    pages.push(
      { href: `/players/${userId}`, label: "My profile" },
      { href: "/me/following", label: "Following" },
      { href: "/me/notifications", label: "Alerts" },
      { href: "/me/notifications#settings", label: "Alert settings" },
      { href: "/me/availability", label: "My availability" },
      { href: "/me/coach", label: "My coach" },
    );
    if (streaming) pages.push(
      { href: "/me#profile-streaming", label: "Connect Twitch" },
      { href: "/watch/studio#studio-obs", label: "OBS overlay" },
    );
    if (activeTeam) {
      pages.push(
        { href: `/players/${userId}/career`, label: "My career" },
        { href: `/players/${userId}/rivals`, label: "My rivals" },
        { href: `/players/${userId}/wrapped`, label: "My season Wrapped" },
      );
      if (phase && phase !== SEASON_STATUS.COMPLETE) {
        pages.push({ href: `/teams/${activeTeam}/room`, label: "My team room" });
      }
    }
  }
  if (join && !pages.some((page) => page.href === join.href)) pages.push({ href: join.href, label: join.label });
  pages.push(...sections.flatMap((section) => section.links));
  if (!userId && loginHref && !pages.some((page) => page.href === loginHref)) {
    pages.push({ href: loginHref, label: "Sign in" });
  }
  if (userId && moderator) {
    pages.push(...MOD_TABS.map((tab) => ({ href: tab.path, label: `Moderator · ${tab.label}` })));
  }
  if (userId && admin) {
    pages.push(
      ...ADMIN_TABS.map((tab) => ({ href: tab.path, label: `Admin · ${tab.label}` })),
      { href: "/admin/activity", label: "Admin · Activity" },
      { href: "/admin/health", label: "Admin · League health" },
      { href: "/admin/data-quality", label: "Admin · Imported-game quality" },
    );
  }
  return pages;
}

/** A listed page's link, under the one name every menu uses. */
function pageLink(href: string): NavLink {
  const page = NAV_PAGES.find((candidate) => candidate.href === href);
  if (!page) throw new Error(`No navigation entry for ${href}`);
  return { href: page.href, label: page.label };
}

/**
 * The 404 page's second way out, after Home. An old Discord link to a
 * fixture or a team usually lands there, so it is the Schedule while the
 * menus list it; before the auction the Schedule only says it opens after
 * the draft, so it is How it works instead.
 */
export function notFoundLink(
  state: Pick<NavState, "phase" | "draftStatus">,
): NavLink {
  return pageLink(afterAuction(state) ? "/schedule" : "/how-it-works");
}

/**
 * The footer's few links. It used to repeat every page from the header and
 * Explore (up to 16 links, a second site map under every page); it now keeps
 * the two ways to play outside the season (Inhouse and Scrims), the league's
 * news, How it works and past seasons, all of which the menus list too.
 */
export function footerNav(state: NavState): NavLink[] {
  return NAV_PAGES.filter((page) => page.footer && page.visible(state)).map(
    (page) => linkFor(page, state),
  );
}
