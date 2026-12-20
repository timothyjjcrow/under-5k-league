import { describe, expect, it } from "vitest";
import type { OverlayGame, OverlayPlayer } from "@/lib/stream-overlay";
import { lineupLeader, stageScenes } from "./stage.js";

const player = (name: string, side: OverlayPlayer["side"], games = 0, kda = 0): OverlayPlayer => ({
  id: name, name, side, avatar: null, captain: false, standin: false, standinFor: null,
  roles: [], medal: null, heroes: [], heroesFrom: null,
  season: games ? { games, kda, wins: games, losses: 0, kills: 0, deaths: 0, assists: 0, impact: 0, mvps: 0 } : null,
});

describe("broadcast scenes", () => {
  it("offers only supported scenes for old payloads, season debuts and uneven lineups", () => {
    expect(stageScenes({ players: [] }, true)).toEqual(["Matchup"]);
    const first = player("First", "home");
    const players = [first, player("Other", "away", 2)];
    expect(stageScenes({ players }, false)).toEqual(["Matchup", "Lineups", "Spotlight"]);
    first.heroes = [{ name: "Sven", games: 10, wins: 6, portrait: "" }];
    first.heroesFrom = "pubs";
    expect(stageScenes({ players }, false)).toEqual(["Matchup", "Lineups", "Spotlight", "Heroes"]);
  });

  it("opens on the imported game only in between games mode", () => {
    const latestGame: OverlayGame = {
      game: 1, radiant: "away", winner: "home", duration: null, homeKills: 31, awayKills: 27, players: [],
    };
    const data = {
      players: [player("First", "home", 1), player("Other", "away", 2)],
      facts: { teams: 6, completedSeries: 2, games: 5, kills: 218, radiantWins: 3, uniqueHeroes: 17, mostKills: 51, topHero: null },
      latestGame,
    };
    const rotation = ["Matchup", "Lineups", "Spotlight", "League stats", "Leaders"];
    expect(stageScenes(data, true)).toEqual(["Game recap", ...rotation]);
    expect(stageScenes(data, false)).toEqual([...rotation, "Game recap"]);
    expect(stageScenes({ ...data, latestGame: null }, true)).toEqual(rotation);
  });

  it("limits leaders to this side, counts ties, and prefers the larger sample", () => {
    const players = [
      player("Standin", "home"), player("First", "home", 1, 5), player("Captain", "home", 8, 5),
      player("Other", "away", 2, 9), player("Fourth", "home", 10, 4),
    ];
    const original = [...players];
    expect(lineupLeader(players, "home", "kda")).toEqual({ player: players[2], games: 8, value: 5, tied: 2 });
    expect(lineupLeader(players, "away", "kda")).toEqual({ player: players[3], games: 2, value: 9, tied: 1 });
    expect(lineupLeader(players.slice(0, 1), "home", "kda")).toBeNull();
    expect(players).toEqual(original);
  });
});
