import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { WrappedStory } from "@/lib/wrapped";
import { WrappedPlayer } from "./wrapped-player";

const story: WrappedStory = {
  season: "Winter", player: "Player", finished: true,
  slides: [
    { slug: "intro", kind: "intro", headline: "From the horn", eyebrow: "Season", stat: "13", unit: "games",
      body: "A new season.", facts: [{ label: "Heroes", value: "7" }] },
    { slug: "moment", kind: "moment", headline: "Worth another look", eyebrow: "Week 2", stat: "20", unit: "assists",
      body: "The winning fight.", facts: [], link: { label: "View box score", href: "/matches/m#game-g" } },
    { slug: "final", kind: "final", headline: "Thanks <player>", eyebrow: "Season", stat: "9", unit: "wins",
      body: "Good game.", facts: [] },
  ],
};

function render(initial = 0) {
  return renderToStaticMarkup(createElement(WrappedPlayer, { story, initial, playerId: "p", seasonId: "s" }));
}

describe("Wrapped player before hydration", () => {
  it("opens the requested slide, with matching download and native links to every chapter", () => {
    const html = render(1);
    expect(html).toContain('data-wrap-slide="moment"');
    expect(html).toContain('data-wrap-playing="false"');
    expect(html).toContain('href="/players/p/wrapped/poster?season=s&amp;slide=moment"');
    expect(html).toContain('download="season-wrapped.png"');
    expect(html).toContain('data-wrap-link="');
    expect(html.match(/aria-current="step"/g)).toHaveLength(1);
    for (const slide of story.slides) {
      expect(html).toContain('href="/players/p/wrapped?season=s&amp;slide=' + slide.slug + '"');
    }
  });
  it("keeps every slide, result and destination readable without JavaScript", () => {
    const transcript = render().split("data-wrap-transcript")[1];
    expect(transcript).toContain("Read all 3 slides");
    expect(transcript).toContain("From the horn");
    expect(transcript).toMatch(/<dt[^>]*>Heroes<\/dt><dd[^>]*>7<\/dd>/);
    expect(transcript).toContain("20 assists");
    expect(transcript).toContain("The winning fight.");
    expect(transcript).toContain('href="/matches/m#game-g"');
    expect(transcript).toContain('href="/players/p/wrapped?season=s&amp;slide=moment#wrapped-player"');
    expect(transcript).toContain("View slide 2");
    expect(transcript).toContain("Thanks &lt;player&gt;");
    expect(render(42)).toContain('data-wrap-slide="intro"');
  });
});
