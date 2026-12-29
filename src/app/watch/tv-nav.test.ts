import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { StreamNav, TvNav, upcomingPath } from "./tv-nav";

const links = (html: string) => [...html.matchAll(/href="([^"]+)"/g)].map(match => match[1]);

it("gives every way to watch a tab, and streaming one door", () => {
  for (const current of ["/watch", upcomingPath, "/watch/archive", "/watch/archive?type=clips", "/watch/casters"]) {
    const html = renderToStaticMarkup(createElement(TvNav, { current }));
    expect(links(html)).toEqual(["/watch", upcomingPath, "/watch/archive", "/watch/archive?type=clips", "/watch/casters", "/watch/studio"]);
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
    expect(html).toContain("Stream a match");
  }
});

it("puts going live and the OBS graphics side by side without exposing a private source", () => {
  for (const current of ["live", "graphics"] as const) {
    expect(links(renderToStaticMarkup(createElement(StreamNav, { current })))).toEqual(["/watch/studio", "/overlay", "/watch"]);
  }
  expect(links(renderToStaticMarkup(createElement(StreamNav, { current: "live", match: "m1" })))).toContain("/overlay?match=m1");
});
