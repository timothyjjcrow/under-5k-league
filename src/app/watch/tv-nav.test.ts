import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { TvNav, upcomingPath } from "./tv-nav";

const navigation = (current: string) => renderToStaticMarkup(createElement(TvNav, { current }));

it("offers public graphics alongside casting without exposing Studio source links", () => {
  for (const current of ["/watch", upcomingPath, "/watch/studio"]) {
    const html = navigation(current);
    expect(html).toContain('href="/overlay"');
    expect(html).not.toContain("/overlay/channel");
    expect(html).toContain(current === "/watch/studio" ? "Back to TV" : "Stream or cast");
  }
});

it("leaves the replay and caster directory navigation focused on viewing", () => {
  for (const current of ["/watch/archive", "/watch/casters"]) {
    expect(navigation(current)).not.toContain('href="/overlay"');
  }
});
