import { safeReturnPath } from "./return-path";

// A cached initial route can prepend the original anchor to a later one
// (e.g. #fixtures#standings). Only collapse simple league section IDs.
export function sectionHash(hash: string) {
  return /^#[\w-]+(?:#[\w-]+)+$/.test(hash) ? hash.slice(hash.lastIndexOf("#")) : hash;
}

// Only restore reading preferences. A general sign-in button should never
// accept a queue invite, submit a signup or repeat an authentication error.
const readingKeys: Record<string, string[]> = {
  "/": ["slate", "week"],
  "/players": ["q", "pos", "sort", "cap", "status", "team", "mmr", "history", "inhouse", "discord", "active", "scout", "saved", "all"],
  "/players/compare": ["a", "b"],
  "/leaders": ["season", "team", "stat"],
  "/records": ["season"],
  "/teams": ["q", "group", "view", "following", "sort", "compare", "against", "compareWeek"],
  "/schedule": ["team", "weeks", "week", "slate", "rounds", "matchup", "fixtures", "standings"],
  "/inhouse": ["ladder", "month", "rankPlayer", "duelist", "rankSort", "rankPage", "duelSort", "duelPage"],
  "/inhouse/history": ["player", "page", "q", "mine", "game", "ladder", "month"],
  "/inhouse/history/duels": ["player", "page", "q", "mine", "ladder", "month"],
};

export function readingPath({ pathname, search, hash }: Pick<URL,"pathname"|"search"|"hash">) {
  const allowed = readingKeys[pathname] ??
    (/^\/players\/[\w-]+(?:\/(?:games|heroes|career))?$/.test(pathname) ? ["season", "metric", "point"]
      : /^\/players\/[\w-]+\/rivals$/.test(pathname) ? ["season", "peer", "side"]
      : /^\/meta\/[\w-]+$/.test(pathname) ? ["season", "player", "result", "build"] : undefined);
  if (!allowed) return safeReturnPath(pathname) ?? "/";
  const filters = new URLSearchParams();
  for (const [key, value] of new URLSearchParams(search)) {
    if (allowed.includes(key) && !filters.has(key)) filters.set(key, value);
  }
  const anchor = /^#[\w-]+$/.test(hash) ? hash : "";
  return safeReturnPath(pathname + (filters.size ? "?" + filters : "") + anchor) ?? pathname;
}

/** Additional entry points for a match or profile. Only labels from this
 * list may appear in the contextual link, never text from browser storage. */
const sources = new Map([
  ["/leaders", "Rankings"], ["/records", "Records"], ["/inhouse", "Inhouse"],
  ["/inhouse/history", "5v5 history"], ["/inhouse/history/duels", "1v1 history"],
  ["/players/compare", "Comparison"], ["/pickem", "Pick’em"], ["/fantasy", "Fantasy"],
  ["/standins", "Standins"], ["/hall-of-fame", "Hall of Fame"],
]);

export function sourceLabel(path: string) {
  if (sources.has(path)) return sources.get(path);
  if (/^\/players\/[\w-]+(?:\/(?:games|heroes|career|rivals))?$/.test(path)) return "Player profile";
  if (/^\/teams\/[\w-]+$/.test(path)) return "Team page";
  if (/^\/matches\/[\w-]+$/.test(path)) return "Match";
  if (/^\/meta\/[\w-]+$/.test(path)) return "Hero stats";
  if (/^\/seasons\/[\w-]+\/weeks\/\d+$/.test(path)) return "Week recap";
}

export function isLeagueList(pathname: string): boolean {
  return (
    !!sourceLabel(pathname) ||
    ["/", "/players", "/teams", "/schedule"].includes(pathname) ||
    /^\/seasons\/[^/]+$/.test(pathname)
  );
}

export function isLeagueDetail(pathname: string): boolean {
  return (
    /^\/(players|teams|matches)\/[^/]+$/.test(pathname) &&
    pathname !== "/players/compare"
  );
}

export function canReturnToList(from: string, to: string): boolean {
  if (from === to) return false;
  if (from === "/") return /^\/matches\/[^/]+$/.test(to);
  if (to === "/players/compare") return from === "/players";
  return isLeagueList(from) && isLeagueDetail(to);
}

export type NavigationContext = {
  href: string;
  scrollY: number;
  anchorHref: string;
  anchorIndex: number;
  anchorTop: number;
};

/** Session storage is optional and untrusted; never turn it into an open URL. */
export function parseNavigationContext(
  raw: string | null,
  fallbackHref: string | null,
): NavigationContext | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as NavigationContext;
    if (typeof value.href !== "string" || !value.href.startsWith("/"))
      return null;
    const base = "https://league.invalid";
    const url = new URL(value.href, base);
    if (
      url.origin !== base ||
      !isLeagueList(url.pathname) ||
      (fallbackHref === null ? !sourceLabel(url.pathname) : url.pathname !== new URL(fallbackHref, base).pathname)
    )
      return null;
    if (
      ![value.scrollY, value.anchorIndex, value.anchorTop].every(
        Number.isFinite,
      ) ||
      value.scrollY < 0 ||
      value.anchorIndex < 0 ||
      !Number.isInteger(value.anchorIndex) ||
      typeof value.anchorHref !== "string" ||
      !value.anchorHref.startsWith("/")
    )
      return null;
    const anchor = new URL(value.anchorHref, base);
    if (anchor.origin !== base || !canReturnToList(url.pathname, anchor.pathname)) return null;
    // A home result may sit below the active slate. Let its saved anchor
    // restore the exact row rather than jumping to a previous section hash.
    const href = url.pathname === "/" || sourceLabel(url.pathname)
      ? readingPath({ pathname: url.pathname, search: url.search, hash: "" })
      : url.pathname + url.search + url.hash;
    return { ...value, href };
  } catch {
    return null;
  }
}

export const navigationContextKey = (pathname: string) =>
  `league-return:${pathname}`;

export const SAVE_LIST_CONTEXT_EVENT = "league-save-list-context";
