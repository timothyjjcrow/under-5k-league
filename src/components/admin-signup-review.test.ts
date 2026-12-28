import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AdminSignupReview, type SignupReviewRow } from "./admin-signup-review";

const render = (count: number) =>
  renderToStaticMarkup(
    createElement(AdminSignupReview, {
      label: "Eligible players",
      rows: Array.from({ length: count }, (_, i) => ({
        key: `p${i}`, name: `Player ${i}`, team: "", node: `row ${i}`,
      })) as unknown as SignupReviewRow[],
    } as Parameters<typeof AdminSignupReview>[0]),
  );
const phoneHidden = (html: string) => html.match(/<li[^>]*max-md:hidden[^>]*>/g)?.length ?? 0;

describe("a long signup list on a phone", () => {
  it("shows the first twelve and a button for the rest, keeping every row in the page", () => {
    const html = render(20);
    expect(html.match(/data-person-name=/g)).toHaveLength(20);
    expect(phoneHidden(html)).toBe(8);
    expect(html).toMatch(/Show all (<!-- -->)?20/);
  });

  it("leaves a short list alone, so the button never hides three rows", () => {
    const html = render(15);
    expect(phoneHidden(html)).toBe(0);
    expect(html).not.toContain("Show all");
  });
});
