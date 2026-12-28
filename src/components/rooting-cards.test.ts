import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { MatchStream } from "@/lib/match-stream";
import type { RootingGuide, RootingOption, RootingSeries } from "@/lib/rooting";
import type { SimMatch } from "@/lib/simulator";
import { RootingCards } from "./rooting-cards";

const teams = ["Ember", "Storm", "Earth"].map((name) =>
  ({ id: name.toLowerCase(), name, withdrawn: false, groupKey: "A", logoUrl: null }));
const match: SimMatch = {
  id: "m1", week: 3, bestOf: 2, phase: "REGULAR", status: "LIVE",
  homeTeamId: "storm", awayTeamId: "earth", winnerTeamId: null,
  scheduledAt: new Date("2026-10-21T12:00:00Z"), homeScore: 1, awayScore: 0,
};
const draw: RootingOption = {
  score: { homeScore: 1, awayScore: 1 }, recommended: true,
  homePoints: 7, awayPoints: 4, bestRank: 1, worstRank: 2,
  outlook: { total: 3, qualified: 2, qualificationTiebreaker: 1, eliminated: 0,
    seedingTiebreaker: 1, bestRank: 1, worstRank: 3 },
};
const win: RootingOption = {
  ...draw, score: { homeScore: 2, awayScore: 0 }, recommended: false,
  homePoints: 9, awayPoints: 3, bestRank: 2, worstRank: 2,
  outlook: { total: 3, qualified: 1, qualificationTiebreaker: 1, eliminated: 1,
    seedingTiebreaker: 0, bestRank: 2, worstRank: 3 },
};
const series: RootingSeries = { match, options: [draw, win], impact: "qualification" };
const stream: MatchStream = {
  name: "Caster", login: "caster", kind: "commentary",
  match: { id: match.id, home: "Storm", away: "Earth", homeScore: 1, awayScore: 0, bestOf: 2 },
};

function render(items: RootingSeries[], props: Partial<ComponentProps<typeof RootingCards>> = {}) {
  const table = items[0]?.impact === "table";
  const guide: RootingGuide = {
    mode: table ? "table" : "exact", reason: null, focus: "ember", cut: 2,
    groupKey: "A", total: table ? null : 6, series: items,
  };
  return renderToStaticMarkup(createElement(RootingCards, {
    guide, teams, matches: items.map((item) => item.match), focus: "ember", streams: [],
    scoreHref: (id, score) => "/simulator?" + id + "=" + score.homeScore + "-" + score.awayScore,
    ...props,
  }));
}

describe("rooting guide cards", () => {
  it("surfaces a draw, conditional counts and only the score choices supplied by the engine", () => {
    const html = render([series]);
    expect(html).toContain('data-rooting-match="m1"');
    expect(html).toContain("Root for a draw");
    expect(html).toContain("2 of 3 in · Finish A1–A3");
    expect(html).toContain("1 tied for a spot · 1 out");
    expect(html).toContain("Seeding tiebreaker in 1 of 2 qualifying finishes");
    expect(html).toContain('href="/simulator?m1=1-1"');
    expect(html).toContain('href="/simulator?m1=2-0"');
    expect(html).not.toContain('data-rooting-score="0-2"');
    expect(html.replace(/<[^>]*>/g, "")).not.toContain("%");
    expect(html).not.toContain("<form");
  });

  it("links both teams, the fixture and only the verified channels for this series", () => {
    const html = render([series], { streams: [
      stream, { ...stream, login: "wrong", match: { ...stream.match, id: "different" } },
      { ...stream, name: "Support", login: "support", kind: "pov" },
    ] });
    expect(html).toContain('href="/teams/earth"');
    expect(html).toContain('data-team-hue="storm"');
    expect(html).toContain('href="/matches/m1"');
    expect(html).toContain("2026-10-21T12:00:00.000Z");
    expect(html).toContain(">Live<");
    expect(html).toContain(">1–0<");
    expect(html).toContain('href="/watch?match=m1&amp;channel=caster"');
    expect(html).toContain("Watch Caster · Commentary");
    expect(html).toContain("Watch Support · Player POV");
    expect(html).not.toContain("channel=wrong");
    expect(render([series])).not.toContain("data-rooting-watch");
  });

  it("does not infer a favorite from totals and names required winning margins", () => {
    expect(render([{ ...series, options: [{ ...draw, recommended: false }, win] }])).toContain("Depends on the other results");
    const html = render([{ ...series, match: { ...match, bestOf: 3 }, options: [
      { ...win, score: { homeScore: 1, awayScore: 2 } },
      { ...win, score: { homeScore: 2, awayScore: 1 } },
      { ...draw, score: { homeScore: 2, awayScore: 0 } },
    ] }]);
    expect(html).toContain("Root for Storm to win 2–0");
  });

  it("distinguishes a seeding effect from a qualification change", () => {
    const inField = { total: 1, qualified: 1, qualificationTiebreaker: 0, eliminated: 0, seedingTiebreaker: 0 };
    const html = render([{ ...series, impact: "seeding", options: [
      { ...draw, outlook: { ...inField, bestRank: 1, worstRank: 1 } },
      { ...win, outlook: { ...inField, bestRank: 2, worstRank: 2 } },
    ] }]);
    expect(html).toContain("Seeding only");
    expect(html).toContain("Finish A1");
    expect(html).toContain("Finish A2");
    // Both ends qualify, so the word tells the two scores apart from nothing.
    expect(html).not.toContain("Qualified");
  });

  it("restricts large projections to standings and points, without promising a playoff outcome", () => {
    const html = render([{ ...series, impact: "table", options: [draw, win].map((option) =>
      ({ ...option, outlook: null, recommended: false })) }]);
    expect(html).toContain("Home 7 pts · Away 4 pts");
    expect(html).toContain("Table position A1–A2");
    expect(html).not.toContain("Root for");
    expect(html).not.toContain("qualified");
    expect(html).not.toContain(" of 3 in");
  });

  it("puts live coverage first when there are more games than fit", () => {
    const html = render(["2", "3", "4", "m1"].map((id) =>
      ({ ...series, match: { ...match, id } })), { streams: [stream] });
    const [open, folded] = html.split("<details data-rooting-more");
    expect(open).toContain('href="/watch?match=m1&amp;channel=caster"');
    expect(open).not.toContain('href="/matches/4"');
    expect(folded).toContain("1 more game that could matter");
    expect(folded).toContain('href="/matches/4"');
  });

  it("keeps every game reachable and opens on the three that matter most", () => {
    const neutral: RootingSeries = { ...series, impact: "none", options: [win] };
    const html = render([neutral]);
    expect(html).toContain("None of the other series");
    expect(html).toContain("<details data-rooting-neutral");
    expect(html).toContain('href="/matches/m1"');
    const busy = render([neutral, ...["2", "3", "4", "5"].map((id) =>
      ({ ...series, match: { ...match, id } }))]);
    expect(busy.match(/data-rooting-match=/g)).toHaveLength(5);
    const open = busy.split("<details")[0];
    expect(open.match(/data-rooting-match=/g)).toHaveLength(3);
    expect(open).not.toContain('href="/matches/m1"');
    expect(open).not.toContain('href="/matches/5"');
    expect(render([series], { focus: "storm" })).toBe("");
  });
});
