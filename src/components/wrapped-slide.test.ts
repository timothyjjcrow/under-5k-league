import { readFileSync, statSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { wrappedColors, type WrappedSlide, type WrappedStory } from "@/lib/wrapped";
import { WrappedSlideArt } from "./wrapped-slide";

function render(fields: Partial<WrappedSlide> = {}, finished = true) {
  const slide: WrappedSlide = {
    kind: "record", slug: "record", eyebrow: "The scoreboard", headline: "Radiant or Dire?",
    body: "Eight games played.", stat: "6W 2L", unit: "game record",
    facts: [{ label: "Radiant", value: "4W 1L" }, { label: "Win rate", value: "75%" }],
    link: { href: "/matches/1", label: "Open box score" }, ...fields,
  };
  const story: WrappedStory = { player: "Sam", season: "Spring", slides: [slide], finished };
  return renderToStaticMarkup(createElement(WrappedSlideArt, { slide, story }));
}

describe("Season Wrapped slide art", () => {
  it("renders the story copy and facts without depending on playback controls", () => {
    const html = render();
    expect(html).toContain("The scoreboard");
    expect(html).toMatch(/<h2[^>]*>Radiant or Dire\?<\/h2>/);
    expect(html).toContain("Eight games played.");
    expect(html).toContain("6W 2L");
    expect(html).toContain("game record");
    expect(html).toMatch(/<dt>Win rate<\/dt><dd[^>]*>75%<\/dd>/);
    expect(html).not.toMatch(/<(a|button|video|canvas)\b/);
    expect(html).not.toContain("Open box score");
  });

  it("shows the selected portrait and links each recent result to the right box score", () => {
    const html = render({ heroId: 2, kind: "moment" });
    expect(html).toContain('data-portrait="Axe"');
    expect(html).toContain("/heroes/axe.png");
    expect(render({ heroId: 9999 })).not.toContain("data-portrait=");
    const record = render({ results: [
      { heroId: 2, won: true, kda: "6/1/10", href: "/matches/m#game-a" },
      { heroId: 5, won: false, kda: "1/3/8", href: "/matches/m#game-b" },
    ] });
    expect(record).toContain('href="/matches/m#game-a"');
    expect(record).toContain("Win · Axe · 6/1/10 · Open box score");
    expect(record).toContain('href="/matches/m#game-b"');
    expect(record).toContain("Loss · Crystal Maiden · 1/3/8 · Open box score");
  });

  it("uses an accurate win arc only on explicit game records", () => {
    for (const [stat, gap] of [["6W 2L", 25], ["0W 1L", 100], ["12W 0L", 0]] as const) {
      expect(render({ stat })).toContain('stroke-dashoffset="' + gap + '"');
    }
    for (const stat of ["0W 0L", "7", "13/2/12", "13h 50m", "7.0"]) {
      expect(render({ stat })).not.toContain('stroke-dasharray="100 100"');
    }
  });

  it("uses a distinct local landscape and the public poster palette per chapter", () => {
    const assets = new Set<string>();
    for (const kind of Object.keys(wrappedColors) as WrappedSlide["kind"][]) {
      const html = render({ kind, slug: kind });
      const asset = html.match(/\/brand\/[\w/-]+-small\.webp/)?.[0];
      expect(asset).toBeDefined();
      const preload = html.match(/<link [^>]+>/)?.[0];
      expect(preload).toContain('rel="preload"');
      expect(preload).toContain('href="' + asset + '"');
      expect(statSync("public" + asset).isFile()).toBe(true);
      assets.add(asset!);
      expect(html).toContain(wrappedColors[kind][0]);
      expect(html).toContain(wrappedColors[kind][1]);
    }
    expect(assets.size).toBe(Object.keys(wrappedColors).length);
  });

  it("keeps characters as text and omits the facts section when empty", () => {
    const html = render({ headline: "A&B <img onerror=alert(1)>", facts: [] }, false);
    expect(html).toContain("A&amp;B &lt;img onerror=alert(1)&gt;");
    expect(html).not.toMatch(/<(dl|img)\b/);
  });

  it("opts into finite transitions only with motion allowed", () => {
    const css = readFileSync("src/components/wrapped-slide.module.css", "utf8");
    const motion = css.indexOf("@media (prefers-reduced-motion: no-preference)");
    expect(motion).toBeGreaterThan(0);
    expect(css.slice(0, motion)).not.toMatch(/\banimation:/);
    expect(css).not.toMatch(/\binfinite\b/);
  });
});
