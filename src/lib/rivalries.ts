import type { CareerRow } from "./career-data";
import { MATCH_PHASE } from "./constants";
import { matchRoundLabel } from "./schedule";

export type RivalRelation = "with" | "against";
export type RivalIdentity = { id: string; name: string; avatar: string | null };
export type RivalSide = {
  games: number; wins: number; series: number; playoffs: number; playoffSeries: number; seasons: number;
};
export type RivalPeer = RivalIdentity & { with: RivalSide; against: RivalSide };
export type RivalHero = { heroId: number; games: number; wins: number };
export type RivalMeeting = {
  gameId: string; matchId: string; season: string; stage: string; playoffs: boolean; won: boolean;
  together: boolean; mine: number; theirs: number; mineKda: string; theirsKda: string;
};
export type RivalDetail = {
  peer: RivalPeer; meetings: RivalMeeting[]; alliedHeroes: RivalHero[]; enemyHeroes: RivalHero[];
};

export function rivalPath(id: string, seasonId?: string | null, peerId?: string | null, side?: RivalRelation) {
  const params = new URLSearchParams();
  if (seasonId) params.set("season", seasonId);
  if (peerId) params.set("peer", peerId);
  if (peerId && side) params.set("side", side);
  return "/players/" + encodeURIComponent(id) + "/rivals" + (params.size ? "?" + params : "");
}
export function comparePath(id: string, peerId: string) {
  return "/players/compare?" + new URLSearchParams({ a: id, b: peerId });
}

/** Validate a selected pair across the career, while keeping the displayed
 * results strictly scoped to the selected season. */
export function sharedGameCounts(rows: readonly CareerRow[], peerId: string) {
  const counts = new Map<string, number>();
  for (const { parsed, stat, game } of rows) {
    if (stat.userId === peerId || !parsed.some(p => p.userId === peerId)) continue;
    const { seasonId } = game.match;
    counts.set(seasonId, (counts.get(seasonId) ?? 0) + 1);
  }
  return counts;
}

function isPlayoff(phase: string) {
  return phase === MATCH_PHASE.PLAYOFF || phase === MATCH_PHASE.FINAL;
}

function blank() {
  return { games: 0, wins: 0, playoffs: 0, matches: new Set<string>(), knockout: new Set<string>(),
    seasons: new Set<string>() };
}

function side(tally: ReturnType<typeof blank>): RivalSide {
  return {
    games: tally.games, wins: tally.wins, series: tally.matches.size, playoffs: tally.playoffs,
    playoffSeries: tally.knockout.size, seasons: tally.seasons.size,
  };
}

/** What two players have done together and against each other, from the
 * VIEWER's side: the profile's "You and them" line. The rows are the profile
 * owner's, so their win against the viewer is the viewer's loss. Null when
 * the two never shared a game. */
export function sharedRecord(
  rows: readonly {
    stat: { userId?: string | null; isRadiant: boolean };
    parsed: readonly { userId?: string | null; isRadiant: boolean }[];
    won: boolean;
  }[],
  viewerId: string,
) {
  const tally = { with: { wins: 0, losses: 0 }, against: { wins: 0, losses: 0 } };
  let games = 0;
  for (const { stat, parsed, won } of rows) {
    if (stat.userId === viewerId) continue;
    const line = parsed.find((p) => p.userId === viewerId);
    if (!line) continue;
    games++;
    const together = line.isRadiant === stat.isRadiant;
    tally[together ? "with" : "against"][won === together ? "wins" : "losses"]++;
  }
  return games ? tally : null;
}

/** Use each trusted game's sides. A stand-in can meet the same player on
 * either side, even in the same series. Never infer games from membership. */
export function rivalPeers(rows: readonly CareerRow[], people: ReadonlyMap<string, RivalIdentity>): RivalPeer[] {
  type Group = { person: RivalIdentity; ally: ReturnType<typeof blank>; rival: ReturnType<typeof blank> };
  const byId = new Map<string, Group>();
  for (const { game, stat, parsed, won } of rows) {
    for (const line of parsed) {
      const id = line.userId;
      if (!id || id === stat.userId) continue;
      const person = people.get(id);
      if (!person) continue;
      let peer = byId.get(id);
      if (!peer) {
        peer = { person, ally: blank(), rival: blank() };
        byId.set(id, peer);
      }
      const tally = line.isRadiant === stat.isRadiant ? peer.ally : peer.rival;
      tally.games++;
      if (won) tally.wins++;
      tally.seasons.add(game.match.seasonId);
      tally.matches.add(game.matchId);
      if (isPlayoff(game.match.phase)) {
        tally.playoffs++;
        tally.knockout.add(game.matchId);
      }
    }
  }
  return Array.from(byId.values(), ({ person, ally, rival }) => ({
    id: person.id, name: person.name, avatar: person.avatar,
    with: side(ally), against: side(rival),
  })).sort((a, b) => b.against.games + b.with.games - a.against.games - a.with.games ||
    a.name.localeCompare(b.name, "en") || a.id.localeCompare(b.id));
}

function add(map: Map<number, RivalHero>, heroId: number, won: boolean) {
  const row = map.get(heroId) ?? { heroId, games: 0, wins: 0 };
  row.games++;
  if (won) row.wins++;
  map.set(heroId, row);
}

function heroes(map: Map<number, RivalHero>) {
  return [...map.values()].sort((a, b) => b.games - a.games || a.heroId - b.heroId);
}

export function rivalDetail(rows: readonly CareerRow[], peer: RivalPeer): RivalDetail {
  const meetings: RivalMeeting[] = [];
  const ally = new Map<number, RivalHero>();
  const enemy = new Map<number, RivalHero>();
  for (const { game, stat, parsed, won } of rows) {
    const other = parsed.find(p => p.userId === peer.id);
    if (!other || other === stat) continue;
    const together = other.isRadiant === stat.isRadiant;
    add(together ? ally : enemy, other.heroId, won);
    meetings.push({
      gameId: game.id, matchId: game.matchId, season: game.match.season.name, stage: matchRoundLabel(game.match, 0),
      playoffs: isPlayoff(game.match.phase), won, together, mine: stat.heroId, theirs: other.heroId,
      mineKda: [stat.kills, stat.deaths, stat.assists].join("/"),
      theirsKda: [other.kills, other.deaths, other.assists].join("/"),
    });
  }
  return { peer, meetings, alliedHeroes: heroes(ally), enemyHeroes: heroes(enemy) };
}

export function rivalHeroes(rows: readonly CareerRow[]): RivalHero[] {
  const all = new Map<number, RivalHero>();
  for (const { stat, parsed, won } of rows) {
    const seen = new Set<number>();
    for (const line of parsed) {
      if (line.isRadiant === stat.isRadiant || seen.has(line.heroId)) continue;
      seen.add(line.heroId);
      add(all, line.heroId, won);
    }
  }
  return heroes(all);
}
