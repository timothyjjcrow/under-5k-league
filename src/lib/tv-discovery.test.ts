import { expect, it } from "vitest";
import type { MatchStream } from "./match-stream";
import { groupBroadcasts, liveTvListings, tvPath } from "./tv-discovery";

const match = { id: "a", home: "One", away: "Two", homeScore: 1, awayScore: 0, bestOf: 3 };
const streams: MatchStream[] = [
  { login: "bob", userId: "u1", name: "Bob", match, kind: "pov" },
  { login: "jo", name: "Jo", match: { ...match, id: "b" } },
  { login: "amy", name: "Amy", match },
  { login: "lee", name: "Lee", match, kind: "commentary" },
];

it("retains the order of series and gives commentary and observer views priority without mutating the cursor", () => {
  const before = JSON.stringify(streams);
  expect(groupBroadcasts(streams).map(group => group.map(s => s.login))).toEqual([["lee", "amy", "bob"], ["jo"]]);
  expect(JSON.stringify(streams)).toBe(before);
});

it("publishes only the fields needed by watch links for listed streams and keeps pubs unassigned", () => {
  const players = [{ name: "Pub player", login: "pub", userId: "u2", avatarUrl: "/photo.png" }];
  expect(liveTvListings({ streams: streams.slice(0, 2), players })).toEqual([
    { login: "bob", userId: "u1", matchId: "a" },
    { login: "jo", userId: null, matchId: "b" },
    { login: "pub", userId: "u2", matchId: null },
  ]);
});

it("generates series-bound watch links and separate pub links", () => {
  expect(tvPath("a", "bob")).toBe("/watch?match=a&channel=bob");
  expect(tvPath("a")).toBe("/watch?match=a");
  expect(tvPath(null, "pub")).toBe("/watch?channel=pub");
  expect(tvPath(null)).toBe("/watch");
});
