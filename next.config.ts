import type { NextConfig } from "next";

// Stable media (the hero loops) never changes, so let the browser + Vercel's
// CDN cache it forever. This turns bandwidth cost from "per page view" into
// "per new visitor". If a clip is ever updated, give it a new filename to bust
// the cache.
const LONG_CACHE = "public, max-age=31536000, immutable";
// The small medal copies are Valve's medal art and never change either.
const CACHED_MEDIA = ["/hero-loop.mp4", "/ranks/72/:file*"];

// The league's artwork under names that don't change when the file does:
// the header logo, the tab and home-screen icons and the share picture
// (public/brand, and the US's at the root), and the full-size medals. Next
// serves public/ with max-age=0, so every page view asked the box, through
// the tunnel, whether the header logo had changed. A day fresh, then up to
// a week of the old copy while a new one loads in the background: an edited
// file shows within about a day without a rename. Rename a file (and its
// references) to show it at once. `/ranks/:file` is one segment deep, so the
// 72px copies keep the year above (docs/features/pages-and-ui.md). The jersey
// pictures under public/merch (a team page's lineup) are the same: six per
// team page, swapped in place when a listing changes hands.
const DAILY_CACHE = "public, max-age=86400, stale-while-revalidate=604800";
const DAILY_MEDIA = [
  "/brand/:file*",
  "/merch/:file*",
  "/ranks/:file",
  "/icon.svg",
  "/apple-icon.png",
  "/opengraph-image.png",
  "/twitter-image.png",
];

// The icon addresses browsers, link unfurlers and crawlers ask for without
// reading the page's <link rel="icon">. No file sits at any of them, so each
// request rendered the whole not-found page (the layout, with its season
// read). Each redirects to the league's own icon from
// LEAGUE_CONFIG.branding (src/lib/league-config.ts): the tab icon and the
// home-screen icon. The region is read as LEAGUE_CONFIG reads it, at build
// time (next-config.test.ts pins both leagues to it). Temporary, so a
// renamed icon never leaves a browser holding a dead redirect.
function leagueIconRedirects() {
  const europe =
    process.env.NEXT_PUBLIC_LEAGUE_REGION?.trim().toLowerCase() === "eu";
  const tabIcon = europe ? "/brand/ggd2l-europe-icon-32.png" : "/icon.svg";
  const homeScreenIcon = europe
    ? "/brand/ggd2l-europe-icon-180.png"
    : "/brand/ggd2l-icon-180.png";
  return [
    { source: "/favicon.ico", destination: tabIcon, permanent: false },
    { source: "/apple-touch-icon.png", destination: homeScreenIcon, permanent: false },
    {
      source: "/apple-touch-icon-precomposed.png",
      destination: homeScreenIcon,
      permanent: false,
    },
  ];
}

// Baseline security headers on every response. Deliberately no script/style CSP
// directives (Next injects inline hydration scripts that a strict script-src
// would break). The remaining directives are hydration-safe: they prevent
// clickjacking, external form posts, injected base URLs, and legacy plugins.
const SECURITY_HEADERS = [
  { key: "X-Frame-Options", value: "DENY" },
  {
    key: "Content-Security-Policy",
    value:
      "base-uri 'self'; form-action 'self'; frame-ancestors 'none'; object-src 'none'",
  },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains; preload",
  },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=()",
  },
];

// Next 16 locks one dev server per build folder, so a second local server
// (the `npm run fixture:<state>` demo servers) sets its own folder here.
// Unset everywhere else, including builds and deploys, which keep `.next`.
// Only `.next` or `.next-<name>` is accepted: every such folder is already
// ignored by git and ESLint, and a typo must not write build output anywhere
// else in the repo.
const distDir = process.env.NEXT_DIST_DIR || ".next";
if (!/^\.next(?:-[a-z0-9-]+)?$/.test(distDir)) {
  throw new Error(
    `NEXT_DIST_DIR must be ".next" or ".next-<name>" (lowercase letters, digits, dashes); got "${distDir}".`,
  );
}

const nextConfig: NextConfig = {
  distDir,
  // Crawlers can have thousands of distinct score combinations queued even
  // after robots.txt changes. Route those requests around the layout and
  // solver. Leave the two landing pages, previews and client navigation alone.
  async rewrites() {
    // Next anchors "has" regexes and does not accept a case-insensitive flag.
    const crawlers = ["GPTBot", "meta-externalagent"]
      .map((name) => name.replace(/[a-z]/gi, (c) => "[" + c.toLowerCase() + c.toUpperCase() + "]"))
      .join("|");
    return {
      beforeFiles: ["season", "team", "p", "b"].map((key) => ({
        source: "/:page(simulator|rooting)",
        has: [
          { type: "query" as const, key, value: ".+" },
          {
            type: "header" as const,
            key: "user-agent",
            value: "(?:.*[\\s(;])?(?:" + crawlers + ")(?:[\\s/;)].*)?",
          },
        ],
        missing: [
          { type: "header" as const, key: "rsc" },
          { type: "header" as const, key: "next-action" },
        ],
        destination: "/simulator/crawler",
      })),
      afterFiles: [],
      fallback: [],
    };
  },
  // The self-host box builds only an exact SHA whose CI run already passed
  // `tsc --noEmit` and two full `next build`s, so its build skips Next's own
  // TypeScript pass: 2.2 of its 3.6 minutes on one vCPU, and the step that
  // ran out of heap. Only exactly "1" skips it; every other build, Vercel's
  // included, still type-checks (next-config.test.ts).
  typescript: {
    ignoreBuildErrors: process.env.GGD2L_SKIP_BUILD_TYPECHECK === "1",
  },
  experimental: {
    serverActions: {
      // Every action in this app accepts scalar form fields, except the team
      // logo upload, which the browser shrinks to TEAM_LOGO_UPLOAD_MAX_BYTES
      // (56 KB, src/lib/team-logo-upload.ts) before it sends it. Keep enough
      // room for that, multipart boundaries and long admin copy while
      // refusing Next's otherwise unnecessary 1 MB parse budget.
      bodySizeLimit: "64kb",
    },
  },
  // The feature tour became the one-screen How it works page. Old links
  // (Discord posts, bookmarks, search results) keep working; a #section in
  // the old address carries over, and #join lands on the join steps.
  async redirects() {
    return [
      { source: "/features", destination: "/how-it-works", permanent: true },
      // The rooting guide is a section of the Playoff race page. The team and
      // picks in an old link carry over (2026-12-28).
      { source: "/rooting", destination: "/simulator#sim-rooting", permanent: true },
      // Alert settings sit beside the alerts (2026-12-28).
      { source: "/me/notifications/settings", destination: "/me/notifications#settings", permanent: true },
      ...leagueIconRedirects(),
    ];
  },
  async headers() {
    return [
      { source: "/:path*", headers: SECURITY_HEADERS },
      // The chooser draws one public OBS source from this same site. Other
      // pages, ordinary source links and private channels keep the default DENY.
      {
        source: "/overlay/:id((?!channel(?:/|$))[A-Za-z0-9_-]{1,64})",
        has: [{ type: "query", key: "embed", value: "1" }],
        headers: [
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Content-Security-Policy", value: "base-uri 'self'; form-action 'self'; frame-ancestors 'self'; object-src 'none'" },
        ],
      },
      ...CACHED_MEDIA.map((source) => ({
        source,
        headers: [{ key: "Cache-Control", value: LONG_CACHE }],
      })),
      ...DAILY_MEDIA.map((source) => ({
        source,
        headers: [{ key: "Cache-Control", value: DAILY_CACHE }],
      })),
    ];
  },
};

export default nextConfig;
