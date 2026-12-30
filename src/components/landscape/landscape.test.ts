import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { Landscape } from "./landscape";
import { InhouseRoom } from "../inhouse-room";

vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));
vi.mock("./scene", () => {
  throw new Error("The initial render must not import the canvas painters");
});

describe("landscape first paint", () => {
  it("matches the image hints to the two responsive CSS backgrounds", () => {
    const html = renderToStaticMarkup(createElement(Landscape));
    const hints = html.match(/<link [^>]*rel="preload"[^>]*>/g) ?? [];
    expect(hints).toHaveLength(2);
    for (const [size, suffix, query] of [
      ["small", "-small", "(width &lt; 48rem)"],
      ["full", "", "(width &gt;= 48rem)"],
    ]) {
      const url = `/brand/landing${suffix}.webp`;
      const hint = hints.find((tag) => tag.includes(`href="${url}"`));
      expect(hint).toContain('as="image"');
      expect(hint).toContain('fetchPriority="high"');
      expect(hint).toContain(`media="${query}"`);
      expect(html).toContain(`--${size}-painting:url(&quot;${url}&quot;)`);
    }
    expect(html).toContain('data-playing="false"');
  });

  it("starts the guest queue backdrop before the first poll and skips it for a possible live lobby", () => {
    const guest = renderToStaticMarkup(createElement(InhouseRoom));
    const member = renderToStaticMarkup(createElement(InhouseRoom, {
      initialEligibility: {
        userId: "player",
        checkedAt: 0,
        fixedMmr: null,
        joinRefusal: null,
        mmrHint: null,
      },
    }));
    expect(guest).toContain('href="/brand/carved/stones-small.webp"');
    expect(guest).toContain('href="/brand/carved/stones.webp"');
    expect(member).not.toContain("/brand/carved/");
  });
});
