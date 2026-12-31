import { loadGameStories } from "./game-story-service";
import { momentRecords } from "./moment-records";
import { bestDraftBuys, teamOfTheSeason } from "./season-team";
import { decodeGamePlayers, trustedGamePlayers } from "./player-stats";
import { cache } from "react";
import { prisma } from "./prisma";
import { createPublicSnapshot } from "./public-cache";
import { getSeasonHonorReadiness } from "./honors-readiness-service";
import {
  compareRecordChronology,
  recordBookView,
  recordWatchBook,
  recordWatchBookData,
  recordWatchBookFromData,
  toRecordGames,
} from "./records";
import { appearanceFacts } from "./appearance-careers";
import { hallOfFameGameFacts } from "./hall-of-fame";
import type { HeroPageGame } from "./hero-games";
import {
  fetchPublicGameSnapshot,
  getPublicGameSnapshot,
  fetchPublicMatchContext,
  fetchPublicTeamNames,
  getPublicMatchContext,
  getPublicTeamNames,
  type PublicGameSnapshot,
  type PublicMatchContext,
  type PublicTeamNames,
} from "./public-game-snapshot";

// Viewer-independent projections share games-tagged, 60-second snapshots
// instead of independently scanning all history for metadata, careers and
// records (all history as small derived entries, below). Season readers keep
// their SQL predicate. Session/permission reads remain outside this cache.
// The fetch* seams bypass it for equivalence tests.

const gameLines = (games: PublicGameSnapshot) =>
  games.map(({ id, players }) => ({ id, players }));
const gameScores = (games: PublicGameSnapshot) =>
  games.map(({ players, radiantWin }) => ({ players, radiantWin }));

function recordGames(games: PublicGameSnapshot, contexts: PublicMatchContext, teams: PublicTeamNames) {
  const byMatch = new Map(contexts.map((match) => [match.id, match]));
  const byTeam = new Map(teams.map((team) => [team.id, team.name]));
  return games.flatMap(({ id, startTime, matchId, radiantWin, durationSecs,
    radiantScore, direScore, players }) => {
    const match = byMatch.get(matchId);
    if (!match) return []; // A concurrent deletion can finish an older render.
    const home = byTeam.get(match.homeTeamId), away = byTeam.get(match.awayTeamId);
    if (home === undefined || away === undefined) return [];
    return [{
    id, startTime, matchId, radiantWin, durationSecs, radiantScore, direScore, players,
    match: {
      seasonId: match.seasonId,
      homeTeam: { name: home },
      awayTeam: { name: away },
    },
  }]; }).sort(compareRecordChronology);
}

function recapGames(games: PublicGameSnapshot) {
  return [...games]
    .sort((a, b) => a.fetchedAtMs - b.fetchedAtMs || a.id.localeCompare(b.id))
    .map(({ matchId, radiantWin, radiantScore, direScore, durationSecs, players }) => ({
      matchId, radiantWin, radiantScore, direScore, durationSecs, players,
    }));
}

/** A season's games with their fixture's week and teams, for the hero pages. */
function heroGames(
  games: PublicGameSnapshot,
  contexts: PublicMatchContext,
  teams: PublicTeamNames,
): HeroPageGame[] {
  const byMatch = new Map(contexts.map((match) => [match.id, match]));
  const byTeam = new Map(teams.map((team) => [team.id, team.name]));
  return games.flatMap(({ id, matchId, startTime, durationSecs, radiantWin, players }) => {
    const match = byMatch.get(matchId);
    if (!match) return []; // A concurrent deletion can finish an older render.
    const home = byTeam.get(match.homeTeamId), away = byTeam.get(match.awayTeamId);
    if (home === undefined || away === undefined) return [];
    return [{
      id, matchId, startTime, durationSecs, radiantWin, players,
      match: { phase: match.phase, week: match.week, bracketSlot: match.bracketSlot },
      homeTeam: { id: match.homeTeamId, name: home },
      awayTeam: { id: match.awayTeamId, name: away },
    }];
  });
}

function leaderGames(games: PublicGameSnapshot, contexts: PublicMatchContext) {
  const byMatch = new Map(contexts.map((match) => [match.id, match]));
  return games.flatMap(({ players, radiantWin, matchId, radiantTeamId }) => {
    const match = byMatch.get(matchId);
    if (!match) return [];
    // Both sides, or neither: a game whose Radiant team was never settled
    // still ranks its players.
    const home = radiantTeamId === match.homeTeamId;
    const sides = home || radiantTeamId === match.awayTeamId
      ? { radiantTeamId, direTeamId: home ? match.awayTeamId : match.homeTeamId }
      : { radiantTeamId: null, direTeamId: null };
    return [{ players, radiantWin, ...sides, match: { week: match.week, phase: match.phase } }];
  });
}

export async function fetchAllGameLines() {
  return gameLines(await fetchPublicGameSnapshot(null));
}
export async function getAllGameLines() {
  return gameLines(await getPublicGameSnapshot(null));
}
export async function fetchAllGameScores() {
  return gameScores(await fetchPublicGameSnapshot(null));
}
const compareDirectorySnapshot = createPublicSnapshot("compare-directory-v1", async () => {
  const participantIds = new Set<string>();
  let invalidLines = 0;
  let malformedGames = 0;
  let unusableGames = 0;
  let unmappedLines = 0;
  for (const game of await fetchPublicGameSnapshot(null)) {
    const decoded = decodeGamePlayers(game.players);
    invalidLines += decoded.invalidLines;
    if (decoded.malformed) malformedGames++;
    else if (!decoded.completeRoster) unusableGames++;
    unmappedLines += decoded.players.filter((line) => !line.userId).length;
    for (const line of trustedGamePlayers(decoded)) {
      if (line.userId) participantIds.add(line.userId);
    }
  }
  return { participantIds: [...participantIds], invalidLines, malformedGames, unusableGames, unmappedLines };
});
export function getCompareDirectory() {
  return compareDirectorySnapshot(null);
}
export async function fetchAllGamesForRecords() {
  return recordGames(...await Promise.all([
    fetchPublicGameSnapshot(null), fetchPublicMatchContext(null), fetchPublicTeamNames(null),
  ]));
}

// All-history readers cache what they show, not the rows. The raw all-history
// snapshot outgrows Next's 2 MiB entry within about a season and a half; past
// that it caches only an `oversize` marker and every view re-read and
// re-decoded every Game row. Each entry below is a small derived output under
// the same revision key, "games" tag and 60s TTL, computed from the uncached
// fetch* reads (a nested unstable_cache would bypass its own cache anyway), so
// a view decodes no box score. Each stays far below the limit at 500 games
// (history-cache-size.test.ts).

/** The record book with every player's career bests: record watch on the
 *  match preview, the profile's League records card and its link picture. */
async function readRecordWatchBookData() {
  return recordWatchBookData(recordWatchBook(toRecordGames(await fetchAllGamesForRecords())));
}
const getRecordWatchBookData = createPublicSnapshot(
  "record-watch-book-v1",
  () => readRecordWatchBookData(),
);
export const getRecordWatchBook = cache(async () =>
  recordWatchBookFromData(await getRecordWatchBookData(null)));
export async function fetchRecordWatchBook() {
  return recordWatchBookFromData(await readRecordWatchBookData());
}

/** /records for one scope: all history (null) or one season. The page checks
 *  the season exists before it reads, so a made-up id never fills an entry. */
export async function fetchRecordBookView(seasonId: string | null) {
  return recordBookView(await fetchAllGamesForRecords(), seasonId);
}
export const getRecordBookView = createPublicSnapshot("record-book-view-v3", fetchRecordBookView);

/** The Record book's "Big moments" tab for one scope, with the names of the
 *  matches its marks came from. */
export async function fetchMomentRecords(seasonId: string | null) {
  const [games, stories] = await Promise.all([
    prisma.game.findMany({
      ...(seasonId === null ? {} : { where: { match: { seasonId } } }),
      select: {
        id: true, matchId: true, dotaMatchId: true, radiantWin: true, startTime: true, players: true,
        match: { select: { seasonId: true, homeTeam: { select: { name: true } }, awayTeam: { select: { name: true } } } },
      },
    }),
    prisma.gameStory.findMany({ where: { parsed: true }, select: { dotaMatchId: true, data: true } }),
  ]);
  const storyOf = new Map(stories.map((s) => [s.dotaMatchId, s.data]));
  const view = momentRecords(games.flatMap(({ match, dotaMatchId, ...game }) => {
    const story = storyOf.get(dotaMatchId);
    return story ? [{ ...game, seasonId: match.seasonId, story }] : [];
  }));
  const used = new Set(view.rows.flatMap((row) => row.marks.map((mark) => mark.matchId)));
  const matchups = new Map(games.filter((g) => used.has(g.matchId)).map((g) =>
    [g.matchId, { matchId: g.matchId, home: g.match.homeTeam.name, away: g.match.awayTeam.name }]));
  return { ...view, matchups: [...matchups.values()] };
}
export const getMomentRecords = createPublicSnapshot("moment-records-v1", fetchMomentRecords);

/** The Team of the Season and the best draft buys of one season. */
export async function fetchSeasonTeam(seasonId: string | null) {
  if (seasonId === null) return { team: [], buys: [] };
  const [games, registrations, bought] = await Promise.all([
    prisma.game.findMany({
      where: { match: { seasonId } }, select: { dotaMatchId: true, radiantWin: true, players: true },
    }),
    prisma.registration.findMany({ where: { seasonId }, select: { userId: true, roles: true } }),
    prisma.teamMember.findMany({
      where: { seasonId, isCaptain: false, price: { gt: 0 } }, select: { userId: true, price: true },
    }),
  ]);
  const stories = await loadGameStories(games.map((game) => game.dotaMatchId));
  const played = games.map((game) => ({
    radiantWin: game.radiantWin,
    lines: trustedGamePlayers(decodeGamePlayers(game.players)),
    story: stories.get(game.dotaMatchId ?? "") ?? null,
  }));
  return {
    team: teamOfTheSeason(played, new Map(registrations.map((row) => [row.userId, row.roles]))),
    buys: bestDraftBuys(played, bought),
  };
}
export const getSeasonTeam = createPublicSnapshot("season-team-v1", fetchSeasonTeam);

/** The Hall of Fame's and /players' career inputs: appearances folded per
 *  match, player and team (match outcomes and champions are read fresh by the
 *  page and folded in with careersFromFacts), and the game boards' counts. */
export async function fetchCareerFacts() {
  const [games, contexts] = await Promise.all([
    fetchPublicGameSnapshot(null), fetchPublicMatchContext(null),
  ]);
  return {
    appearances: appearanceFacts(games),
    games: hallOfFameGameFacts(games, new Map(contexts.map((match) => [match.id, match.seasonId]))),
  };
}
const getCareerFactsSnapshot = createPublicSnapshot("career-facts-v1", () => fetchCareerFacts());
export const getCareerFacts = () => getCareerFactsSnapshot(null);

/** Keep this direct query: the match preview awaits it in nested Suspense.
 * An unstable_cache wrapper previously hung that stream (e2e-mid/match.spec.ts).
 * Indexed participant reads can later narrow its scope without moving this
 * rendering boundary. */
export function fetchAllGamesForScouting() {
  return prisma.game.findMany({
    select: {
      players: true, radiantWin: true, durationSecs: true, startTime: true,
    },
  });
}

export async function fetchSeasonGameScores(seasonId: string) {
  return gameScores(await fetchPublicGameSnapshot(seasonId));
}
export async function getSeasonGameScores(seasonId: string) {
  return gameScores(await getPublicGameSnapshot(seasonId));
}
export async function fetchSeasonGamesForRecap(seasonId: string) {
  return recapGames(await fetchPublicGameSnapshot(seasonId));
}
export async function getSeasonGamesForRecap(seasonId: string) {
  return recapGames(await getPublicGameSnapshot(seasonId));
}
export async function fetchSeasonGameLeaders(seasonId: string) {
  return leaderGames(...await Promise.all([
    fetchPublicGameSnapshot(seasonId), fetchPublicMatchContext(seasonId),
  ]));
}
export async function getSeasonGameLeaders(seasonId: string) {
  return leaderGames(...await Promise.all([
    getPublicGameSnapshot(seasonId), getPublicMatchContext(seasonId),
  ]));
}
export async function fetchSeasonHeroGames(seasonId: string) {
  return heroGames(...await Promise.all([
    fetchPublicGameSnapshot(seasonId), fetchPublicMatchContext(seasonId), fetchPublicTeamNames(seasonId),
  ]));
}
export async function getSeasonHeroGames(seasonId: string) {
  return heroGames(...await Promise.all([
    getPublicGameSnapshot(seasonId), getPublicMatchContext(seasonId), getPublicTeamNames(seasonId),
  ]));
}

/**
 * Weekly honors readiness for a page body (/leaders): the same rows the
 * worker announces from, cached like every all-games roll-up (the result
 * revision and the "games" tag), so a view doesn't re-read the season's box
 * scores beside the cached leaderboards. The announcement paths keep reading
 * getSeasonHonorReadiness directly, and so does Home's honors line, which
 * sits in a nested Suspense where a cached wrapper has hung before.
 */
export const getPublicSeasonHonorReadiness = createPublicSnapshot(
  "honor-readiness-v3",
  async (seasonId) => (seasonId ? getSeasonHonorReadiness(seasonId, undefined, { settle: true }) : []),
);
