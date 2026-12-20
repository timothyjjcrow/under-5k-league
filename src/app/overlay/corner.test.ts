import { describe, expect, it } from "vitest";
import type { OverlayGame, OverlayPlayer, StreamOverlayPayload } from "@/lib/stream-overlay";
import { cornerQueue } from "./corner.js";
import { overlayOptions } from "./overlay-client.js";

const player = (side: "home" | "away", id: string) =>
  ({ side, id }) as OverlayPlayer;
const data = {
  league: "GGD2L",
  seasonName: "Season 9",
  players: [player("home", "h1"), player("home", "h2"), player("away", "a1")],
  match: { round: "Week 4" },
  notes: ["First meeting", "X".repeat(60)],
  facts: {
    teams: 8, games: 3, radiantWins: 1, completedSeries: 1,
    kills: 125, mostKills: 50, uniqueHeroes: 22,
    topHero: { name: "Sven", games: 3, wins: 2, portrait: "/heroes/sven.png" },
  },
} as StreamOverlayPayload;

function cards(query: string, changes: Partial<StreamOverlayPayload> = {}) {
  return cornerQueue({ ...data, ...changes }, overlayOptions(query));
}

describe("corner rotation", () => {
  it("alternates the two lineups and keeps the extra seat on a short roster", () => {
    const queue = cards("?widget=corner&feed=players&radiant=away");
    expect(queue.map((card) => card.key)).toEqual(["player-a1", "player-h1", "player-h2"]);
    expect(cards("?widget=corner&feed=players&side=away").map((card) => card.key))
      .toEqual(["player-a1"]);
    expect(cards("?widget=corner&feed=players&side=home", { players: [] }))
      .toEqual([{ key: "home", kind: "team", side: "home" }]);
  });

  it("keeps the scoreboard out of the frame, which already includes both teams", () => {
    const mixed = cards("?widget=corner");
    expect(mixed.slice(0, 4).map((card) => card.kind)).toEqual(["score", "player", "team", "player"]);
    expect(cards("?widget=frame")).toEqual(mixed.slice(1));
    expect(cards("?widget=frame&feed=teams&side=away&notes=0"))
      .toEqual([{ key: "away", kind: "team", side: "away" }]);
  });

  it("orders both the mixed feed and teams by lobby side while keeping named rosters pinned", () => {
    for (const widget of ["frame", "corner"]) {
      const query = `?widget=${widget}&radiant=away`;
      const queue = cards(query).filter((card) => card.kind !== "score");
      expect(queue.slice(0, 3).map((card) => card.key)).toEqual(["player-a1", "away", "player-h1"]);
      expect(cards(query + "&feed=teams").filter((card) => card.kind === "team").map((card) => card.key))
        .toEqual(["away", "home"]);
      expect(cards(query + "&feed=players&side=home").map((card) => card.key)).toEqual(["player-h1", "player-h2"]);
    }
  });

  it("only shows short match notes and omits them with notes=0", () => {
    expect(cards("?widget=corner&feed=teams").map((card) => card.key))
      .toEqual(["score", "home", "away", "note-First meeting"]);
    expect(cards("?widget=corner&feed=teams&notes=0").map((card) => card.key))
      .toEqual(["score", "home", "away"]);
  });

  it("keeps the league feed accurate before stats arrive and with unequal side results", () => {
    const q = "?widget=corner&feed=league";
    expect(cards(q)[0]).toMatchObject({ kind: "hero", hero: { name: "Sven" } });
    expect(cards(q)).toContainEqual(expect.objectContaining({ key: "sides", title: "Radiant 1  •  Dire 2" }));
    expect(cards(q)).toContainEqual(expect.objectContaining({ key: "kills", title: "41.7 kills per game" }));
    expect(cards(q, { facts: undefined })).toEqual([expect.objectContaining({ key: "season" })]);
    expect(cards(q, { facts: { ...data.facts!, games: 0, topHero: null } }))
      .toEqual([expect.objectContaining({ key: "season" })]);
  });

  it("adds a past result only when present and honours the MVP's team filter", () => {
    const latestGame = {
      game: 1,
      winner: "away",
      players: [{ name: "Alex", side: "away", mvp: true }],
    } as OverlayGame;
    const all = cards("?widget=corner", { latestGame });
    expect(all).toContainEqual({ key: "winner", kind: "winner", game: latestGame });
    expect(all).toContainEqual({ key: "mvp", kind: "mvp", game: 1, player: latestGame.players[0] });
    expect(cards("?widget=corner&side=home", { latestGame }).some((card) => card.kind === "mvp")).toBe(false);
    expect(cards("?widget=corner").some((card) => card.kind === "winner" || card.kind === "mvp")).toBe(false);
  });
});
