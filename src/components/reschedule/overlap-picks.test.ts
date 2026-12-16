import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { OverlapPicks, topOverlapPicks, type OverlapSuggestions } from "./overlap-picks";

const options = [50, 40, 60, 20].map((ts, i) => ({
  ts, shared: 8, seats: 10, available: 8 - i,
  parts: { day: "Fri", date: "Dec 18", time: "8:00 PM" },
}));

function render(overlaps?: OverlapSuggestions, picked: number[] = []) {
  return renderToStaticMarkup(createElement(OverlapPicks, {
    overlaps, picked, toggle: () => {}, select: () => {},
  }));
}

describe("shared availability suggestions", () => {
  it("chooses the three highest ranked distinct options and then orders them for the proposal", () => {
    const ranked = [options[0], ...options];
    expect(topOverlapPicks(ranked, [])).toEqual({ times: [40, 50, 60], replaces: false, unchanged: false });
    expect(ranked.map(o => o.ts)).toEqual([50, 50, 40, 60, 20]);
  });

  it("only requests replacement confirmation for picks that would be lost", () => {
    expect(topOverlapPicks(options, [50]).replaces).toBe(false);
    expect(topOverlapPicks(options, [40, 50, 60]).unchanged).toBe(true);
    expect(topOverlapPicks(options, [20, 40, 50])).toMatchObject({ replaces: true, unchanged: false });
    expect(topOverlapPicks(options.slice(0, 1), [80])).toEqual({ times: [50], replaces: true, unchanged: false });
  });

  it("links to private hours without exposing small-group counts when no suggestions qualify", () => {
    for (const html of [render(), render({ minutes: 90, options: [] })]) {
      expect(html).toContain('href="/me/availability"');
      expect(html).not.toMatch(/data-overlap-|seats|button/);
    }
  });

  it("renders only aggregate estimates and never submits a time on click", () => {
    const rows = options.map(o => ({ ...o, names: ["Someone private"], zone: "Etc/Private" }));
    const html = render({ minutes: 150, options: rows });
    expect(html).toContain('href="/me/availability"');
    expect(html).toContain("8 of 10 seats opted in");
    expect(html).toContain("7 of 8 free");
    expect(html).toContain("2 hr 30 min");
    expect(html).toContain("Picking a time casts no votes");
    expect(html).toContain("Use top 3");
    expect(html).not.toMatch(/Someone private|Etc\/Private|<input|submit|%/);
    expect(html.match(/<button type="button"/g)).toHaveLength(5);
    expect(html.match(/data-overlap-slot=/g)).toHaveLength(4);
  });

  it("keeps selected slots enabled at the limit so captains can change their minds", () => {
    const html = render({ minutes: 120, options }, [40, 50, 60]);
    expect(html).toContain("2 hr.");
    const buttons = html.match(/<button[^>]+>/g)!;
    expect(buttons.filter(s => s.includes('aria-pressed="true"') && !s.includes(" disabled="))).toHaveLength(3);
    expect(buttons.find(s => s.includes('data-overlap-slot="20"'))).toContain(" disabled=");
    expect(buttons.find(s => s.includes("data-overlap-top"))).toContain(" disabled=");
  });
});
