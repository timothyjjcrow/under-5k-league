import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { sourceFile } from "../../test/support/source-files";
import { Matchup, SeriesScore, matchupResult } from "./matchup";

const home = { id: "a", name: "Alpha" };
const away = { id: "b", name: "The Couriers of Catastrophe With Very Long Name" };
/** `createElement` takes the children apart from the props. */
type Props = Parameters<typeof Matchup>[0];
const words = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

describe("Matchup", () => {
  it("reads home, the score, then away, in every layout", () => {
    for (const layout of ["card", "compact", "line"] as const) {
      const html = renderToStaticMarkup(
        createElement(Matchup, { home, away, layout, homeNote: "#1", awayNote: "#4" } as Props, "vs"),
      );
      expect(words(html)).toMatch(/Alpha #1 vs .*The Couriers of Catastrophe With Very Long Name #4$/);
      // A long name breaks inside its own third instead of widening the page.
      expect(html).toContain("grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]");
      expect(html.match(/\[overflow-wrap:anywhere\]/g)).toHaveLength(2);
    }
  });

  it("dims only the side that lost, and neither while the result is open or hidden", () => {
    const dimmed = (result: Parameters<typeof Matchup>[0]["result"]) =>
      (renderToStaticMarkup(createElement(Matchup, { home, away, result } as Props, "x")).match(/opacity-70/g) ?? []).length;
    expect(dimmed("home")).toBe(1);
    expect(dimmed("away")).toBe(1);
    expect(dimmed("draw")).toBe(0);
    expect(dimmed(null)).toBe(0);
  });
});

describe("SeriesScore", () => {
  const score = (props: Partial<Parameters<typeof SeriesScore>[0]>) =>
    renderToStaticMarkup(createElement(SeriesScore, { home: 2, away: 1, result: "home", ...props }));

  it("prints the winner's figure in gold, and a live score in the live colour", () => {
    expect(score({})).toMatch(/<span class="text-accent">2<\/span>.*<span class="text-muted">1<\/span>/);
    expect(score({ result: "away" })).toMatch(/<span class="text-muted">2<\/span>.*<span class="text-accent">1<\/span>/);
    expect(score({ result: null, live: true }).match(/text-danger-soft/g)).toHaveLength(2);
    expect(score({ result: "draw" })).not.toContain("text-accent");
  });

  it("names the winner from a match row's flags", () => {
    expect(matchupResult({ homeWin: true, awayWin: false })).toBe("home");
    expect(matchupResult({ homeWin: false, awayWin: true })).toBe("away");
    expect(matchupResult({ homeWin: false, awayWin: false })).toBe("draw");
  });
});

// The page's glow is a gradient one screen tall. Repeating down the page, its
// cut-off top edge drew a faint line across whatever sat a screen lower.
it("paints the page's glow once", () => {
  const css = sourceFile("src/app/globals.css").text;
  const glow = css.slice(css.indexOf("radial-gradient("));
  expect(glow.slice(0, glow.indexOf("}"))).toContain("no-repeat");
});
