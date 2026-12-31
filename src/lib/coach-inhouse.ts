import type { CoachGame, CoachReplay } from "./coach-types";
import type { GameStory } from "./game-story";
import type { InhouseBoxPlayer } from "./inhouse-box";
import { inhousePositions, inhouseStatGame, type InhouseStatLobby } from "./inhouse-stats-pages";

/** My coach's "season" for inhouse games: they belong to none. */
export const INHOUSE_COACH = { id: "inhouse", name: "Inhouse games" };

export type CoachLobby = InhouseStatLobby & {
  dotaMatchId: string | null;
  radiantScore: number | null;
  direScore: number | null;
  /** Epoch seconds. */
  startTime: number;
  players: { userId: string; mmr: number }[];
};

const count = (n: number | null | undefined) => n ?? null;

/**
 * What a graded box score kept of the replay. An inhouse line saves both kinds
 * of ward it cleared as one number, and no item times, so those stay unknown.
 */
function replayOf(line: InhouseBoxPlayer, gold10: number | null): CoachReplay | null {
  if (line.obsPlaced == null && line.laneEfficiency == null && line.deadSeconds == null) return null;
  return {
    lastHits10: null, gold10, laneEfficiency: count(line.laneEfficiency), deaths10: null,
    observerWards: count(line.obsPlaced), sentryWards: count(line.senPlaced), dewards: null,
    stacks: count(line.campsStacked), stuns: count(line.stuns), deadSeconds: count(line.deadSeconds),
    firstWard: null, firstBoots: null, firstUtility: null,
  };
}

/** Everyone's appearance in one finished inhouse game, as My coach reads it. */
export function inhouseCoachAppearances(lobby: CoachLobby, story: GameStory | null): CoachGame[] {
  const game = inhouseStatGame(lobby);
  if (!game) return [];
  const heroes = new Map(story?.heroes.map((hero) => [hero.heroId, hero]));
  const positions = inhousePositions(game.box, (heroId) => heroes.get(heroId)?.lane ?? null);
  const mmr = new Map(lobby.players.map((player) => [player.userId, player.mmr]));
  return game.box.flatMap<CoachGame>((line, i) => {
    if (!line.userId) return [];
    const side = game.box.filter((other) => other.isRadiant === line.isRadiant);
    const sideKills = side.reduce((sum, other) => sum + other.kills, 0);
    const kills = (line.isRadiant ? lobby.radiantScore : lobby.direScore) || sideKills;
    const rating = mmr.get(line.userId);
    return [{
      id: lobby.id, matchId: lobby.id, dotaMatchId: lobby.dotaMatchId ?? "",
      href: `/inhouse/history?game=${encodeURIComponent(lobby.id)}#result-${encodeURIComponent(lobby.id)}`,
      startTime: lobby.startTime, durationSecs: game.durationSecs, userId: line.userId,
      heroId: line.heroId, won: line.isRadiant === game.radiantWin,
      position: positions[i], positionSource: positions[i] === null ? null : "played",
      mmr: rating && rating > 0 ? rating : null,
      kills: line.kills, deaths: line.deaths, assists: line.assists,
      teamKills: kills > 0 && kills >= sideKills && kills >= line.kills + line.assists ? kills : null,
      gpm: count(line.gpm), xpm: count(line.xpm), lastHits: count(line.lastHits),
      heroDamage: count(line.heroDamage), towerDamage: count(line.towerDamage),
      replay: replayOf(line, heroes.get(line.heroId)?.gold10 ?? null),
    }];
  });
}
