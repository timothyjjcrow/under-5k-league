import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

describe("global reduced-motion fallback", () => {
  it("neutralizes future component animations and transitions", () => {
    const css = readFileSync(
      path.resolve(process.cwd(), "src/app/globals.css"),
      "utf8",
    );
    expect(css).toMatch(
      /prefers-reduced-motion:\s*reduce[\s\S]*?animation-duration:\s*0\.01ms\s*!important/,
    );
    // Even a sub-frame transition or delay on every element can leave
    // breakpoint layout one frame behind a section jump on rotation.
    expect(css).toMatch(
      /prefers-reduced-motion:\s*reduce[\s\S]*?transition-duration:\s*0s\s*!important;\s*transition-delay:\s*0s\s*!important/,
    );
  });
});
