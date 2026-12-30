import { preload } from "react-dom";

// Keep the first paint independent of the animated canvas layers. These
// coordinates must match the ones used by the painter in scene.ts.
const full = "/brand/landing.webp";
const small = "/brand/landing-small.webp";
const position = "67% 28%";

/** Preload only the image this viewport shows. */
export function preloadLandscape() {
  preload(small, { as: "image", fetchPriority: "high", media: "(width < 48rem)" });
  preload(full, { as: "image", fetchPriority: "high", media: "(width >= 48rem)" });
  return { full, small, position };
}
