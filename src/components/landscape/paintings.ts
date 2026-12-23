import { preload } from "react-dom";

// Keep each header's first paint independent of the animated canvas layers.
// These coordinates must match the ones used by the painter in scene.ts.
const paintings = {
  home: { file: "river-gates", position: "59% 12%" }, // Stone River
  ridge: { file: "windward", position: "72% 45%" }, // Kite Ridge
  crossing: { file: "red-pass", position: "68% 40%" }, // The Red Pass
  match: { file: "guardians", position: "51.5% 15%" }, // The Guardians
  arena: { file: "sunwing", position: "69% 0%" }, // Sunwing Arena
  orchard: { file: "orchard", position: "71% 52%" }, // Amber Narrows
  draft: { file: "council", position: "72% 15%" }, // The Council Table
  inhouse: { file: "landing", position: "67% 28%" }, // Moonlit Landing
  harbor: { file: "harbor", position: "70% 56%" }, // Fleet Harbor
  grove: { file: "grove", position: "71% 44%" }, // Springwater Court
  mill: { file: "mill", position: "70% 43%" }, // Windmill Field
  relay: { file: "relay", position: "68% 39%" }, // Cloud Post
  isles: { file: "isles", position: "74% 38%" }, // Sky Gardens
  beacon: { file: "beacon", position: "74% 36%" }, // The Signal Tower
  forge: { file: "forge", position: "73% 44%" }, // The Ember Forge
  library: { file: "library", position: "71% 83%" }, // Golden Ledger
  heartwood: { file: "heartwood", position: "73% 38%" }, // Heartwood
  summit: { file: "summit", position: "72% 52%" }, // Victory Peak
  trail: { file: "trail", position: "72% 42%" }, // Wayfarer’s Gate
  bells: { file: "bells", position: "73% 52%" }, // Rain Bell
  archive: { file: "archive", position: "69% 38%" }, // Winter Observatory
};

export type LandscapeName = keyof typeof paintings;

/** Preload only the image selected by the header's CSS at this viewport. */
export function preloadLandscape(place: LandscapeName) {
  const { file, position } = paintings[place];
  const full = `/brand/${file}.webp`;
  const small = `/brand/${file}-small.webp`;
  preload(small, { as: "image", fetchPriority: "high", media: "(width < 48rem)" });
  preload(full, { as: "image", fetchPriority: "high", media: "(width >= 48rem)" });
  return { full, small, position };
}
