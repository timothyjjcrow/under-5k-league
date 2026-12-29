import type { NavLink } from "./site-nav";
import { findHero, HEROES, heroPagePath, searchHeroes, type Hero } from "./heroes";

export type LeagueDirectory = {
  players: { id: string; name: string; avatar: string | null }[];
  teams: { id: string; name: string; logoUrl: string | null }[];
};

export type SearchResult = NavLink &
  (
    | { kind: "Page" }
    | { kind: "Hero"; hero: Hero }
    | { kind: "Player"; avatar: string | null }
    | { kind: "Team"; id: string; logoUrl: string | null }
  );

// These are alternate search terms, not another navigation list. A match
// can only lead to an item already visible to this viewer.
const aliases: Record<string, string> = {
  "/draft/practice": "mock draft practice auction simulator bids",
  "/me/availability": "availability hours weekly timezone time zone play times",
  "/me/coach": "performance coach benchmarks drills feedback replay review",
  "/me/following": "my follows followed players teams channels updates alerts feed notifications inbox discord dms mute unread",
  "/me/notifications": "notifications inbox bell reminders updates",
  "/me/notifications#settings": "notification settings preferences mute",
  "/watch/archive": "archive past broadcasts vods replay watch again",
  "/watch?tab=upcoming": "tv schedule broadcast reminders request coverage",
  "/watch/casters": "commentators streamer directory find a caster",
  "/watch/studio": "streaming studio caster dashboard stream setup check live broadcast plan a stream",
  "/me#profile-streaming": "link twitch channel stream game go live",
  "/watch/studio#studio-obs": "obs overlay browser source score delay",
  "/highlights": "replays twitch clips plays highlights angles votes",
  "/watch": "watch live streams twitch broadcast caster commentary spectator pov multiview player streams pubs ranked dota 2",
  "/schedule?whatif=1#sim-rooting": "rooting guide who to cheer for playoff race other games that matter",
  "/schedule?whatif=1": "playoff race simulator bracket scenarios what if seeding projections qualification clinch",
  "/schedule": "fixtures matches calendar results scores",
  "/schedule#standings": "ranking table points playoff race head to head",
  "/inhouse": "queue pickup",
  "/inhouse#inhouse-ladder": "leaderboard ranking elo rating 5v5",
  "/inhouse#inhouse-1v1": "duels leaderboard ranking elo rating solo mid",
  "/inhouse/history": "5v5 match history results box scores",
  "/inhouse/history/duels": "duels history solo mid",
  "/inhouse/history?mine=1": "my games inhouse history results matches",
  "/inhouse/history/duels?mine=1": "my duels inhouse history results solo mid",
  "/inhouse#play-later": "inhouse plans queue times",
  "/inhouse#opendota-setup": "opendota settings public match data",
  "/players": "pool standins",
  "/teams": "rosters",
  "/teams?compare=auto#compare-teams": "matchup points team stats side by side",
  "/standins": "substitute player cover replacement stand in",
  "/my-team": "captain captains team check in lineup standin reschedule lobby roster",
  "/admin/season": "draft settings format poll roll call",
  "/admin/people": "signups medals approvals roster moves",
  "/admin/matches": "standins tiebreakers results playoffs imports",
  "/admin/discord": "bot stream announcements",
  "/admin/system": "automation backup history security",
  "/leaders": "statistics stats awards honors",
  "/rules": "rulebook forfeits reschedule hosting",
  "/how-it-works": "help faq eligibility mmr",
  "/me":
    "my account join signup sign up register registration settings discord away dates unavailable time off absence",
  "/login?next=/me": "join signup sign up register registration sign in steam",
};

function normalize(value: string) {
  return value
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}|['’]/gu, "")
    .replace(/[\s-]+/g, " ")
    .replace(/\bin house\b/g, "inhouse");
}

export function leagueSearch(
  pages: NavLink[],
  directory: LeagueDirectory | null,
  query: string,
): SearchResult[] {
  const needle = normalize(query);
  const items: SearchResult[] = pages.map((item) => ({
    ...item,
    kind: "Page",
  }));
  if (!needle) return items;
  const tokens = needle.split(" ");
  const teams = pages.some((page) => page.href === "/teams")
    ? directory?.teams
    : [];
  const players = pages.some((page) => page.href === "/players")
    ? directory?.players
    : [];
  for (const team of teams ?? []) {
    items.push({
      kind: "Team",
      label: team.name,
      href: `/teams/${team.id}`,
      id: team.id,
      logoUrl: team.logoUrl,
    });
  }
  for (const player of players ?? []) {
    items.push({
      kind: "Player",
      label: player.name,
      href: `/players/${player.id}`,
      avatar: player.avatar,
    });
  }

  const scored = items.flatMap((item) => {
    const label = normalize(item.label);
    const keywords = aliases[item.href] ?? (item.href.startsWith("/login") ? "login steam sign in" : "");
    const rank =
      label === needle
        ? 0
        : label.startsWith(needle)
          ? 1
          : label.includes(needle)
            ? 2
            : tokens.length > 1 && tokens.every((word) => label.includes(word))
              ? 3
              : keywords.includes(needle)
                ? 4
                : tokens.length > 1 && tokens.every((word) => label.includes(word) || keywords.includes(word))
                  ? 5
                  : -1;
    return rank < 0 ? [] : [{ item, rank }];
  });
  // Use the same shorthand and canonical links as the hero directory.
  // Keep an exact player or team ahead of a matching hero alias.
  if (needle.length > 1 && pages.some(page => page.href === "/meta")) {
    const exact = findHero(needle);
    for (const hero of searchHeroes(needle, HEROES.length)) {
      scored.push({
        item: { kind: "Hero", label: hero.name, href: heroPagePath(hero), hero },
        rank: hero === exact ? 0.5 : normalize(hero.name).startsWith(needle) ? 1.5 : 2.5,
      });
    }
  }
  return scored
    .sort((a, b) => a.rank - b.rank || a.item.label.localeCompare(b.item.label))
    .map(({ item }) => item);
}
