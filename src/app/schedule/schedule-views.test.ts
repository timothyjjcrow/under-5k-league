import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..", "..", "..");
const read = (path: string) => readFileSync(join(ROOT, path), "utf8");

describe("the schedule views", () => {
  // Each view is a tab. An old link to a section has to open the view that
  // holds it, so every section a link can name is one the page reveals.
  it("reveals every section other pages link to", () => {
    const page = read("src/app/schedule/page.tsx");
    const reveal = page.slice(page.indexOf("<SectionHashReveal"), page.indexOf("<ScheduleHeader\n        title={\n"));
    for (const id of [
      "streams", "standings", "standings-table", "head-to-head", "playoff-analysis", "fixtures",
      "this-week", "playoff-bracket", "tiebreakers", "sim-rooting", "sim-bracket",
    ]) expect(reveal, id).toContain(`"${id}"`);
    expect(page).not.toContain("<SectionNav");
  });

  // What if is a set of possible scores, so it must never cost the server a
  // projection: the board loads and works in the browser alone.
  it("works What if out in the browser", () => {
    expect(read("src/components/what-if/what-if.tsx")).toMatch(/dynamic\(\(\) => import\("\.\/board"\), \{\s+ssr: false/);
    expect(read("src/app/schedule/page.tsx")).not.toMatch(/projectScenario|rootingGuide\(/);
  });
});

describe("the section jump bar", () => {
  it("stops every hash-driven reveal when a page turns followHash off", () => {
    // The bar itself: SectionHashReveal, above it, always follows the hash.
    const file = read("src/components/section-nav.tsx");
    const nav = file.slice(file.indexOf("export function SectionNav("));
    expect(nav).toContain("followHash = true,");
    const resolve = nav.slice(nav.indexOf("const resolveHash = () => {"));
    expect(resolve.slice(0, resolve.indexOf("\n    };"))).toMatch(
      /^const resolveHash = \(\) => \{\s+if \(!followHash\) return;/,
    );
    // Every after-load reveal is registered only while following the hash.
    const start = nav.indexOf("if (followHash) {");
    const registration = nav.slice(start, nav.indexOf("\n    }", start));
    for (const call of [
      'if (document.readyState === "complete") revealAfterPaint();',
      'window.addEventListener("load", revealAfterPaint, { once: true });',
      "void document.fonts.ready.then(revealAfterPaint);",
    ]) {
      expect(registration).toContain(call);
      expect(nav.split(call)).toHaveLength(2);
    }
    expect(nav).toContain("[items, openNested, followHash, firstVisible]");
  });

  // It landed between a press and its release and swallowed the click.
  it("never moves the page again once the reader has pressed or scrolled", () => {
    const file = read("src/components/section-nav.tsx");
    expect(file).toContain('["pointerdown", "wheel", "keydown"]');
    const reveals = file.split("const revealAfterPaint = () => {").slice(1);
    expect(reveals).toHaveLength(2);
    for (const body of reveals)
      expect(body.slice(0, body.indexOf("revealSection("))).toContain("if (!mounted || reader.acted) return;");
  });
});
