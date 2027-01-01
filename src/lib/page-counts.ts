// Page counts: how often each page is opened, and how much of that is on a
// phone (docs/features/admin-and-operations.md#page-counts). Pure rules; the
// counting is page-count-service.ts. Nothing about who: no account, address,
// browser, referrer or time of day is kept, only a day's totals.

/**
 * Every page, with the name the admin reads. One entry per page.tsx, the
 * more exact path first where two could match; page-counts.test.ts compares
 * it with the folders. "/admin" and "/mod" cover
 * every tab under them.
 */
export const COUNTED_PAGES: readonly (readonly [path: string, name: string])[] = [
  ["/", "Home"],
  ["/admin", "Admin"],
  ["/mod", "Moderator"],
  ["/draft", "Draft"],
  ["/draft/practice", "Practice draft"],
  ["/fantasy", "Fantasy"],
  ["/hall-of-fame", "Careers"],
  ["/highlights", "Highlights"],
  ["/how-it-works", "How it works"],
  ["/inhouse", "Inhouse"],
  ["/inhouse/history", "Inhouse history"],
  ["/inhouse/history/duels", "1v1 history"],
  ["/leaders", "Leaders"],
  ["/login", "Sign in"],
  ["/matches/[id]", "Match pages"],
  ["/matches/[id]/cast", "Caster sheets"],
  ["/me", "Settings"],
  ["/me/availability", "My availability"],
  ["/me/coach", "Coaching"],
  ["/me/following", "Following"],
  ["/me/notifications", "Alerts"],
  ["/meta", "Heroes"],
  ["/meta/[hero]", "Hero pages"],
  ["/news", "News"],
  ["/overlay", "Stream overlay setup"],
  ["/pickem", "Pick'em"],
  ["/my-team", "My Team"],
  ["/players", "Players"],
  ["/players/compare", "Compare players"],
  ["/players/[id]", "Player pages"],
  ["/players/[id]/career", "Player career"],
  ["/players/[id]/games", "Player games"],
  ["/players/[id]/heroes", "Player heroes & pubs"],
  ["/players/[id]/rivals", "Player rivals"],
  ["/players/[id]/wrapped", "Season Wrapped"],
  ["/records", "Records"],
  ["/rules", "Rules"],
  ["/schedule", "Schedule"],
  ["/scrims", "Scrims"],
  ["/scrims/[id]", "Scrim pages"],
  ["/seasons", "Seasons"],
  ["/seasons/[id]", "Season pages"],
  ["/seasons/[id]/weeks/[week]", "Weekly wraps"],
  ["/standins", "Standins"],
  ["/teams", "Teams"],
  ["/teams/[id]", "Team pages"],
  ["/teams/[id]/room", "Team rooms"],
  ["/watch", "TV"],
  ["/watch/archive", "TV archive"],
  ["/watch/casters", "Casters"],
  ["/watch/casters/[id]", "Caster pages"],
  ["/watch/studio", "Stream studio"],
];

const patterns = COUNTED_PAGES.map(([path]) => ({
  path, parts: path.split("/").filter(Boolean),
}));

/** The page an address opens, or null for anything that isn't one. */
export function countedPage(pathname: string): string | null {
  const parts = pathname.split("/").filter(Boolean);
  if (parts[0] === "admin" || parts[0] === "mod") return `/${parts[0]}`;
  return patterns.find((p) => p.parts.length === parts.length &&
    p.parts.every((part, i) => part.startsWith("[") || part === parts[i]))?.path ?? null;
}

type Headers = Record<string, string | string[] | undefined>;

/**
 * Is this request someone opening a page? A full page load, or one link
 * followed inside the site. Everything else that reaches the same addresses
 * is left out: links fetched ahead of a click, an open page refreshing its
 * own scores, filters and tabs that stay on the page, and robots.
 */
export function openedPage(
  request: { method?: string; url?: string; headers: Headers },
): { page: string; phone: boolean } | null {
  if (request.method !== "GET" || !request.url) return null;
  const header = (name: string) => {
    const value = request.headers[name];
    return typeof value === "string" ? value : "";
  };
  const pathname = request.url.split("?")[0];
  const page = countedPage(pathname);
  if (!page) return null;
  if (header("next-router-prefetch") || header("next-router-segment-prefetch") ||
      /prefetch|prerender/i.test(header("sec-purpose") + header("purpose"))) return null;
  if (header("rsc")) {
    // Next asks for a page's data on a link and on a refresh alike. On a
    // refresh the browser is already on the address it asks for.
    let from: string;
    try { from = new URL(header("referer")).pathname; } catch { return null; }
    if (from === pathname) return null;
  } else if (header("sec-fetch-dest") !== "document") {
    // Browsers name a page load; scripts and monitors don't.
    return null;
  }
  const agent = header("user-agent");
  if (/bot|crawl|spider|slurp|headless|preview|externalagent|lighthouse/i.test(agent)) return null;
  return { page, phone: header("sec-ch-ua-mobile") === "?1" || /Mobi|iPhone|Android/i.test(agent) };
}

export type PageTotal = { page: string; name: string; views: number; phoneShare: number };

/** The card's rows: the most opened first. */
export function pageTotals(
  rows: readonly { page: string; views: number; phoneViews: number }[],
): PageTotal[] {
  const names = new Map(COUNTED_PAGES);
  return rows.filter((r) => r.views > 0).map(({ page, views, phoneViews }) => ({
    page, name: names.get(page) ?? page, views, phoneShare: Math.round((100 * phoneViews) / views),
  })).sort((a, b) => b.views - a.views || a.name.localeCompare(b.name));
}
