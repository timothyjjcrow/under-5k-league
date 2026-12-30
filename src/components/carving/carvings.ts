import { preload } from "react-dom";

/** A flame off to the side of the carving, in fractions of the picture:
 * x, y, how far its light reaches and how strong it is. */
export type Fire = readonly [x: number, y: number, reach: number, strength: number];

/** What drifts through the air in front of a carving, how many, and for oak
 * leaves and embers the part of the picture they come from. */
export type Loose = readonly [
  kind: "oak" | "ember" | "spray" | "mist" | "snow" | "star",
  count: number,
  from?: number,
  to?: number,
];

/** What passes over a carving. Each page has the few that suit its land, so
 * no page is ever busy (weather.ts). */
export type Air = {
  /** The near and far wood shift as the reader's pointer or page moves. */
  look?: true;
  /** How much mist lies in the hollows. */
  mist?: number;
  /** Pearl stars set into the sky, always or only by moonlight. */
  stars?: "always" | "night";
  /** A low sun crosses, and the mist clears as it climbs. */
  sun?: true;
  lightning?: true;
  /** How many, and the part of the picture they keep to. */
  flies?: readonly [count: number, from: number, to: number, when?: "night"];
  /** What a gust carries across, and how many. */
  gust?: readonly [kind: "oak" | "snow" | "sand", count: number];
};

export type CarvingArt = {
  /** The name its files share in /brand/carved. */
  file: string;
  /** CSS background positions: the part to keep when the picture is cropped,
   * on a wide screen and on a phone. The live drawing uses the same ones. */
  at: string;
  smallAt: string;
  fires: readonly [Fire, Fire];
  smallFires: readonly [Fire, Fire];
  /** How fast the opal runs, and along which way it breaks up. */
  pace: number;
  across: readonly [number, number];
  /** How strongly the red wood glows, like embers. */
  ember: number;
  /** Whether the grain of the sky drifts. */
  sky: boolean;
  /** Raises the bar for "this is opal" where pale wood catches blue light. */
  pale: number;
  loose: readonly Loose[];
  air: Air;
};

const across = [11, 17] as const;

/** One carved landscape for each part of the site. They share the woods of the league logo and
 * have no people in them. */
export const carvings = {
  // A river of opal running out of the mountains under a red wood sun.
  home: {
    file: "valley",
    at: "50% 40%",
    smallAt: "54% 50%",
    fires: [[0.6, 0.3, 0.36, 1.5], [0.4, 0.62, 0.34, 1.1]],
    smallFires: [[0.58, 0.3, 0.32, 1.6], [0.46, 0.6, 0.3, 1.1]],
    pace: 1,
    across,
    ember: 0.32,
    sky: true,
    pale: 0,
    loose: [["ember", 12]],
    air: { look: true, sun: true, mist: 0.75, stars: "night", flies: [6, 0, 1, "night"] },
  },
  // A storm coast, its waves bent from strips of walnut and oak.
  schedule: {
    file: "coast",
    at: "50% 35%",
    smallAt: "61% 50%",
    fires: [[0.52, 0.36, 0.36, 1.5], [0.84, 0.25, 0.3, 1.2]],
    smallFires: [[0.52, 0.36, 0.32, 1.6], [0.7, 0.25, 0.3, 1.1]],
    pace: 0.9,
    across,
    ember: 0.6,
    sky: true,
    pale: 0,
    loose: [["spray", 34]],
    air: { lightning: true, stars: "always" },
  },
  // A living valley and a burnt one, with an opal river between them.
  match: {
    file: "two-lands",
    at: "50% 40%",
    smallAt: "50% 50%",
    fires: [[0.3, 0.4, 0.34, 1.4], [0.7, 0.4, 0.34, 1.3]],
    smallFires: [[0.4, 0.4, 0.3, 1.5], [0.62, 0.4, 0.3, 1.3]],
    pace: 1,
    across,
    ember: 2,
    sky: true,
    pale: 0,
    loose: [["oak", 3, 0.05, 0.27], ["ember", 20, 0.58, 0.98]],
    // Life keeps to the living side. Only the wind crosses the river.
    air: { flies: [8, 0.02, 0.47], gust: ["oak", 11] },
  },
  // One team: a canyon of stacked woods, with a waterfall of opal slivers.
  team: {
    file: "falls",
    at: "50% 30%",
    smallAt: "77% 50%",
    fires: [[0.68, 0.35, 0.34, 1.5], [0.36, 0.36, 0.34, 1.1]],
    smallFires: [[0.67, 0.35, 0.32, 1.6], [0.5, 0.3, 0.3, 1.1]],
    pace: 1.6,
    across: [44, 1.5],
    ember: 0.5,
    sky: false,
    pale: 0,
    loose: [["mist", 34]],
    air: { look: true, mist: 0.9 },
  },
  // Bands of opal curving through a dark burl sky, over ash wood peaks.
  players: {
    file: "northern-lights",
    at: "50% 25%",
    smallAt: "61% 50%",
    fires: [[0.6, 0.3, 0.36, 1.5], [0.3, 0.45, 0.34, 1.1]],
    smallFires: [[0.6, 0.3, 0.32, 1.6], [0.45, 0.45, 0.3, 1.1]],
    pace: 0.75,
    across,
    ember: 0,
    sky: true,
    pale: 0.14,
    loose: [["snow", 46], ["star", 1]],
    air: { look: true, stars: "always", gust: ["snow", 46] },
  },
  // Every team, and the standins: sea cliffs around a bay of opal.
  teams: {
    file: "bay",
    at: "50% 56%",
    smallAt: "72% 50%",
    fires: [[0.66, 0.34, 0.36, 1.5], [0.38, 0.5, 0.34, 1.1]],
    smallFires: [[0.68, 0.34, 0.32, 1.6], [0.52, 0.5, 0.3, 1.1]],
    pace: 0.7,
    across,
    ember: 0,
    sky: true,
    pale: 0,
    loose: [],
    air: { look: true, mist: 0.8, flies: [6, 0.3, 1] },
  },
  // The auction: opal crystals standing in a cavern.
  draft: {
    file: "cavern",
    at: "50% 40%",
    smallAt: "70% 50%",
    fires: [[0.58, 0.4, 0.34, 1.5], [0.86, 0.5, 0.3, 1.2]],
    smallFires: [[0.6, 0.4, 0.3, 1.6], [0.76, 0.5, 0.3, 1.1]],
    pace: 0.4,
    across,
    ember: 0,
    sky: false,
    pale: 0,
    loose: [["ember", 10]],
    air: { look: true, mist: 0.6 },
  },
  // The record of past seasons: a glacier under the highest peak.
  history: {
    file: "glacier",
    at: "50% 18%",
    smallAt: "72% 50%",
    fires: [[0.6, 0.3, 0.36, 1.5], [0.36, 0.5, 0.34, 1.1]],
    smallFires: [[0.62, 0.3, 0.32, 1.6], [0.52, 0.5, 0.3, 1.1]],
    pace: 0.6,
    across,
    ember: 0.25,
    sky: true,
    pale: 0.1,
    loose: [["snow", 24]],
    air: { look: true, stars: "always" },
  },
  // Pick'em and fantasy: night over the dunes.
  games: {
    file: "dunes",
    at: "50% 6%",
    smallAt: "90% 50%",
    fires: [[0.5, 0.36, 0.36, 1.5], [0.8, 0.36, 0.32, 1.2]],
    smallFires: [[0.5, 0.36, 0.32, 1.6], [0.7, 0.36, 0.3, 1.1]],
    pace: 1,
    across,
    ember: 0,
    sky: true,
    pale: 0,
    loose: [["star", 1]],
    air: { stars: "always", gust: ["sand", 60] },
  },
  // One player: a great tree with its roots in an opal lake.
  profile: {
    file: "great-tree",
    at: "50% 45%",
    smallAt: "46% 50%",
    fires: [[0.42, 0.36, 0.36, 1.5], [0.76, 0.5, 0.34, 1.2]],
    smallFires: [[0.4, 0.36, 0.32, 1.6], [0.56, 0.6, 0.3, 1.1]],
    pace: 0.6,
    across,
    ember: 0,
    sky: true,
    pale: 0,
    loose: [["oak", 2, 0.18, 0.6]],
    air: { flies: [7, 0, 0.6], gust: ["oak", 9] },
  },
  // Hero stats: rivers of red wood running down a volcano.
  heroes: {
    file: "volcano",
    at: "50% 26%",
    smallAt: "68% 50%",
    fires: [[0.6, 0.34, 0.38, 1.9], [0.34, 0.5, 0.36, 1.4]],
    smallFires: [[0.6, 0.34, 0.34, 1.9], [0.5, 0.52, 0.32, 1.4]],
    pace: 0.8,
    across,
    ember: 2,
    sky: true,
    pale: 0,
    loose: [["ember", 20, 0.5, 0.86]],
    air: { look: true, lightning: true },
  },
  // The guide, the rules and the news: a stream down a forest gorge.
  guide: {
    file: "gorge",
    at: "50% 40%",
    smallAt: "62% 50%",
    fires: [[0.6, 0.36, 0.36, 1.5], [0.3, 0.5, 0.34, 1.1]],
    smallFires: [[0.58, 0.36, 0.32, 1.6], [0.44, 0.5, 0.3, 1.1]],
    pace: 1.3,
    across,
    ember: 0,
    sky: false,
    pale: 0,
    loose: [["oak", 2, 0.05, 0.35]],
    air: { look: true, mist: 0.7, flies: [8, 0, 1] },
  },
  // Inhouse: ten standing stones, one for each player, around an opal pool.
  inhouse: {
    file: "stones",
    at: "50% 34%",
    smallAt: "76% 50%",
    fires: [[0.67, 0.36, 0.38, 1.9], [0.42, 0.55, 0.36, 1.4]],
    smallFires: [[0.67, 0.36, 0.34, 1.9], [0.5, 0.55, 0.32, 1.4]],
    pace: 0.5,
    across,
    ember: 0,
    sky: true,
    pale: 0,
    loose: [["star", 1]],
    air: { look: true, stars: "always", mist: 0.6, flies: [8, 0.4, 0.98] },
  },
  // Signing in, and the inhouse games already played: an opal moon over a
  // dark lake.
  lake: {
    file: "lake",
    at: "50% 30%",
    smallAt: "80% 50%",
    fires: [[0.64, 0.4, 0.38, 1.9], [0.9, 0.72, 0.34, 1.6]],
    smallFires: [[0.64, 0.4, 0.34, 1.9], [0.8, 0.72, 0.32, 1.6]],
    pace: 0.35,
    across,
    ember: 0.4,
    sky: true,
    pale: 0,
    loose: [["star", 1]],
    air: { look: true, stars: "always", mist: 0.7, flies: [6, 0.4, 1] },
  },
} as const satisfies Record<string, CarvingArt>;

export type CarvingName = keyof typeof carvings;

/** A phone gets a lighter copy of everything. Matches carving.module.css. */
export const SMALL_CARVING = "(width < 48rem)";

const folder = "/brand/carved/";

/** The picture already lit, which is all a reader without the movement gets. */
export function stillFiles(place: CarvingName) {
  const { file } = carvings[place];
  return { full: `${folder}${file}.webp`, small: `${folder}${file}-small.webp` };
}

/** What the live firelight needs: the unlit wood, how far down the river each
 * spot is, the sky, the opal's halo and the depth, and the loose leaves. */
export function litFiles(place: CarvingName, small: boolean) {
  const { file } = carvings[place];
  return {
    wood: `${folder}${file}-wood${small ? "-small" : ""}.webp`,
    river: `${folder}${file}-river.webp`,
    depth: `${folder}${file}-depth.webp`,
    leaves: `${folder}oak-leaves.webp`,
  };
}

/** Preload only the still this viewport shows. */
export function preloadCarving(place: CarvingName) {
  const { full, small } = stillFiles(place);
  preload(small, { as: "image", fetchPriority: "high", media: SMALL_CARVING });
  preload(full, { as: "image", fetchPriority: "high", media: "(width >= 48rem)" });
  return { full, small };
}
