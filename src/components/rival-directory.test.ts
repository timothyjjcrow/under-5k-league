import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { RivalPeer, RivalSide } from "@/lib/rivalries";
import { directoryResults, RivalDirectory } from "./rival-directory";

const player = { id: "me", name: "Kai", avatar: null };
function side(games = 0, wins = 0, playoffSeries = 0, playoffs = 0): RivalSide {
  return { games, wins, series: games, seasons: games ? 1 : 0, playoffs, playoffSeries };
}
function peer(id: string, ally = side(), enemy = side(), name = id): RivalPeer {
  return { id, name, avatar: null, with: ally, against: enemy };
}

const crew = [
  peer("first", side(5, 4), side(2, 1), "Player 10"),
  peer("second", side(1, 1), side(7, 3), "Player 2"),
  peer("third", side(9, 5), side(), "Bób’s Courier"),
  peer("fourth", side(), side(3, 2), "阿明"),
];

describe("player relationship directory", () => {
  it("sorts by games shared, together or opposed without reordering the inputs", () => {
    const [first, second, third, fourth] = crew;
    expect(directoryResults(crew, "all", "")).toEqual([third, second, first, fourth]);
    expect(directoryResults(crew, "with", "")).toEqual([third, first, second]);
    expect(directoryResults(crew, "against", "")).toEqual([second, fourth, first]);
    expect(directoryResults(crew, "both", "")).toEqual([second, first]);
    expect(crew).toEqual([first, second, third, fourth]);
  });

  it("normalizes player names consistently and combines name order and filters", () => {
    expect(directoryResults(crew, "all", "  BOBS  courier  ")).toEqual([crew[2]]);
    expect(directoryResults(crew, "against", "阿明")).toEqual([crew[3]]);
    expect(directoryResults(crew, "with", "阿明")).toEqual([]);
    expect(directoryResults(crew, "with", "Player", true)).toEqual([crew[1], crew[0]]);
  });

  it("requires three games on the relevant side and compares unrounded rates before sample sizes", () => {
    const small = peer("small", side(2, 2), side(2));
    const exact = peer("exact", side(3, 3), side(3));
    const larger = peer("larger", side(6, 6), side(6));
    const close = peer("close", side(101, 51), side(101, 50));
    const even = peer("even", side(102, 51), side(102, 51));
    const ranked = [larger, exact, close, even];
    for (const filter of ["chemistry", "toughest"] as const) {
      expect(directoryResults([small, exact, even, close, larger], filter, "")).toEqual(ranked);
    }
    expect(directoryResults(crew, "chemistry", "")).toEqual([crew[0], crew[2]]);
    expect(directoryResults(crew, "toughest", "")).toEqual([crew[1], crew[3]]);
  });

  it("requires repeat opposition in distinct playoff series and ranks by series before games", () => {
    const allies = peer("allies", side(4, 2, 2, 4), side(8, 2));
    const one = peer("one", side(), side(5, 3, 1, 5));
    const two = peer("two", side(), side(6, 2, 2, 6));
    const three = peer("three", side(), side(4, 2, 3, 4));
    expect(directoryResults([two, allies, one, three], "playoffs", "")).toEqual([three, two]);
  });

  it("scopes links to the chosen season and renders records from the profile player's side", () => {
    const html = renderToStaticMarkup(createElement(RivalDirectory, {
      player, seasonId: "winter", peers: [crew[0]], selected: "first",
    }));
    expect(html).toContain('href="/players/me/rivals?season=winter&amp;peer=first#meetings"');
    expect(html).toContain('data-rival-peer="first"');
    expect(html).toContain('aria-current="true"');
    expect(html).toContain("4W 1L");
    expect(html).toContain("1W 1L");
    expect(html).toContain("80%");
    expect(html).toContain("50%");
    expect(html).toContain("5 games");
    expect(html).toContain("2 games");
  });

  it("bounds the initial page but searches beyond the first twelve entries", () => {
    const peers = Array.from({ length: 15 }, (_, i) => peer("p" + i, side(16 - i, 1)));
    const html = renderToStaticMarkup(createElement(RivalDirectory, {
      player, seasonId: null, peers, selected: null,
    }));
    expect(html).toContain('href="/players/me/rivals?peer=p0#meetings"');
    expect(html.match(/data-rival-peer=/g)).toHaveLength(12);
    expect(html).toContain("Show 3 more");
    expect(directoryResults(peers, "with", "p14")).toEqual([peers[14]]);
    expect(directoryResults([], "all", "")).toEqual([]);
  });
});
