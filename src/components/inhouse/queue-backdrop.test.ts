import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { InhouseRoom } from "../inhouse-room";

vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));

describe("the queue's carving", () => {
  it("starts for a guest before the first poll and skips a possible live lobby", () => {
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
