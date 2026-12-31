import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { UpsetMatch } from "@/lib/upsets";
import { WeekSeries } from "./week-series";

const nowMs = Date.UTC(2026, 5, 12, 18);
const series: UpsetMatch = {
  id: "series", week: 3, phase: "REGULAR", status: "LIVE",
  homeTeamId: "a", awayTeamId: "b", homeScore: 1, awayScore: 0,
  scheduledAt: new Date(nowMs - 60_000), winnerTeamId: null,
};
const render = (changes: Partial<UpsetMatch>) =>
  renderToStaticMarkup(createElement(WeekSeries, {
    matches: [{ ...series, ...changes }],
    teams: new Map([["a", { name: "Alpha" }], ["b", { name: "Bravo" }]]),
    upsets: { tableBefore: () => null, seeds: new Map() },
    nowMs,
  }));

/** The score is one figure a side: read it as a reader does. */
const words = (html: string) => html.replace(/<[^>]+>/g, "");

describe("weekly series", () => {
  it("shows a live or stalled score and distinguishes overdue scheduled matches", () => {
    expect(render({})).toContain("Live now");
    expect(words(render({}))).toContain("1–0");
    const stale = render({ scheduledAt: new Date(nowMs - 7 * 86400_000) });
    expect(stale).toContain("Unfinished");
    expect(stale).not.toContain("Live now");
    expect(words(stale)).toContain("1–0");
    expect(render({ status: "SCHEDULED" })).toContain("Awaiting result");
    expect(render({ status: "SCHEDULED", scheduledAt: null })).toContain("Time TBD");
  });

  it("links to the series and identifies ruled results", () => {
    const html = render({ status: "COMPLETED", forfeit: true, winnerTeamId: "a" });
    expect(html).toContain('href="/matches/series"');
    expect(words(html)).toContain("1–0");
    expect(html).toContain("Ruling");
    expect(html).not.toContain("Live now");
  });
});
