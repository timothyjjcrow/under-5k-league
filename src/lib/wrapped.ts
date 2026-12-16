export type WrappedSlide = {
  slug: string;
  kind: "intro" | "record" | "heroes" | "moment" | "partners" | "rivals" | "honors" | "final";
  eyebrow: string;
  headline: string;
  stat: string;
  unit: string;
  body: string;
  facts: { label: string; value: string }[];
  link?: { href: string; label: string };
};
export type WrappedStory = { player: string; season: string; finished: boolean; slides: WrappedSlide[] };

export function wrappedPath(id: string, seasonId: string, slide?: string | null) {
  const params = new URLSearchParams({ season: seasonId });
  if (slide) params.set("slide", slide);
  return "/players/" + encodeURIComponent(id) + "/wrapped?" + params;
}

export function wrappedPosterPath(id: string, seasonId: string, slide: string) {
  return "/players/" + encodeURIComponent(id) + "/wrapped/poster?" + new URLSearchParams({ season: seasonId, slide });
}

export const wrappedColors = {
  intro: ["#ffbc65", "#702642"], record: ["#69f6ce", "#0c535a"],
  heroes: ["#cab5ff", "#412466"], moment: ["#ffd481", "#6d3422"],
  partners: ["#83d3fe", "#134576"], rivals: ["#ffa68e", "#701434"],
  honors: ["#ffe2a6", "#494118"], final: ["#7dfcd4", "#125357"],
} as const;
