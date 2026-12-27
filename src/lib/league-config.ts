import { zoneLabel, zoneName } from "./zone-label";

export type LeagueRegion = "us" | "eu";

type LeagueEnvironment = {
  NEXT_PUBLIC_LEAGUE_REGION?: string;
  NEXT_PUBLIC_APP_NAME?: string;
  NEXT_PUBLIC_DISCORD_INVITE_URL?: string;
  NEXT_PUBLIC_LEAGUE_TIMEZONE?: string;
  NEXT_PUBLIC_MATCH_DAY?: string;
  NEXT_PUBLIC_MATCH_TIME?: string;
  NEXT_PUBLIC_INHOUSE_LEAGUE_NAME?: string;
};

const US_DISCORD_INVITE = "https://discord.gg/H7PJ4VxUGh";

/** The leagues' Fourthwall shops. The US league's Season 2 has one per
 * regular-season group (`A`, `B`), each holding its six teams' player
 * jerseys. Europe has one shop for its whole season: the four league shirts
 * and all eight teams' player jerseys. `src/lib/team-jerseys.ts` links every
 * team to its own. */
export const MERCH_SHOP_URLS = {
  A: "https://ggd2l-shop.fourthwall.com/",
  B: "https://ggd2l-group-b-shop.fourthwall.com/",
  EU: "https://ggd2l-europe-shop.fourthwall.com/",
} as const;

export type MerchShopKey = keyof typeof MERCH_SHOP_URLS;

/** One Merch link: which shop, what it is called, where it goes. */
export type MerchShop = { key: MerchShopKey; label: string; url: string };

/** Public deployment identity. Each region still owns a separate database,
 * Discord server, and bot; changing this setting never partitions shared data. */
export function createLeagueConfig(env: LeagueEnvironment) {
  const configuredRegion = env.NEXT_PUBLIC_LEAGUE_REGION?.trim().toLowerCase();
  if (configuredRegion && configuredRegion !== "us" && configuredRegion !== "eu") {
    throw new Error("NEXT_PUBLIC_LEAGUE_REGION must be us or eu.");
  }
  const region: LeagueRegion = configuredRegion === "eu" ? "eu" : "us";
  const europe = region === "eu";
  const timeZone = env.NEXT_PUBLIC_LEAGUE_TIMEZONE?.trim() ||
    (europe ? "Europe/Berlin" : "America/Los_Angeles");
  // A bad timezone must fail configuration instead of silently scheduling in
  // the host machine's timezone. Intl also recognizes supported IANA aliases.
  try {
    new Intl.DateTimeFormat("en", { timeZone });
  } catch {
    throw new Error("NEXT_PUBLIC_LEAGUE_TIMEZONE must be a valid IANA timezone.");
  }

  const name = env.NEXT_PUBLIC_APP_NAME?.trim() || (europe ? "GGD2L Europe" : "GGD2L");
  const discordInviteUrl = env.NEXT_PUBLIC_DISCORD_INVITE_URL?.trim() ||
    (europe ? "" : US_DISCORD_INVITE);
  const day = env.NEXT_PUBLIC_MATCH_DAY?.trim() || (europe ? "" : "Sundays");
  const time = env.NEXT_PUBLIC_MATCH_TIME?.trim() || (europe ? "" : "6:00 PM");
  const announced = Boolean(day && time);
  // The zone in plain words: "Pacific", not "PST" (the league night stays on
  // the local clock, which is PDT for most of the year), and "Berlin", never
  // the raw "Europe/Berlin" id.
  const timezone = zoneName(timeZone);
  const inhouseLeagueName = env.NEXT_PUBLIC_INHOUSE_LEAGUE_NAME?.trim() ||
    (europe ? "European inhouse league ticket (to be configured)" : "Under 5K In-House League");

  // The footer's one line on who runs the league, what is public and who to
  // ask about a profile. Deliberately no policy page and no promised
  // timelines; Discord is only named where the region has an invite.
  const footerNote = `${name} is run by volunteers. Your Steam name, avatar, medal and league results are public here. To fix or remove your profile, ${
    discordInviteUrl ? "message a league admin on Discord" : "contact a league admin"
  }.`;

  return {
    region,
    lowerSemifinalTime: europe ? "16:00" : "13:00",
    name,
    // On-air graphics should always send viewers to the public site, even
    // when the producer is rehearsing on a fixture server.
    broadcastHost: europe ? "eu.ggd2l.com" : "us.ggd2l.com",
    footerNote,
    // The host in every calendar event's UID (`<id>@<host>`): the league's
    // first public host, pinned. Calendar apps key events on the UID, so it
    // must not follow the site to a new domain (us.ggd2l.com, eu.ggd2l.com),
    // or each subscriber gets a duplicate of every event. Links in the events
    // still use the site URL.
    calendarUidHost: europe ? "ggd2l-europe.vercel.app" : "ggd2l.vercel.app",
    // Every Merch link on the site lists these, in this order: each league
    // links the shops that sell its own season's jerseys.
    merch: {
      note: europe
        ? "Season 1 team and league jerseys."
        : "Season 2 player jerseys, in one shop per group.",
      shops: (europe
        ? [{ key: "EU", label: "Season 1 jerseys", url: MERCH_SHOP_URLS.EU }]
        : [
            { key: "A", label: "Group A jerseys", url: MERCH_SHOP_URLS.A },
            { key: "B", label: "Group B jerseys", url: MERCH_SHOP_URLS.B },
          ]) satisfies MerchShop[] as readonly MerchShop[],
    },
    branding: {
      blendMode: europe ? "lighten" : "normal",
      // Full-size master. Only the Discord queue board uses it, as its author
      // icon (Discord resizes it); pages use the right-sized copies below.
      logo: europe ? "/brand/ggd2l-europe-logo.png" : "/brand/ggd2l-logo.png",
      // Header, footer and 404 emblem, exported at 3x the 76px header height
      // so it stays sharp on phones (about 34KB; the masters are 0.3-2.2MB).
      navLogo: europe ? "/brand/ggd2l-europe-nav.png" : "/brand/ggd2l-nav.png",
      navWidth: europe ? 228 : 278,
      navHeight: 228,
      // Browser-tab icons. The US icon is a 1KB SVG.
      icons: europe
        ? [
            { url: "/brand/ggd2l-europe-icon-32.png", sizes: "32x32", type: "image/png" },
            { url: "/brand/ggd2l-europe-icon-48.png", sizes: "48x48", type: "image/png" },
          ]
        : [{ url: "/icon.svg", type: "image/svg+xml" }],
      appleIcon: europe ? "/brand/ggd2l-europe-icon-180.png" : "/brand/ggd2l-icon-180.png",
      // Installed-app (web manifest) icons.
      appIcons: europe
        ? [
            { src: "/brand/ggd2l-europe-icon-192.png", type: "image/png", sizes: "192x192" },
            { src: "/brand/ggd2l-europe-icon-512.png", type: "image/png", sizes: "512x512" },
          ]
        : [
            { src: "/icon.svg", type: "image/svg+xml", sizes: "any" },
            { src: "/brand/ggd2l-icon-192.png", type: "image/png", sizes: "192x192" },
            { src: "/apple-icon.png", type: "image/png", sizes: "512x512" },
          ],
      // Link previews: 1200x630, the shape Discord and X use for large cards.
      openGraphImage: europe ? "/brand/ggd2l-europe-og.png" : "/opengraph-image.png",
      twitterImage: europe ? "/brand/ggd2l-europe-og.png" : "/twitter-image.png",
    },
    timeZone,
    discordInviteUrl,
    // History is still gated on an exact, public text channel in this guild.
    weeklyNewsChannels: [
      "community-content",
      "announcements",
      "general",
      "captains-general",
      "captains",
      "captains-chat",
      "captain-general",
      ...(europe ? [] : ["dota-gamers"]),
      "season-reviews",
      "questions",
      "standin-requests",
      "🎙️-casting",
    ],
    inhouseLeagueName,
    inhouseLeagueConfigured: Boolean(env.NEXT_PUBLIC_INHOUSE_LEAGUE_NAME?.trim()) || !europe,
    gameServerRegion: europe ? "Europe West" as const : "US East" as const,
    gameServerRegionId: europe ? 3 as const : 2 as const,
    matchSchedule: {
      day,
      time,
      timezone,
      announced,
      label: announced
        ? `${day} at ${time} ${zoneLabel(timeZone)}`
        : "Match night to be announced",
    },
    // The start times a new match-night poll offers, on the league's clock,
    // both ends included. The US keeps noon to 6 PM Pacific (players span
    // Pacific to Eastern); Europe's evening is centred on 8 PM Berlin, the
    // time its players asked for (Tim's call, 2026-10-06). Seven an hour
    // apart either way, so a default poll is 49 start times in both leagues.
    pollDefaultHours: europe ? { from: 17, to: 23 } : { from: 12, to: 18 },
  } as const;
}

// Keep every environment lookup static. Next.js inlines these public values
// into browser bundles at build time; process.env[key] would not be inlined.
export const LEAGUE_CONFIG = createLeagueConfig({
  NEXT_PUBLIC_LEAGUE_REGION: process.env.NEXT_PUBLIC_LEAGUE_REGION,
  NEXT_PUBLIC_APP_NAME: process.env.NEXT_PUBLIC_APP_NAME,
  NEXT_PUBLIC_DISCORD_INVITE_URL: process.env.NEXT_PUBLIC_DISCORD_INVITE_URL,
  NEXT_PUBLIC_LEAGUE_TIMEZONE: process.env.NEXT_PUBLIC_LEAGUE_TIMEZONE,
  NEXT_PUBLIC_MATCH_DAY: process.env.NEXT_PUBLIC_MATCH_DAY,
  NEXT_PUBLIC_MATCH_TIME: process.env.NEXT_PUBLIC_MATCH_TIME,
  NEXT_PUBLIC_INHOUSE_LEAGUE_NAME: process.env.NEXT_PUBLIC_INHOUSE_LEAGUE_NAME,
});
