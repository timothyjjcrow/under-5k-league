import {
  LEAGUE_CONFIG,
  MERCH_SHOP_URLS,
  type LeagueRegion,
  type MerchShopKey,
} from "@/lib/league-config";

export type JerseyProduct = {
  player: string;
  position: number;
  url: string;
  /** The jersey's back on its own (name and number), no model. */
  backImage: string;
};

export type TeamJersey = {
  /** The league whose season the set belongs to. */
  region: LeagueRegion;
  /** That league's production Team.id this set was made for. */
  teamId: string;
  /** The team as its shop lists it, which a later rename does not follow. */
  teamName: string;
  /** The shop that sells the set. */
  shop: MerchShopKey;
  /** What that whole shop is called, for the "All …" link to it. */
  shopLabel: string;
  shopUrl: string;
  /** The front every player shares, on its own, no model. */
  frontImage: string;
  /** One personalized jersey per player, lowest position first. */
  products: readonly JerseyProduct[];
};

/**
 * Browsers and Cloudflare keep a jersey picture for a day. Raise a season's
 * version when its pictures change after they are live, or the old ones stay
 * on the page until that day is up.
 */
const PICTURE_VERSION = { "season-2": "", "europe-season-1": "?v=2" } as const;

/**
 * Where a set's pictures are served from: `public/merch/<season>/<team>/`,
 * `front.webp` and one `<position>.webp` back per player. Each is Fourthwall's
 * flat view of the listed jersey (600 × 600, transparent), so a roster change
 * replaces one file and never renames one.
 */
function jerseyImage(
  season: keyof typeof PICTURE_VERSION,
  teamSlug: string,
  view: "front" | number,
): string {
  return `/merch/${season}/${teamSlug}/${view}.webp${PICTURE_VERSION[season]}`;
}

/**
 * One US team's five player jerseys. Each player is `[name, slug]`, in position
 * order; the shop's product address is
 * `<team>-<slug>-position-<n>-ggd2l-season-2-jersey`; a slug that starts
 * with `=` is the product's whole address instead. A listing keeps the
 * address it was created with when its player changes, so a slug can name
 * the player who had the jersey first.
 */
function jersey(
  teamId: string,
  teamName: string,
  group: "A" | "B",
  teamSlug: string,
  players: readonly (readonly [string, string])[],
): TeamJersey {
  const shopUrl = MERCH_SHOP_URLS[group];
  return {
    region: "us",
    teamId,
    teamName,
    shop: group,
    shopLabel: `Group ${group} jerseys`,
    shopUrl,
    frontImage: jerseyImage("season-2", teamSlug, "front"),
    products: players.map(([player, slug], index) => ({
      player,
      position: index + 1,
      backImage: jerseyImage("season-2", teamSlug, index + 1),
      url: `${shopUrl}products/${
        slug.startsWith("=")
          ? slug.slice(1)
          : `${teamSlug}-${slug}-position-${index + 1}-ggd2l-season-2-jersey`
      }`,
    })),
  };
}

/**
 * One Europe team's player jerseys. Each player is `[position, name, slug]`:
 * the shop's address is `<team>-<slug>-<position>-<design>`. The position is
 * written out because a team can lack one (Void Vanguards has no 4).
 */
function europeJersey(
  teamId: string,
  teamName: string,
  teamSlug: string,
  design: string,
  players: readonly (readonly [number, string, string])[],
): TeamJersey {
  const shopUrl = MERCH_SHOP_URLS.EU;
  return {
    region: "eu",
    teamId,
    teamName,
    shop: "EU",
    shopLabel: "Season 1 jerseys",
    shopUrl,
    frontImage: jerseyImage("europe-season-1", teamSlug, "front"),
    products: players.map(([position, player, slug]) => ({
      player,
      position,
      backImage: jerseyImage("europe-season-1", teamSlug, position),
      url: `${shopUrl}products/${teamSlug}-${slug}-${position}-${design}`,
    })),
  };
}

// The US league's Season 2 jerseys: twelve teams, five players each, read
// from the two live shops on 2026-11-16 and re-read on 2026-12-06 after the
// restyle (every address answered 200; six listings had changed player or
// position, the addresses had not). Team ids are the production Team rows,
// read from us.ggd2l.com/teams on 2026-11-16; three teams go by another name
// on the site than in their shop
// ("冰淇淋", "Stygian charges", "Post Partum Depression"), which is why the id
// links them and the name never does.
const JERSEYS: readonly TeamJersey[] = [
  // Group A
  jersey("cmvolxzl8007464qyut96k9r5", "Melt Mechanics (冰淇淋)", "A", "melt-mechanics", [
    ["Camaro5speed", "camaro5speed"],
    ["Baba Yaga", "baba-yaga"],
    ["KL1", "kl1"],
    ["Chamalightoooo", "chamalightoooo"],
    ["Tallballz", "tallballz"],
  ]),
  jersey("cmvip8vw000c4rw22bf1edzcs", "Heart Made of Steel", "A", "heart-made-of-steel", [
    ["Chande.4Norman", "chande-4norman"],
    ["SUEZO", "suezo"],
    ["Alexkrillex", "alexkrillex"],
    ["USDanny.ttv", "usdanny-ttv"],
    ["GrapeSlice", "grapeslice"],
  ]),
  jersey("cmviip4h4000prw22r26xsbkp", "Stygian Chargers", "A", "stygian-chargers", [
    ["CCM", "ccm"],
    ["Safiro", "safiro"],
    ["Video Game Enjoyer", "video-game-enjoyer"],
    ["Stygian", "stygian"],
    ["Rat Catcher", "rat-catcher"],
  ]),
  jersey("cmvhh7al0004nd489gnq9lfg4", "LD2L Rejects", "A", "ld2l-rejects", [
    ["Winkx", "winkx"],
    // moon and Bóbr Kurwa swapped positions after their listings were made.
    ["moon", "=ld2l-rejects-jbay7-position-3-ggd2l-season-2-jersey"],
    ["Bóbr Kurwa", "=ld2l-rejects-bobr-kurwa-position-2-ggd2l-season-2-jersey"],
    ["Slashely", "slashely"],
    ["ANI", "coplice"],
  ]),
  jersey("cmvhfmpul003sd489vqbz70lu", "Team Solidarity", "A", "team-solidarity", [
    ["Marmkel", "chrysanthemums"],
    ["cam", "cam"],
    ["russ", "russ"],
    ["Neraidaphobia", "neraidaphobia"],
    ["Mattykyu", "mattykyu"],
  ]),
  jersey("cmvpy0ejo0052bl0c5wjvee45", "First Blood", "A", "first-blood", [
    ["sheng 盛纯", "sheng"],
    ["Catalyst", "catalyst"],
    ["‹Null›", "null"],
    ["PsyDuck", "hashirama"],
    // The one product whose address was never renamed after its team was.
    ["charliehorse", "=charliehorses-team-ggd2l-season-2-jersey"],
  ]),
  // Group B
  jersey("cmvmx8f0400secz1ty2w20rml", "Spicy Tangos", "B", "spicy-tangos", [
    ["Andrey", "andrey"],
    ["Vansetsu", "vansetsu"],
    ["mistakes were made", "mistakes-were-made"],
    ["ajithkumar", "ajithkumar"],
    ["Taxi", "taxi"],
  ]),
  jersey("cmvl5tvno00f8hshges8c8r00", "Bad Boys of Dota", "B", "bad-boys-of-dota", [
    ["Borpo", "borpo"],
    ["Puow", "puow"],
    ["DonV", "donv"],
    ["Wish", "wish"],
    ["ZeroSpacee", "zerospacee"],
  ]),
  jersey("cmviy31gw00kyrw22qbpziq18", "PPD", "B", "ppd", [
    ["pseta", "pseta"],
    ["They not like us", "they-not-like-us"],
    ["Gotham", "giribaldi-twitch"],
    ["Rada", "rada"],
    ["nobodyz", "nobodyz"],
  ]),
  jersey("cmvhften30041d4892asku0px", "Duality Gaming", "B", "duality-gaming", [
    ["Cool", "cool"],
    ["gorilla see gorilla do", "gorilla-see-gorilla-do"],
    ["is_o", "is-o"],
    ["Crack Addict", "crack-addict"],
    ["Yamii", "yamii"],
  ]),
  jersey("cmvhaas45002cd489e2z2j1q1", "Big Shrimpin’", "B", "big-shrimpin", [
    ["#1 Frozen Fan", "1-frozen-fan"],
    ["it is", "it-is"],
    ["Kenshiro", "kenshiro"],
    ["Brother Barrett", "brother-barrett"],
    ["Radio Star", "radio-star"],
  ]),
  jersey("cmvh95h4q001jd489obr574lh", "Vegan Squadron", "B", "vegan-squadron", [
    ["Everything He Ain’t", "everything-he-aint"],
    ["llIIIIIlllIIIIII", "lliiiiillliiiiii"],
    ["Mambo", "mambo"],
    ["Creamy Doughnut :P", "creamy-doughnut-p"],
    ["Invictus", "invictus"],
  ]),
  // The Europe league's Season 1 jerseys: eight teams, 39 players, read from
  // the shop and from eu.ggd2l.com/teams on 2026-12-27. The numbers are the
  // players' week 1 positions.
  europeJersey("cmwzcz9k2000311dfwz8j6twq", "Jendex", "jendex", "breakaway", [
    [1, "Mr.C", "mr-c"],
    [2, "WasKO", "wasko"],
    [3, "ЛЫСОК_SSK", "lysok-ssk"],
    [4, "Sicario", "sicario"],
    [5, "Potatolove", "potatolove"],
  ]),
  europeJersey("cmwtudqhg0009vfabnu9ybpl1", "Kouragg's Team", "kouraggs-team", "ivory-cord", [
    [1, "Nerekin", "nerekin"],
    [2, "Kouragg", "kouragg"],
    [3, "ZxcraBB", "zxcrabb"],
    [4, "Ember_Hatteruné", "ember-hatterune"],
    [5, "Satoru Gojo", "satoru-gojo"],
  ]),
  europeJersey("cmwcpv1w4000dldlut0dhku1p", "Cyber Kappa", "cyber-kappa", "shadow-step", [
    [1, "They not like us", "they-not-like-us"],
    [2, "Iceman-", "iceman"],
    [3, "meister", "meister"],
    [4, "Samz", "samz"],
    [5, "DeRizzium", "derizzium"],
  ]),
  europeJersey("cmx4kdedi005711dfq54fmbq4", "Team Vortex", "team-vortex", "carrara", [
    [1, "Vortex.dipal4ik", "vortex-dipal4ik"],
    [2, "pakasonich", "pakasonich"],
    [3, "Vortex.runo_rr", "vortex-runo-rr"],
    [4, "Vortex.Haerozr", "vortex-haerozr"],
    [5, "Frrf", "frrf"],
  ]),
  europeJersey("cmwtbarub0015i21jyf1kvo7z", "St4lk3r's Team", "st4lk3rs-team", "laurel", [
    [1, "St4lk3r", "st4lk3r"],
    [2, "jet", "jet"],
    // Two different players called Chris.
    [3, "Chris", "chris"],
    [4, "DEIZOR⛧", "deizor"],
    [5, "Chris", "chris"],
  ]),
  // Void Vanguards signed no position 4.
  europeJersey("cmw8296kp0002w4wo8hvytp2h", "Void Vanguards", "void-vanguards", "woodgrain", [
    [1, "WAVE雨", "wave"],
    [2, "Horizon", "horizon"],
    [3, "Monk W. I", "monk-w-i"],
    [5, "༒☬Ov3rK!LLed☬༒", "ov3rk-lled"],
  ]),
  europeJersey("cmw83jp8g000ew4wo5bbvndzf", "Tavern Brawlers", "tavern-brawlers", "parquet", [
    [1, "Hardlein", "hardlein"],
    [2, "RETURN OF THE FALCON", "return-of-the-falcon"],
    [3, "My Infant Stole My MMR", "my-infant-stole-my-mmr"],
    [4, "Žába", "zaba"],
    [5, "Rat Class", "rat-class"],
  ]),
  europeJersey("cmwcpunxl0004ldlulpa4bpwm", "LANDODGER", "landodger", "regatta", [
    [1, "let me win", "let-me-win"],
    [2, "Fl1n64n", "fl1n64n"],
    [3, "ajdonker", "ajdonker"],
    [4, "gepanzerterWurm", "gepanzerterwurm"],
    [5, "▬ WifeStealer ▬", "wifestealer"],
  ]),
];

/**
 * A team shows a jersey set when at least this many of its current players are
 * players the set was made for. Three of five is a majority, so two teams in
 * one season can never both claim a set (a player is on one roster), and a
 * team keeps its jerseys through one or two roster changes or Steam renames.
 */
const JERSEY_ROSTER_MATCH_MIN = 3;

/** Steam personas as the merch roster spelled them: case, accents and edge
 *  spaces are not identity ("Bóbr Kurwa" still matches "bobr kurwa"). */
function playerKey(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toLowerCase();
}

/**
 * The jersey set this team wears, or null.
 *
 * Linked by the team's ID first, never by its name: captains and admins can
 * rename a team at any time, and a name match silently dropped a team's
 * jerseys on the first rename (Season 1's "My Team Sucks" was still called
 * "w4tkins's Team" and needed a hand-written alias). The roster match is the
 * fallback for any environment whose Team rows are not the production ones
 * (fixtures, a restored copy): the set's own products name the five players
 * it was made for, so a majority of them on one roster identifies it.
 * A set belongs to one league: the US ones are its Season 2 rosters', the
 * Europe ones its Season 1 rosters'.
 */
export function getTeamJersey(
  team: { id: string; roster: readonly { name: string }[] },
  region: LeagueRegion = LEAGUE_CONFIG.region,
): TeamJersey | null {
  const sets = JERSEYS.filter((jersey) => jersey.region === region);
  const byId = sets.find((jersey) => jersey.teamId === team.id);
  if (byId) return byId;
  const players = new Set(team.roster.map((player) => playerKey(player.name)));
  return (
    sets.find(
      (jersey) =>
        jersey.products.filter((product) => players.has(playerKey(product.player)))
          .length >= JERSEY_ROSTER_MATCH_MIN,
    ) ?? null
  );
}
