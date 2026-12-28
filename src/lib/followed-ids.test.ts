import { describe, expect, it } from "vitest";
import { followsFromOldPins, parseFollowedIds, toggleFollowed } from "./followed-ids";

const none = { teams: [], players: [], channels: [], alerts: [] };

describe("what a browser remembers about follows", () => {
  it("discards unreadable lists and only accepts unique ids", () => {
    for (const raw of [null, undefined, "", "{", '"text"', "[]", '{"teams":"a"}']) {
      expect(parseFollowedIds(raw)).toEqual(none);
    }
    expect(parseFollowedIds(JSON.stringify({ teams: ["a", null, 3, {}, "b", "a", "", " "], alerts: ["b"] })))
      .toEqual({ ...none, teams: ["a", "b"], alerts: ["b"] });
  });

  it("follows and unfollows one id, and an unfollow drops its alerts", () => {
    const one = toggleFollowed(none, "players", "a");
    expect(one).toEqual({ ...none, players: ["a"] });
    expect(toggleFollowed({ ...one, alerts: ["a", "b"] }, "players", "a")).toEqual({ ...none, alerts: ["b"] });
  });

  it("carries over every old pin, saved player and starred channel", () => {
    expect(followsFromOldPins([
      ["ggd2l:team-pins:season-1", '["t1"]'],
      ["ggd2l:team-pins:season-2", '["t2","t1"]'],
      ["ggd2l:player-pins:season-2", '["p1"]'],
      ["ggd2l:player-pins:inhouse", '["p1","p2"]'],
      ["ggd2l:tv-channels", '["c1"]'],
      ["ggd2l:saved-pair:season-2", '["p9"]'],
      ["ggd2l:player-pins:season-1", "{"],
    ])).toEqual({ teams: ["t1", "t2"], players: ["p1", "p2"], channels: ["c1"], alerts: [] });
  });
});
