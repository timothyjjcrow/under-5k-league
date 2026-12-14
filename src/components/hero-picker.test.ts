import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { HEROES } from "@/lib/heroes";
import { HeroPicker, heroChoiceProblem } from "./hero-picker";

const render = (props: Parameters<typeof HeroPicker>[0]) =>
  renderToStaticMarkup(createElement(HeroPicker, props));

describe("HeroPicker suggestions", () => {
  it("allows exactly 200 characters including separators and rejects a pick the server would drop", () => {
    expect(heroChoiceProblem("a".repeat(195), "Axe")).toBeNull();
    expect(heroChoiceProblem("a".repeat(196), "Axe")).toContain("200 characters");
    const names = HEROES.map(h => h.name).sort((a, b) => b.length - a.length).slice(0, 12);
    expect(heroChoiceProblem(names.slice(0, 11).join(", "), names[11])).toContain(names[11]);
    const existing = names.join(", ");
    expect(render({ name: "favoriteHeroes", defaultValue: existing })).toContain(`value="${existing.replaceAll("'", "&#x27;")}"`);
  });

  it("offers most-played heroes as one-tap adds without selecting them", () => {
    // Axe (2), Pudge (14), Lion (26)
    const html = render({ name: "favoriteHeroes", suggestions: [2, 14, 26] });
    expect(html).toContain("Most played (pubs):");
    for (const hero of ["Axe", "Pudge", "Lion"]) {
      expect(html).toContain(`aria-label="Add ${hero}"`);
    }
    // Nothing is pre-selected: the submitted value stays empty.
    expect(html).toMatch(/<input type="hidden" name="favoriteHeroes" value=""\/>/);
  });

  it("hides a suggestion already picked, and the row when none are left", () => {
    const some = render({
      name: "favoriteHeroes",
      defaultValue: "Axe",
      suggestions: [2, 14],
    });
    expect(some).not.toContain('aria-label="Add Axe"');
    expect(some).toContain('aria-label="Add Pudge"');

    const none = render({ name: "favoriteHeroes", suggestions: [] });
    expect(none).not.toContain("Most played (pubs):");
  });
});
