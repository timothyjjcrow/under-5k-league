"use client";

import { MY_TEAM_HREF } from "@/lib/captains";
import { LEAGUE_CONFIG } from "@/lib/league-config";

import Link, { useLinkStatus } from "@/components/app-link";
import { usePathname, useRouter } from "next/navigation";
import { readingPath, SAVE_LIST_CONTEXT_EVENT } from "@/lib/navigation-context";
import { useEffect, useRef, useState } from "react";
import { LivePlayerRings, useTvListings } from "@/components/tv-listings";
import { WatchLink } from "@/components/watch-link";
import { tvPath, type TvListing } from "@/lib/tv-discovery";
import { Avatar, Badge } from "@/components/ui";
import { SiteResultsNotice, SiteSpoilerToggle } from "@/components/tv-spoilers";
import { NotificationBell } from "@/components/notification-bell";
import { PageJumps } from "@/components/page-jumps";
import { PageSymbol } from "@/components/page-symbol";
import { LeagueSearch, SearchTrigger } from "@/components/league-search";
import { MerchIcon, MerchShopLinks } from "@/components/merch-link";
import { seasonPhaseTone } from "@/lib/season-copy";
import {
  exploreNav,
  menuEntryPaths,
  searchNav,
  headerStatus,
  phoneDock,
  seasonNav,
  searchPages,
  type DockIconName,
  type JoinCta,
  type NavContent,
  type NavLink,
  type NavSection,
} from "@/lib/site-nav";
import { cn } from "@/lib/utils";

// A click can wait for the server before the page skeleton appears.
// Acknowledge it without prefetching every destination in the header.
function NavigationHint() {
  const { pending } = useLinkStatus();
  return pending ? (
    <span
      aria-hidden
      className="pointer-events-none absolute inset-0 rounded-[inherit] bg-accent/10 ring-1 ring-inset ring-accent motion-safe:animate-pulse"
    />
  ) : null;
}

type HeaderUser = {
  /** For the "My profile" link (user ids are already public in profile URLs). */
  id: string;
  name: string;
  avatar: string | null;
  role: string;
} | null;

// Highlight the current section. "/teams" (index) and the viewer's own team
// page overlap, so "My Team" wins there and on the team's private room.
function isActive(
  pathname: string,
  href: string,
  myTeamHref: string | null,
): boolean {
  if (href === "/") return pathname === "/";
  const onMyTeam =
    !!myTeamHref &&
    (pathname === myTeamHref || pathname.startsWith(myTeamHref + "/"));
  if (href === MY_TEAM_HREF) return pathname === href || onMyTeam;
  if (href === "/schedule" && pathname.startsWith("/matches/")) return true;
  // Compare is a tab of Stats, though it lives under /players.
  if (href === "/players" && pathname.startsWith("/players/compare")) return false;
  const onPath = menuEntryPaths(href).some(
    (path) => pathname === path || pathname.startsWith(path + "/"),
  );
  if (!onPath) return false;
  return !(href === "/teams" && onMyTeam);
}

export function SiteHeader({
  user,
  phase,
  seasonName,
  myTeamId,
  rostered = false,
  streaming = false,
  teamOpen = false,
  draftStatus = null,
  content,
  join = null,
  seriesLive = false,
  draftRoomSoon = false,
  seasonId = null,
}: {
  user: HeaderUser;
  phase: string | null;
  seasonName: string | null;
  myTeamId: string | null;
  rostered?: boolean;
  streaming?: boolean;
  /** The viewer's team is playing this season (`myTeamOpen`). */
  teamOpen?: boolean;
  /** The active season's auction status; only read during DRAFT. */
  draftStatus?: string | null;
  /** What the league has on record; decides which data pages are offered. */
  content: NavContent;
  /** "Join Season N" during signups, for a viewer who hasn't joined. */
  join?: JoinCta | null;
  /** A match in the active season is LIVE right now. */
  seriesLive?: boolean;
  /** Draft night is close and the auction hasn't started (draftNightSoon). */
  draftRoomSoon?: boolean;
  /** The active season's id; a finished season's menus link its own page. */
  seasonId?: string | null;
}) {
  const pathname = usePathname();
  const router = useRouter();
  // Every list below comes from src/lib/site-nav.ts, which the footer shares:
  // one name, one group and one visibility rule per page.
  const navState = { ...content, phase, draftStatus, draftRoomSoon, seasonId };
  const items = seasonNav(navState, myTeamId, teamOpen);
  // The logo is the home link on wide screens.
  const desktopItems = items.filter((item) => item.href !== "/");
  const exploreSections = exploreNav(navState);
  const status = headerStatus({ phase, draftStatus, seriesLive });
  // A series can be in progress without a broadcast, or a player can
  // stream between seasons. Only verified public channels count here.
  const listings = useTvListings();
  const onAir = streaming && !!listings?.length;
  const tvName = `${LEAGUE_CONFIG.name} TV`;
  const tvActive = isActive(pathname, "/watch", null);
  const tvLabel = onAir
    ? `${tvName} · ${listings.length} ${listings.length === 1 ? "channel" : "channels"} live`
    : tvName;
  const compactPhase = status?.live ? "Live"
    : phase === "REGULAR_SEASON" ? "Season"
    : phase === "SIGNUPS" ? "Signups"
    : phase === "DRAFT" ? "Draft"
    : status?.label;
  const statusPath = status?.href.split("#")[0];
  const myTeamHref = myTeamId ? `/teams/${myTeamId}` : null;
  const myTeamLink = desktopItems.find(item => item.label === "My Team");
  // Explore and Merch have desktop menus and share the phone sheet.
  // The account and live channels menus work the same at every width.
  const [searchLogin, setSearchLogin] = useState<string | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [desktopExploreOpen, setDesktopExploreOpen] = useState(false);
  const [merchOpen, setMerchOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [tvOpen, setTvOpen] = useState(false);
  const tvButtonRef = useRef<HTMLButtonElement>(null);
  const tvRef = useRef<HTMLDivElement>(null);
  const exploreButtonRef = useRef<HTMLButtonElement>(null);
  const merchButtonRef = useRef<HTMLButtonElement>(null);
  const accountButtonRef = useRef<HTMLButtonElement>(null);
  const desktopExploreRef = useRef<HTMLDivElement>(null);
  const merchRef = useRef<HTMLDivElement>(null);
  const accountRef = useRef<HTMLDivElement>(null);
  const dockRef = useRef<HTMLElement>(null);
  const sheetRef = useRef<HTMLElement>(null);
  const sheetClose = useRef<HTMLButtonElement>(null);
  const dockExploreRef = useRef<HTMLButtonElement>(null);

  // Close every menu whenever the route changes (e.g. a link was tapped).
  // Adjusted DURING RENDER rather than in an effect: React's documented way to
  // reset state when an input changes, and it avoids the extra committed frame
  // where the menu is still open on the new route.
  const [menuPath, setMenuPath] = useState(pathname);
  if (tvOpen && (!onAir || menuPath !== pathname)) setTvOpen(false);
  if (menuPath !== pathname) {
    setMenuPath(pathname);
    setSearchLogin(null);
    setSheetOpen(false);
    setDesktopExploreOpen(false);
    setMerchOpen(false);
    setAccountOpen(false);
  }

  function showSearch() {
    setTvOpen(false);
    setSheetOpen(false);
    setDesktopExploreOpen(false);
    setAccountOpen(false);
    setMerchOpen(false);
    setSearchLogin(currentLoginLink());
  }

  useEffect(() => {
    function onShortcut(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.repeat ||
        event.isComposing ||
        event.altKey ||
        document.querySelector('dialog[open], [aria-modal="true"]')
      ) return;
      // Require a modifier so dictation and single-character shortcuts in
      // assistive technology never bring up a modal.
      if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.key.toLowerCase() !== "k") return;
      const target = event.target;
      if (target instanceof HTMLElement &&
          (target.isContentEditable || target.closest("input, textarea, select, [role=textbox]"))) return;
      event.preventDefault();
      showSearch();
    }
    document.addEventListener("keydown", onShortcut);
    return () => document.removeEventListener("keydown", onShortcut);
  }, []);

  // Switching between the desktop bar and phone dock must not leave a hidden
  // disclosure open, ready to reappear on the next resize.
  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 64rem)");
    function closePanels() {
      setTvOpen(false);
      setSheetOpen(false);
      setDesktopExploreOpen(false);
      setMerchOpen(false);
      setAccountOpen(false);
    }
    desktop.addEventListener("change", closePanels);
    return () => desktop.removeEventListener("change", closePanels);
  }, []);

  // Escape returns focus to the open menu's own trigger. A press anywhere
  // outside a menu (and outside the tab bar, for the sheet) closes it.
  useEffect(() => {
    if (!sheetOpen && !desktopExploreOpen && !merchOpen && !accountOpen && !tvOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      if (tvOpen) {
        setTvOpen(false);
        tvButtonRef.current?.focus({ preventScroll: true });
        return;
      }
      const returnTo = accountOpen
        ? accountButtonRef.current
        : merchOpen
          ? merchButtonRef.current
          : sheetOpen
            ? dockExploreRef.current
            : exploreButtonRef.current;
      setSheetOpen(false);
      setDesktopExploreOpen(false);
      setMerchOpen(false);
      setAccountOpen(false);
      returnTo?.focus();
    }
    function closeOutside(e: Event) {
      const target = e.target as Node;
      if (!tvRef.current?.contains(target)) setTvOpen(false);
      if (!desktopExploreRef.current?.contains(target)) {
        setDesktopExploreOpen(false);
      }
      if (!merchRef.current?.contains(target)) {
        setMerchOpen(false);
      }
      if (!accountRef.current?.contains(target)) {
        setAccountOpen(false);
      }
      if (
        !sheetRef.current?.contains(target) &&
        !dockRef.current?.contains(target)
      ) {
        setSheetOpen(false);
      }
    }
    document.addEventListener("keydown", onKeyDown);
    if (sheetOpen) sheetClose.current?.focus({ preventScroll: true });
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("focusin", closeOutside);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("focusin", closeOutside);
    };
  }, [sheetOpen, desktopExploreOpen, merchOpen, accountOpen, tvOpen]);

  const adminActive = pathname.startsWith("/admin");

  const exploreActive = !tvActive && exploreSections.some((section) =>
    section.links.some((item) => isActive(pathname, item.href, myTeamHref)),
  );
  // Three pages in the tab bar; the sheet behind its last slot lists the rest.
  const dock = phoneDock(items, myTeamHref, join);
  // The signup form is on /me, and /login is already the way there.
  const loginHref = pathname && pathname !== "/" ? `/login?next=${encodeURIComponent(pathname)}` : "/login";
  const headerJoin =
    join && pathname !== "/me" && pathname !== "/login" ? join : null;
  const sheetActive =
    exploreActive ||
    dock.sheet.some((item) => isActive(pathname, item.href, myTeamHref));

  return (
    <>
      <header className="sticky top-0 z-30 border-b border-line-soft bg-bg/95 backdrop-blur-xl">
        <div className="group/header mx-auto flex h-16 w-full max-w-[90rem] items-center gap-2 px-4 max-[400px]:gap-1 max-[400px]:px-2 sm:gap-3 sm:px-6 lg:gap-1.5 lg:px-5 xl:gap-2 xl:px-8">
          <Link
            href="/"
            aria-label={`${LEAGUE_CONFIG.name} — home`}
            className="relative flex min-h-11 shrink-0 items-center rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
          >
            <NavigationHint />
            {/* Regional emblem sized to fit the 64px header. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={LEAGUE_CONFIG.branding.navLogo}
              style={{ mixBlendMode: LEAGUE_CONFIG.branding.blendMode }}
              alt={LEAGUE_CONFIG.name}
              width={LEAGUE_CONFIG.branding.navWidth}
              height={LEAGUE_CONFIG.branding.navHeight}
              className="h-9 w-auto shrink-0 brightness-125 min-[360px]:h-11 sm:h-13"
            />
          </Link>

          {/* What is happening in the league right now, on every width. A
            live draft or series links to it from every page, Home included;
            otherwise the chip names the phase on inner pages and links Home,
            whose hero already says it. Kept inside the 64px header (draft-room
            sticky offsets depend on that height). Use a shorter label
            on small screens when Jump to needs the extra space. */}
          {status && seasonName && (status.live || pathname !== "/") ? (
            <Link
              href={status.href}
              aria-label={`League status: ${seasonName} — ${status.label}`}
              aria-current={pathname === statusPath ? "page" : undefined}
              className={cn("flex min-h-11 min-w-0 items-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60",
                onAir ? "max-[480px]:hidden" : "max-[360px]:group-has-[dialog]/header:hidden",
                onAir && !status.live && "lg:max-[1152px]:hidden")}
              title={`${seasonName} · ${status.label}`}
            >
              <Badge
                tone={status.live ? "danger" : seasonPhaseTone(phase)}
                className="min-w-0 max-w-full"
              >
                {status.live ? (
                  <span aria-hidden className="relative flex h-1.5 w-1.5 shrink-0">
                    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-danger opacity-75 motion-reduce:animate-none" />
                    <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-danger" />
                  </span>
                ) : null}
                <span className="truncate">
                  {/* The season's name fits beside the label only between
                    phone and desktop widths; the desktop row is full. */}
                  <span className="hidden md:inline lg:hidden">
                    {seasonName} ·{" "}
                  </span>
                  <span className="max-[350px]:hidden max-[420px]:group-has-[dialog]/header:hidden lg:max-[1152px]:hidden">{status.label}</span>
                  <span className="hidden max-[350px]:inline max-[420px]:group-has-[dialog]/header:inline lg:max-[1152px]:inline">{compactPhase}</span>
                </span>
              </Badge>
            </Link>
          ) : null}

          {/* One tap always opens TV. The adjacent count opens the live picker
              without navigating or loading a player. */}
          <div ref={tvRef} className="flex shrink-0 items-center text-sm font-semibold lg:relative lg:max-[1152px]:text-xs">
            <Link href="/watch" data-tv-live={onAir ? listings.length : undefined}
              aria-label={tvLabel} title={tvLabel}
              aria-current={tvActive ? "page" : undefined}
              onClick={() => setTvOpen(false)}
              className={cn("group relative flex min-h-11 items-center rounded-lg focus-visible:outline-accent",
                onAir && "rounded-r-none")}>
              <span className={cn(
                "inline-flex h-9 min-w-11 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border px-2 text-accent transition-colors group-hover:bg-accent/15 xl:px-2.5",
                tvActive ? "border-accent/70 bg-accent/15" : "border-accent/30 bg-accent/5",
                onAir && "rounded-r-none max-[360px]:min-w-8 max-[360px]:px-1",
              )}>
                <span className="hidden min-[400px]:inline-flex lg:max-[1152px]:hidden"><PageSymbol href="/watch" /></span>
                <span><span className="hidden sm:inline">{LEAGUE_CONFIG.name} </span>TV</span>
              </span>
              <NavigationHint />
            </Link>
            {onAir && (
              <>
                <button
                  type="button"
                  ref={tvButtonRef}
                  aria-label="Who's live"
                  title="Who's live"
                  aria-expanded={tvOpen}
                  aria-controls={tvOpen ? "live-channels-nav" : undefined}
                  onClick={() => setTvOpen(value => !value)}
                  className="group flex min-h-11 items-center rounded-r-lg focus-visible:outline-accent"
                >
                  <span className="inline-flex h-9 min-w-11 items-center justify-center gap-1 rounded-r-lg border-y border-r border-danger/50 bg-danger/15 px-1.5 text-danger-soft tabular-nums group-hover:bg-danger/25 group-aria-expanded:bg-danger/25 max-[360px]:min-w-8 max-[360px]:px-1">
                    <span aria-hidden className="size-2 shrink-0 rounded-full bg-danger ring-2 ring-danger/20" />
                    {listings.length}
                    <span className="hidden min-[400px]:inline-flex lg:max-[1152px]:hidden"><ChevronIcon open={tvOpen} /></span>
                  </span>
                </button>
                {tvOpen && <LiveChannels listings={listings} onNavigate={() => setTvOpen(false)} />}
              </>
            )}
          </div>

          {/* The desktop row fits from 1024px, including a rostered admin in
            draft or postseason. Keep Explore beside its sibling links and
            reserve the right edge for merch and the account menu. */}
          <div className="relative hidden shrink-0 items-center gap-1 lg:flex">
            <nav
              aria-label="Primary"
              className="flex shrink-0 items-center gap-0.5 xl:gap-1"
            >
              {desktopItems.map((item) => {
                const active =
                  !exploreActive && isActive(pathname, item.href, myTeamHref);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "relative inline-flex min-h-10 shrink-0 items-center whitespace-nowrap rounded-lg px-1.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60 xl:px-2",
                      item === myTeamLink && "max-[1152px]:hidden",
                      active
                        ? "bg-accent/15 text-fg"
                        : "text-muted hover:bg-surface-2/60 hover:text-fg",
                    )}
                  >
                    {item.label}
                    <NavigationHint />
                  </Link>
                );
              })}
            </nav>

            {/* Evergreen club/discovery pages stay reachable on wide screens
              too. On phones they live in the tab bar's sheet. */}
            <div ref={desktopExploreRef} className="shrink-0">
              <button
                ref={exploreButtonRef}
                type="button"
                aria-expanded={desktopExploreOpen}
                aria-controls="desktop-explore-nav"
                onClick={() => {
                  setDesktopExploreOpen((value) => !value);
                  setMerchOpen(false);
                  setAccountOpen(false);
                }}
                className={cn(
                  "league-menu-trigger inline-flex min-h-10 items-center gap-1.5 rounded-lg px-2 text-sm font-medium transition-colors hover:bg-surface-2/60 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60 xl:px-2.5",
                  exploreActive ? "bg-accent/15 text-fg" : "text-muted",
                )}
              >
                More <ChevronIcon open={desktopExploreOpen} />
              </button>
              {desktopExploreOpen ? (
                <nav
                  id="desktop-explore-nav"
                  aria-label="More pages"
                  className="league-popover absolute left-0 top-full z-40 mt-3 max-h-[min(70dvh,calc(100dvh-6rem))] w-[34rem] max-w-[calc(100vw-3rem)] overflow-y-auto overscroll-contain rounded-xl border border-line bg-surface p-4 shadow-xl shadow-black/30"
                >
                  <ExploreLinks
                    sections={exploreSections}
                    pathname={pathname}
                    myTeamHref={myTeamHref}
                    onNavigate={() => setDesktopExploreOpen(false)}
                  />
                </nav>
              ) : null}
            </div>
          </div>

          {/* Let the actual space between Explore and the account controls
            determine whether Search has room for text and its shortcut. */}
          <div className="@container/search flex min-w-11 flex-1 items-center justify-end max-lg:has-[dialog]:min-w-22">
            <PageJumps key={pathname} />
            <div className="@container/search flex min-w-11 max-w-[12rem] justify-end lg:flex-1">
              <SearchTrigger onOpen={showSearch} />
            </div>
          </div>
          {/* During signups, joining is the one thing to do; Merch stays in
            the footer and the phone menu. */}
          {headerJoin ? (
            <Link
              href={headerJoin.href}
              className="hidden min-h-10 shrink-0 items-center whitespace-nowrap rounded-lg bg-brand px-4 text-sm font-medium text-brand-fg hover:bg-brand/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 lg:inline-flex"
            >
              {headerJoin.label}
            </Link>
          ) : (
            <div ref={merchRef} className="relative hidden shrink-0 lg:block">
              {/* One button, however many shops: the row has no room for a
                link per shop at 1024px. */}
              <button
                ref={merchButtonRef}
                type="button"
                aria-expanded={merchOpen}
                aria-controls="merch-nav"
                onClick={() => {
                  setMerchOpen((value) => !value);
                  setDesktopExploreOpen(false);
                  setAccountOpen(false);
                }}
                className={cn(
                  "league-menu-trigger inline-flex min-h-10 items-center gap-2 rounded-lg border px-3 text-sm font-medium transition-colors hover:border-accent/40 hover:bg-accent/5 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60",
                  merchOpen
                    ? "border-accent/40 bg-accent/5 text-fg"
                    : "border-line bg-surface/40 text-muted",
                )}
              >
                <MerchIcon />
                <span className="max-[1400px]:sr-only">Merch</span>
                <ChevronIcon open={merchOpen} />
              </button>
              {merchOpen ? (
                <nav
                  id="merch-nav"
                  aria-label="Merch"
                  className="league-popover absolute right-0 top-full z-40 mt-3 max-h-[calc(100dvh-6rem)] w-64 max-w-[calc(100vw-2rem)] overflow-y-auto overscroll-contain rounded-xl border border-line bg-surface p-2 shadow-xl shadow-black/30"
                >
                  <p className="mb-1 border-b border-line-soft px-3 pb-3 pt-2 text-xs leading-relaxed text-muted">
                    {LEAGUE_CONFIG.merch.note}
                  </p>
                  <MerchShopLinks
                    variant="menu"
                    onNavigate={() => setMerchOpen(false)}
                  />
                </nav>
              ) : null}
            </div>
          )}

          <div className="relative flex shrink-0 items-center gap-1 sm:gap-2">
            {user && <NotificationBell key={user.id} userId={user.id} />}
            {user ? (
              <div ref={accountRef} className="relative">
                {/* One account menu at every width. On phones the avatar alone
                  is the trigger; it used to be a plain link to the profile,
                  with Admin and Log out hidden in the ☰ menu. */}
                <button
                  ref={accountButtonRef}
                  type="button"
                  aria-label={`Account — ${user.name}`}
                  aria-expanded={accountOpen}
                  aria-controls="account-nav"
                  onClick={() => {
                    setAccountOpen((value) => !value);
                    setDesktopExploreOpen(false);
                    setMerchOpen(false);
                    setSheetOpen(false);
                  }}
                  className={cn(
                    "league-menu-trigger flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-full border p-1 text-sm transition-colors hover:border-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 lg:min-h-10 lg:pr-2",
                    accountOpen || adminActive || pathname === "/me" || pathname.startsWith("/me/")
                      ? "border-accent/40 bg-accent/5"
                      : "border-line",
                  )}
                >
                  <Avatar userId={user.id} name={user.name} src={user.avatar} size={28} />
                  <span className="hidden max-w-20 truncate min-[1440px]:block">
                    {user.name}
                  </span>
                  <span className="hidden lg:block">
                    <ChevronIcon open={accountOpen} />
                  </span>
                </button>
                {accountOpen ? (
                  <nav
                    id="account-nav"
                    aria-label="Account"
                    className="league-popover absolute right-0 top-full z-40 mt-3 max-h-[calc(100dvh-var(--mobile-dock-height)-6rem)] w-64 max-w-[calc(100vw-2rem)] overflow-y-auto overscroll-contain rounded-xl border border-line bg-surface p-2 shadow-xl shadow-black/30"
                  >
                    <p className="mb-1 break-words border-b border-line-soft px-3 pb-3 pt-2 text-sm font-semibold">
                      {user.name}
                    </p>
                    <Link
                      href="/me"
                      onClick={() => setAccountOpen(false)}
                      aria-current={pathname === "/me" ? "page" : undefined}
                      className="league-menu-item flex min-h-11 items-center rounded-lg px-3 text-sm text-muted hover:bg-surface-2 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60"
                    >
                      {/* /me's own name: it is the account and signup page;
                          "profile" is the public page under /players. */}
                      Settings
                    </Link>
                    {myTeamLink && (
                      <Link href={myTeamLink.href} onClick={() => setAccountOpen(false)}
                        aria-current={pathname === myTeamLink.href ? "page" : undefined}
                        className="league-menu-item hidden min-h-11 items-center rounded-lg px-3 text-sm text-muted hover:bg-surface-2 hover:text-fg focus-visible:outline-accent lg:max-[1152px]:flex">
                        {myTeamLink.label}
                      </Link>
                    )}
                    {/* The public page captains scout during signups: it was
                        reachable only from the bottom of /me's Steam card. */}
                    <Link
                      href={`/players/${user.id}`}
                      onClick={() => setAccountOpen(false)}
                      aria-current={
                        pathname === `/players/${user.id}` ? "page" : undefined
                      }
                      className="league-menu-item flex min-h-11 items-center rounded-lg px-3 text-sm text-muted hover:bg-surface-2 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60"
                    >
                      My profile
                    </Link>
                    <Link
                      href="/me/following"
                      onClick={() => setAccountOpen(false)}
                      aria-current={pathname === "/me/following" ? "page" : undefined}
                      className="league-menu-item flex min-h-11 items-center rounded-lg px-3 text-sm text-muted hover:bg-surface-2 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60"
                    >
                      Following
                    </Link>
                    {streaming && (
                      <Link href="/watch/studio" onClick={() => setAccountOpen(false)}
                        aria-current={pathname === "/watch/studio" ? "page" : undefined}
                        className="league-menu-item flex min-h-11 items-center rounded-lg px-3 text-sm text-muted hover:bg-surface-2 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60">
                        Stream a match
                      </Link>
                    )}
                    {user.role === "ADMIN" ? (
                      <Link
                        href="/admin"
                        onClick={() => setAccountOpen(false)}
                        aria-current={adminActive ? "page" : undefined}
                        className="league-menu-item flex min-h-11 items-center rounded-lg px-3 text-sm text-accent hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60"
                      >
                        Admin
                      </Link>
                    ) : user.role === "MODERATOR" ? (
                      <Link
                        href="/mod"
                        onClick={() => setAccountOpen(false)}
                        aria-current={pathname?.startsWith("/mod") ? "page" : undefined}
                        className="league-menu-item flex min-h-11 items-center rounded-lg px-3 text-sm text-accent hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60"
                      >
                        Moderator
                      </Link>
                    ) : null}
                    <form
                      action="/api/auth/logout"
                      method="POST"
                      className="mt-1 border-t border-line-soft pt-1"
                    >
                      <button
                        type="submit"
                        className="league-menu-item flex min-h-11 w-full items-center rounded-lg px-3 text-sm text-muted hover:bg-surface-2 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60"
                      >
                        Log out
                      </button>
                    </form>
                  </nav>
                ) : null}
              </div>
            ) : pathname !== "/login" ? (
              <Link
                // Carry the current page through sign-in — landing back on the
                // dashboard after every login was a pointless extra hop.
                href={loginHref}
                onNavigate={event => {
                  const next = currentLoginLink();
                  if (next !== loginHref) {
                    event.preventDefault();
                    router.push(next);
                  }
                }}
                className={cn(
                  "inline-flex min-h-11 items-center rounded-lg px-3 py-2 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 sm:px-4 lg:min-h-10",
                  // Beside the red join button, sign-in is the quiet choice
                  // for players who have already joined. Phones keep it red:
                  // their join button is in the tab bar.
                  headerJoin
                    ? "bg-brand text-brand-fg hover:bg-brand/90 lg:bg-transparent lg:px-2 lg:text-muted lg:hover:bg-surface-2/60 lg:hover:text-fg"
                    : "bg-brand text-brand-fg hover:bg-brand/90",
                )}
              >
                Sign in
              </Link>
            ) : null}
          </div>
        </div>
      </header>
      <SiteResultsNotice />
      {onAir && <LivePlayerRings listings={listings} />}
      {searchLogin ? (
        <LeagueSearch
          key={`${seasonId}:${phase}`}
          pages={searchPages(
            items, searchNav(navState), user?.id ?? null, join,
            {
              phase, streaming, activeTeam: rostered ? myTeamId : null,
              admin: user?.role === "ADMIN", moderator: user?.role === "MODERATOR", loginHref: pathname !== "/login" ? searchLogin : null,
            },
          )}
          onDismiss={() => setSearchLogin(null)}
        />
      ) : null}
      <nav
        ref={dockRef}
        aria-label="Quick navigation"
        className="mobile-dock fixed inset-x-0 bottom-0 z-40 border-t border-line bg-bg/95 px-3 pt-1.5 shadow-[0_-8px_30px_rgba(0,0,0,0.18)] backdrop-blur-xl lg:hidden"
      >
        {/* Between seasons there is no team or player tab (see phoneDock), so
            the bar has one column fewer rather than an empty slot. */}
        <div
          className={cn(
            "mx-auto grid max-w-lg gap-1",
            dock.tabs.length < 3
              ? "grid-cols-3"
              : dock.tabs.length === 3
                ? "grid-cols-4"
                : "grid-cols-5",
          )}
        >
          {dock.tabs.map((item) => {
            const active = isActive(pathname, item.href, myTeamHref);
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-label={item.ariaLabel}
                aria-current={active ? "page" : undefined}
                onClick={() => setSheetOpen(false)}
                className={cn(
                  "relative flex min-h-14 min-w-0 flex-col items-center justify-center gap-1 rounded-xl text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
                  active
                    ? "bg-accent/10 text-accent"
                    : "text-muted hover:bg-surface-2 hover:text-fg",
                )}
              >
                <DockIcon name={item.icon} />
                <span>{item.label}</span>
                <NavigationHint />
              </Link>
            );
          })}
          <button
            ref={dockExploreRef}
            type="button"
            aria-label="More pages"
            aria-expanded={sheetOpen}
            aria-controls="mobile-discovery"
            onClick={() => {
              setSheetOpen((value) => !value);
              setAccountOpen(false);
            }}
            className={cn(
              "flex min-h-14 flex-col items-center justify-center gap-1 rounded-xl text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent",
              sheetActive || sheetOpen
                ? "bg-accent/10 text-accent"
                : "text-muted hover:bg-surface-2 hover:text-fg",
            )}
          >
            <DockIcon name="explore" />
            <span>More</span>
          </button>
        </div>
      </nav>
      {/* The one phone menu: every page the tab bar doesn't hold, the More
        groups, then Merch. A solid panel, so the page never shows through. */}
      {sheetOpen && <div aria-hidden className="fixed inset-0 z-[35] bg-black/60 lg:hidden" />}
      {sheetOpen ? (
        <nav
          ref={sheetRef}
          id="mobile-discovery"
          aria-label="More pages"
          className="mobile-discovery league-popover fixed inset-x-3 z-40 mx-auto max-w-lg overflow-y-auto overscroll-contain rounded-2xl border border-line bg-surface p-3 shadow-2xl shadow-black/50 lg:hidden"
        >
          <div className="sticky -top-3 z-10 -mt-2 mb-2 flex items-center justify-between border-b border-line-soft bg-surface py-1 pl-2">
            <span className="font-display text-lg font-semibold">
              More pages
            </span>
            <button
              type="button"
              aria-label="Close more pages"
              ref={sheetClose}
              onClick={() => {
                setSheetOpen(false);
                dockExploreRef.current?.focus();
              }}
              className="grid h-11 w-11 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg"
            >
              <CloseIcon />
            </button>
          </div>
          {dock.sheet.length > 0 ? (
            <div className={cn("mb-3 grid gap-1 border-b border-line-soft pb-3",
              dock.sheet.length === 4 || dock.sheet.length === 2 ? "grid-cols-2" : "grid-cols-[repeat(auto-fit,minmax(min(5.5rem,100%),1fr))]")}>
              {dock.sheet.map((item) => {
                const active = isActive(pathname, item.href, myTeamHref);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setSheetOpen(false)}
                    aria-current={active ? "page" : undefined}
                    className={cn(
                      "league-menu-item flex min-h-11 items-center justify-center gap-2 rounded-lg px-1 text-center text-[13px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent",
                      active
                        ? "bg-accent/15 text-fg"
                        : "bg-surface-2/60 hover:bg-surface-3",
                    )}
                  >
                    {dock.sheet.length === 4 || dock.sheet.length === 2 ? <PageSymbol href={item.href} /> : null}
                    {item.label}
                  </Link>
                );
              })}
            </div>
          ) : null}
          <ExploreLinks
            sections={exploreSections}
            pathname={pathname}
            myTeamHref={myTeamHref}
            onNavigate={() => setSheetOpen(false)}
            compact
          />
          <div className="mt-3 space-y-2">
            <MerchShopLinks variant="button" />
          </div>
        </nav>
      ) : null}
    </>
  );
}

// Only the public identifiers already available from the shared heartbeat.
// Keep the match in the link if the broadcaster changes games before a click.
function LiveChannels({ listings, onNavigate }: {
  listings: readonly TvListing[];
  onNavigate: () => void;
}) {
  const onGuide = usePathname() === "/watch";
  const groups = [
    { title: "League matches", rows: listings.filter(row => row.matchId !== null) },
    { title: "Player streams", rows: listings.filter(row => row.matchId === null) },
  ];
  return (
    <nav id="live-channels-nav" aria-label="Live channels"
      className="league-popover absolute left-3 top-full z-40 mt-2 max-h-[calc(100dvh-var(--mobile-dock-height)-6rem)] w-80 max-w-[calc(100vw-1.5rem)] overflow-y-auto rounded-xl border border-line p-2 text-sm lg:left-0 lg:mt-3">
      <div className="flex items-center justify-between gap-2 px-2">
        <h2 className="font-display text-xl font-semibold">Who’s live</h2>
        <Link href="/watch" onClick={onNavigate}
          className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-info hover:underline focus-visible:outline-accent">
          TV guide <span aria-hidden>→</span>
        </Link>
      </div>
      {groups.map(({ title, rows }) => rows.length > 0 && (
        <section key={title} className="border-t border-line pt-2">
          <h3 className="px-2 text-xs font-semibold text-muted">{title}</h3>
          <ul>
            {rows.map(({ matchId, login }) => (
              <li key={login}>
                <WatchLink href={tvPath(matchId, login) + (onGuide ? "#tv-live" : "")} onClick={onNavigate}
                  className="league-menu-item flex min-h-11 items-center gap-2 rounded-lg px-2 py-1.5 font-semibold focus-visible:outline-accent">
                  <span aria-hidden className="size-1.5 shrink-0 rounded-full bg-danger-soft" />
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">@{login}</span>
                  <span aria-hidden className="text-xs font-medium text-info">Watch →</span>
                </WatchLink>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <div className="border-t border-line pt-2"><SiteSpoilerToggle /></div>
    </nav>
  );
}

function ChevronIcon({ open }: { open: boolean }) {
  return (
    <svg
      aria-hidden="true"
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cn("motion-safe:transition-transform", open && "rotate-180")}
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

function DockIcon({ name }: { name: DockIconName | "explore" }) {
  return (
    <svg
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {name === "home" ? (
        <>
          <path d="m3 10 9-7 9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1Z" />
        </>
      ) : null}
      {name === "matches" ? (
        <>
          <rect x="3" y="5" width="18" height="16" rx="3" />
          <path d="M7 3v4M17 3v4M3 10h18m-14 5 2 2 4-4M16 15h1" />
        </>
      ) : null}
      {name === "inhouse" ? (
        // Crossed swords: a game to play, beside Schedule's calendar.
        <>
          <path d="M4 4l11 11M20 4 9 15M4 4v3l9 9M20 4v3l-9 9" />
          <path d="m13 19 6-6m-1 5 3 3M5 13l6 6m-5-1-3 3" />
        </>
      ) : null}
      {name === "team" ? (
        <>
          <circle cx="9" cy="8" r="3" />
          <path d="M3 21v-3a6 6 0 0 1 12 0v3M16 5a3 3 0 0 1 0 6m2 3a5 5 0 0 1 3 4v3" />
        </>
      ) : null}
      {name === "join" ? (
        <>
          <circle cx="10" cy="8" r="4" />
          <path d="M3 21v-1a7 7 0 0 1 11-5.7M19 14v6m-3-3h6" />
        </>
      ) : null}
      {name === "explore" ? (
        <>
          <circle cx="12" cy="12" r="9" />
          <path d="m16 8-2 6-6 2 2-6Z" />
        </>
      ) : null}
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <line x1="6" y1="6" x2="18" y2="18" />
      <line x1="18" y1="6" x2="6" y2="18" />
    </svg>
  );
}

function currentLoginLink() {
  window.dispatchEvent(new Event(SAVE_LIST_CONTEXT_EVENT));
  const path = readingPath(window.location);
  return path === "/" ? "/login" : "/login?next=" + encodeURIComponent(path);
}

function ExploreLinks({
  sections,
  pathname,
  myTeamHref,
  onNavigate,
  compact = false,
}: {
  sections: NavSection[];
  pathname: string;
  myTeamHref: string | null;
  onNavigate: () => void;
  compact?: boolean;
}) {
  return (
    <div
      className={cn(
        "grid gap-4",
        compact ? "grid-cols-2 sm:grid-cols-3" : "grid-cols-1 sm:grid-cols-3",
      )}
    >
      {sections.map((section) => {
        const wide = compact && section.group === "league";
        return (
          <div
            key={section.group}
            className={cn(wide && "col-span-2 sm:col-span-1")}
          >
            <p className="mb-1 px-1.5 text-xs font-semibold uppercase tracking-wider text-accent sm:px-2">
              {section.label}
            </p>
            <div
              className={cn(wide && "grid grid-cols-2 gap-x-4 sm:grid-cols-1")}
            >
              {section.links.map((item: NavLink) => {
                const active = isActive(pathname, item.href, myTeamHref);
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-current={active ? "page" : undefined}
                    onClick={onNavigate}
                    className={cn(
                      "league-menu-item group flex min-h-11 items-center gap-2 rounded-lg px-1.5 py-2 text-[13px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent sm:px-2 sm:text-sm",
                      active
                        ? "bg-accent/15 text-fg"
                        : "text-fg hover:bg-surface-2",
                    )}
                  >
                    <span className="text-muted group-hover:text-accent">
                      <PageSymbol href={item.href} />
                    </span>
                    {item.label}
                  </Link>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
