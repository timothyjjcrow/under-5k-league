import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import type { MatchStreams } from "@/lib/match-stream";
import { MatchStreamPanel, MyMatchStream, StreamDirectory } from "./match-streams";
import { StreamButton } from "./stream-button";

vi.mock("@/app/actions/match-stream", () => ({ setMatchStream: vi.fn() }));

const match = { id: "a", home: "Radiant", away: "Dire", homeScore: 1, awayScore: 0, bestOf: 3 };
const second = { ...match, id: "b", home: "Dragons", away: "Knights" };
const coverage: MatchStreams = {
  players: [],
  choices: [match, second],
  streams: [
    { name: "Alice", login: "alice", match },
    { name: "Bob", login: "bob", match, kind: "commentary" },
    { name: "Carol", login: "carol", match: second },
  ],
  mine: null,
  discord: false,
};

function panel(requested?: string, signedIn = false, data = coverage) {
  return renderToStaticMarkup(createElement(MatchStreamPanel, {
    matchId: match.id, coverage: data, requested, signedIn,
  }));
}

function multiviews(html: string) {
  return Array.from(html.matchAll(/href="\/watch\?(view=[^"]+)"/g), ([, query]) =>
    new URLSearchParams(query.replaceAll("&amp;", "&")).getAll("view"));
}

describe("match stream surfaces", () => {
  it("shows a bounded player preview on Home without assigning pubs to the schedule or a match", () => {
    const data = {
      ...coverage, streams: [],
      players: ["first", "second", "third", "fourth"].map((login) => ({
        name: login, userId: login, login, avatarUrl: null,
      })),
    };
    const directory = (schedule: boolean) => renderToStaticMarkup(
      createElement(StreamDirectory, { coverage: data, signedIn: false, schedule }),
    );
    const html = directory(false);
    expect(html).toContain("/watch?channel=first");
    expect(html).toContain("+1 more");
    expect(html).not.toMatch(/fourth|\/matches\/|twitch\.tv|<iframe/);
    expect(directory(true)).toBe("");
    expect(panel("first", false, data)).not.toMatch(/watch\?channel|twitch\.tv|<iframe/);
  });

  it("keeps the Home live directory empty until there is a live channel", () => {
    const home = (data: MatchStreams) => renderToStaticMarkup(
      createElement(StreamDirectory, { coverage: data, signedIn: false }),
    );
    expect(home({ ...coverage, streams: [] })).toBe("");
    const html = home(coverage);
    expect(html).toContain("/matches/a?stream=bob#streams");
    expect(html).toContain('href="/watch"');
    expect(html).toContain("Commentary");
    expect(html).toContain("Spectator");
    expect(html.match(/data-live-series=/g)).toHaveLength(2);
    expect(html).toContain('href="/watch?match=a&amp;channel=bob"');
    expect(html).toContain('href="/watch?match=a&amp;channel=alice"');
    // Hide scores until the viewer's spoiler setting can be read.
    expect(html).not.toContain("1 – 0");
    expect(html).not.toMatch(/<iframe|<form|Connect Twitch/);
  });

  it("links Home, Schedule and the match to a commentary-first multiview only for the series with two angles", () => {
    const directory = (schedule: boolean) => renderToStaticMarkup(
      createElement(StreamDirectory, { coverage, signedIn: false, schedule }),
    );
    for (const html of [directory(false), directory(true), panel(), panel("carol")]) {
      expect(html).toContain("Watch both angles");
      expect(multiviews(html)).toEqual([["match/a/bob", "match/a/alice"]]);
      expect(html).not.toMatch(/<iframe|player\.twitch/);
    }
    expect(multiviews(panel(undefined, false, { ...coverage, streams: coverage.streams.slice(1) }))).toEqual([]);
  });

  it("includes the requested live angle before capping the multiview at four", () => {
    const data = {
      ...coverage,
      streams: [...coverage.streams, ...["dan", "eve", "fran"].map(login => ({ match, login, name: login }))],
    };
    const html = panel("fran", false, data);
    expect(html).toContain("Watch 4 angles");
    expect(multiviews(html)).toEqual([["match/a/fran", "match/a/bob", "match/a/alice", "match/a/dan"]]);
    expect(html).toContain('href="/watch?match=a&amp;channel=eve"');
  });

  it("never borrows a channel from another game or from the link a viewer opened", () => {
    const otherGame = { ...coverage, streams: coverage.streams.filter((s) => s.match.id === second.id) };
    for (const requested of [undefined, "alice", "carol"]) {
      const html = panel(requested, false, otherGame);
      expect(html).not.toMatch(/twitch\.tv|<iframe|Watch here|Watch on Twitch/);
    }
    expect(panel("carol", false, otherGame)).toContain("/watch?match=b&amp;channel=carol");
  });

  it("promotes the requested channel without contacting Twitch or embedding arbitrary logins", () => {
    const html = panel("bob");
    expect(html.indexOf("twitch.tv/bob")).toBeGreaterThan(-1);
    expect(html).toContain('href="/watch?match=a&amp;channel=bob"');
    expect(html).toContain('href="/watch?match=a&amp;channel=alice"');
    expect(html).not.toContain("channel=carol");
    expect(html).toContain("Commentary");
    expect(html.indexOf("twitch.tv/bob")).toBeLessThan(html.indexOf("twitch.tv/alice"));
    expect(html).not.toMatch(/<iframe|player\.twitch|twitch\.tv\/carol/);
    expect(panel("unknown_channel")).not.toContain("unknown_channel");
    expect(panel("carol")).toContain("/watch?match=b&amp;channel=carol");
  });

  it("separates connecting from sharing and describes the correct destination", () => {
    const html = panel(undefined, true);
    expect(html).toContain("/watch/studio?match=a");
    expect(html).not.toMatch(/<form|#live/);
    expect(panel(undefined, true, { ...coverage, discord: true })).toContain("#live");
  });

  it("offers one guarded switch per other match and a private stop while waiting", () => {
    const data: MatchStreams = {
      ...coverage, streams: [], mine: { login: "alice", state: "waiting", matchId: "b", kind: "pov" },
    };
    const schedule = renderToStaticMarkup(
      createElement(StreamDirectory, { coverage: data, signedIn: true, schedule: true }),
    );
    expect(schedule).toContain("/watch/studio?match=a");
    expect(schedule).toContain("/watch/studio?match=b");
    expect(schedule).not.toMatch(/<form|Waiting for Twitch/);
    const html = renderToStaticMarkup(createElement(MyMatchStream, { coverage: data })) +
      renderToStaticMarkup(createElement(StreamButton, { mine: data.mine, matchId: "a" }));
    expect(html.match(/name="previousMatchId" value="b"/g)).toHaveLength(2);
    // Each submitter, including Stop, carries the destination itself.
    expect(html).toMatch(/<button(?=[^>]*name="matchId")(?=[^>]*value="")[^>]*>Stop sharing/);
    expect(html).toMatch(/<button(?=[^>]*name="matchId")(?=[^>]*value="a")[^>]*>Switch to this match/);
    expect(html).toMatch(/<button(?=[^>]*name="matchId")(?=[^>]*value="b")[^>]*>Update type/);
    expect(html.match(/name="kind"/g)).toHaveLength(2);
    expect(html.match(/<option value="pov" selected="">Player POV/g)).toHaveLength(2);
    expect(html).toContain(">Commentary</option>");
    expect(html).toContain(">Spectator</option>");
    expect(html).toContain("Switch to this match");
    expect(html).toContain("Waiting for Twitch");
    expect(html).not.toContain("Watch live");
    const wrongCategory = panel(undefined, true, {
      ...data, mine: { login: "alice", state: "category", matchId: "a" },
    });
    expect(wrongCategory).toContain("category to Dota 2");
  });
});
