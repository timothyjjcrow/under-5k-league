import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { TvGuide } from "@/lib/tv-guide";
import type { TvStream } from "@/lib/tv-selection";
import { ChannelGuide } from "./channel-guide";
import { InvitationDetails, seriesPresets } from "./multiview";

const first = { id: "a", home: "Alpha", away: "Bravo", homeScore: 1, awayScore: 0, bestOf: 3 };
const second = { ...first, id: "b", home: "Charlie", away: "Delta" };
const team = (name: string) => ({ name, id: name.toLowerCase(), logoUrl: null });
const guide: TvGuide = {
  seasonName: "Current", seasonId: "season", groups: [],
  fixtures: [first, second].map(match => ({
    id: match.id, home: team(match.home), away: team(match.away), bestOf: 3,
    scheduledAt: "2026-12-18T23:00:00.000Z", scheduledLabel: "Friday 23:00 UTC", round: "Round 2",
  })),
};
function feed(login: string, kind: "commentary" | "pov", match = first): TvStream {
  return { login, name: login.toUpperCase(), userId: login, kind, match, label: kind, url: "https://twitch.tv/" + login };
}
const caster = feed("caster", "commentary");
const a = feed("alpha", "pov");
const b = feed("bravo", "pov");
const sub = feed("standin", "pov");
const other = feed("other", "pov", second);
const pub: TvStream = { login: "pub", name: "Pub", userId: "p", label: "Dota 2", match: null, avatarUrl: null, url: "https://twitch.tv/pub" };
const roster = {
  home: [{ id: "alpha", name: "A", captain: false }],
  away: [{ id: "bravo", name: "B", captain: true }],
  history: { wins: 1, draws: 0, losses: 0 },
};

it("pairs commentary with a player and calls POVs rivals only for opposite rosters on the same fixture", () => {
  expect(seriesPresets([caster, sub, b, a, other], roster)).toEqual([
    { id: "cast-pov", label: "Cast + POV", pair: [caster, sub] },
    { id: "two-povs", label: "Rival POVs", pair: [a, b] },
  ]);
  expect(seriesPresets([sub, a], roster)).toEqual([{ id: "two-povs", label: "Two POVs", pair: [sub, a] }]);
  expect(seriesPresets([a, other, pub], roster)).toEqual([]);
  expect(seriesPresets([caster, other], roster)).toEqual([]);
});

it("shows verified names and local kickoff per fixture without scores, with direct links only on small screens", () => {
  const render = (fits: boolean) => renderToStaticMarkup(createElement(InvitationDetails, {
    guide, fits, streams: [other, caster, pub, a],
  }));
  const invite = render(true);
  expect(invite).toContain("Alpha vs Bravo");
  expect(invite).toContain("Charlie vs Delta");
  expect(invite).toContain("Dota 2 player streams");
  expect(invite).toContain("CASTER · @caster");
  expect(invite.match(/Friday 23:00 UTC/g)).toHaveLength(2);
  expect(invite).not.toMatch(/1 – 0|twitch.tv|iframe/);
  expect(render(false).match(/href="https:\/\/twitch.tv\//g)).toHaveLength(4);
});

it("brings pinned fixtures forward, preserves direct links and keeps each followed channel in one guide row", () => {
  function render(enabled: boolean, requested?: string) {
    return renderToStaticMarkup(createElement(ChannelGuide, {
      streams: [caster, a, other, pub], guide, requested, fits: true, hidden: false,
      follows: {}, following: ["caster"], context: {}, playing: [], watch: vi.fn(),
      teamOrder: { matches: new Set(["b"]), enabled, toggle: vi.fn(), hasPins: true },
    }));
  }
  const firstSeries = (html: string) => html.match(/data-tv-series="([^"]+)"/)?.[1];
  expect(firstSeries(render(false))).toBe("a");
  expect(firstSeries(render(true))).toBe("b");
  expect(firstSeries(render(true, "caster"))).toBe("a");
  const html = render(true);
  expect(html).toContain('href="#tv-channel-caster"');
  expect(html).toContain('id="tv-channel-caster"');
  expect(html.match(/data-tv-channel="/g)).toHaveLength(4);
  expect(html).not.toContain("<iframe");
});
