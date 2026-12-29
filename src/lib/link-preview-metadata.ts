// generateMetadata for pages whose link preview names the season, the
// fixture or the player, and the facts a match's or player's preview text and
// picture share (link-preview-images.ts). Each loader reads only what its
// preview needs: request-cached reads the page itself also makes (the active
// season, Home's snapshot), or a few small rows. The one exception is a
// player's picture, which is their profile's season card and so makes the
// profile's reads for it (loadPlayerCardFacts). The sentences themselves live
// in link-preview.ts.

import type { Metadata } from "next";
import { prisma } from "./prisma";
import { getActiveSeason } from "./season";
import { getSessionUser } from "./auth";
import { getSeasonMatches, getSeasonSnapshot } from "./queries";
import { getRecordWatchBook } from "./cached-queries";
import { LEAGUE_CONFIG } from "./league-config";
import { shareMetadata } from "./share-metadata";
import {
  MATCH_PHASE,
  MATCH_STATUS,
  REGISTRATION_STATUS,
  SEASON_STATUS,
} from "./constants";
import { resolveChampionPresentation } from "./champion-presentation";
import { groupPlayoffRounds, matchRoundLabel } from "./schedule";
import { getPlayerGameFacts } from "./player-game-history";
import { getRosterHistory } from "./player-roster-history";
import { playerCardFacts, type PlayerCardFacts } from "./player-card";
import { profileGameFolds, profileGameRows } from "./profile-games";
import { loadProfileSeasonRows } from "./profile-season-history";
import { hasJoinedLeague } from "./profile-footprint";
import {
  decodeGamePlayers,
  summarizePlayerGames,
  trustedGamePlayers,
} from "./player-stats";
import { heroById } from "./heroes";
import { parsePubStats } from "./pub-stats";
import { rankMedalName } from "./rank";
import {
  homePreview,
  matchPreview,
  seasonPagePreview,
  type SeasonPage,
} from "./link-preview";

const SEASON_PAGE_PATHS: Record<SeasonPage, string> = {
  schedule: "/schedule",
  teams: "/teams",
  players: "/players",
  draft: "/draft",
};

/**
 * Home: "Copy invite link" shares this page, so its preview carries the
 * season. The tab keeps the plain league name. Every read here is one Home's
 * page makes in the same request (its snapshot, and its match list once the
 * season is complete), so the preview adds no queries.
 */
export async function homeMetadata(): Promise<Metadata> {
  const user = await getSessionUser();
  const snapshot = await getSeasonSnapshot(user?.id);
  const season = snapshot?.season;
  const preview = homePreview(
    snapshot && season
      ? {
          name: season.name,
          status: season.status,
          draftStatus: snapshot.draftStatus,
          playerCount: snapshot.playerCount,
          draftAt: season.draftAt,
          matchSchedule: season.matchSchedule,
          // Request-cached: Home's page reads the same list in this phase.
          fixtures:
            season.status === SEASON_STATUS.REGULAR_SEASON
              ? await getSeasonMatches(season.id)
              : [],
          championName:
            season.status === SEASON_STATUS.COMPLETE
              ? await championName(season, snapshot.teams)
              : null,
        }
      : null,
    Date.now(),
  );
  return {
    ...shareMetadata(preview.title, preview.description, "/"),
    title: { absolute: LEAGUE_CONFIG.name },
  };
}

/**
 * The champion Home may name, by the resolver Home's page uses: the bracket
 * must agree with the season row.
 */
async function championName(
  season: { id: string; status: string; championTeamId: string | null },
  teams: readonly { id: string; name: string }[],
): Promise<string | null> {
  if (!season.championTeamId) return null;
  const { championTeamId } = resolveChampionPresentation(
    season,
    await getSeasonMatches(season.id),
  );
  return teams.find((team) => team.id === championTeamId)?.name ?? null;
}

/** Schedule, Teams, Players and Draft: the page's name and the season. */
export async function seasonPageMetadata(page: SeasonPage): Promise<Metadata> {
  const season = await getActiveSeason();
  const preview = seasonPagePreview(
    page,
    season
      ? { name: season.name, status: season.status, draftAt: season.draftAt }
      : null,
    Date.now(),
  );
  return shareMetadata(
    preview.title,
    preview.description,
    SEASON_PAGE_PATHS[page],
    // Schedule is the running season's page (/seasons/<id> opens it), so a
    // shared link to either shows the season's picture.
    page === "schedule" && season
      ? {
          image: {
            openGraph: `/seasons/${season.id}/opengraph-image`,
            twitter: `/seasons/${season.id}/twitter-image`,
            alt: "The season: its phase, size and champion",
          },
        }
      : undefined,
  );
}

/**
 * A match's link preview facts, for its text and its picture: the fixture
 * with both teams and its season, and its round's name ("Week 3",
 * "Semifinal"). Null when there is no such match.
 */
export async function loadMatchPreviewFacts(id: string) {
  const match = await prisma.match.findUnique({
    where: { id },
    select: {
      seasonId: true,
      week: true,
      phase: true,
      bracketSlot: true,
      bestOf: true,
      status: true,
      homeScore: true,
      awayScore: true,
      winnerTeamId: true,
      forfeit: true,
      scheduledAt: true,
      homeTeamId: true,
      awayTeamId: true,
      homeTeam: { select: { name: true, logoUrl: true } },
      awayTeam: { select: { name: true, logoUrl: true } },
      season: { select: { name: true } },
    },
  });
  if (!match) return null;
  // A playoff round's name depends on the bracket's depth.
  const bracket =
    match.phase === MATCH_PHASE.PLAYOFF || match.phase === MATCH_PHASE.FINAL
      ? await prisma.match.findMany({
          where: {
            seasonId: match.seasonId,
            phase: { in: [MATCH_PHASE.PLAYOFF, MATCH_PHASE.FINAL] },
          },
          select: { phase: true, bracketSlot: true },
        })
      : [];
  return {
    match,
    round: matchRoundLabel(match, groupPlayoffRounds(bracket).totalRounds),
  };
}

/** Page text reuses the fixture and round already loaded for the scoreboard.
 * The standalone preview image keeps its narrower loadMatchPreviewFacts read. */
export function matchMetadata({
  match, round,
}: NonNullable<Awaited<ReturnType<typeof loadMatchPreviewFacts>>>): Metadata {
  const preview = matchPreview({
    round,
    seasonName: match.season.name,
    homeTeamId: match.homeTeamId,
    awayTeamId: match.awayTeamId,
    homeName: match.homeTeam.name,
    awayName: match.awayTeam.name,
    status: match.status,
    homeScore: match.homeScore,
    awayScore: match.awayScore,
    winnerTeamId: match.winnerTeamId,
    forfeit: match.forfeit,
    scheduledAt: match.scheduledAt,
    bestOf: match.bestOf,
  });
  // The match's own picture (matches/[id]/opengraph-image).
  return shareMetadata(preview.title, preview.description, undefined, {
    pageImage: true,
  });
}

/**
 * A player's link preview facts, for its text and its picture: name and
 * avatar, whether they have joined anything the league records (an account
 * that only signed in gets a plain preview, see UnjoinedProfile), and the
 * highlights: medal, league record and most-played hero (else their pub
 * favourite). Null when there is no such player.
 */
export async function loadPlayerPreviewFacts(id: string): Promise<{
  name: string;
  avatar: string | null;
  joined: boolean;
  highlights: string[];
} | null> {
  const [user, gameScores, joined] = await Promise.all([
    prisma.user.findUnique({
      where: { id },
      select: { name: true, avatar: true, rankTier: true, pubStats: true },
    }),
    getPlayerGameFacts(id),
    hasJoinedLeague(id),
  ]);
  if (!user) return null;
  if (!joined) {
    return { name: user.name, avatar: user.avatar, joined: false, highlights: [] };
  }
  const rank = rankMedalName(user.rankTier);
  const summary = summarizePlayerGames(
    gameScores.flatMap(({ players, radiantWin }) =>
      trustedGamePlayers(decodeGamePlayers(players))
        .filter((player) => player.userId === id)
        .map((player) => ({
          radiantWin,
          isRadiant: player.isRadiant,
          kills: player.kills,
          deaths: player.deaths,
          assists: player.assists,
          heroId: player.heroId,
        })),
    ),
  );
  const favoriteHero = heroById(
    summary.topHeroes[0]?.heroId ??
      parsePubStats(user.pubStats)?.topHeroes[0]?.heroId ??
      0,
  );
  const highlights = [
    rank !== "Unranked" ? `${rank} medal` : null,
    summary.games > 0
      ? `${summary.wins}–${summary.losses} league record`
      : null,
    favoriteHero ? `${favoriteHero.name} player` : null,
  ].filter((highlight): highlight is string => highlight !== null);
  return { name: user.name, avatar: user.avatar, joined: true, highlights };
}

/**
 * A player's season card for their link picture: the facts their profile's
 * header card shows (playerCardFacts), from the reads the profile makes for
 * it: their signup and roster spot this season, their season history (games,
 * tenures and cover served, never today's roster alone), the same folds over
 * their games (profileGameFolds) and the record book. Null when there is no
 * such player; "unjoined" for an account that only signed in, whose preview
 * stays the league's own picture. The link text keeps its own highlights
 * (loadPlayerPreviewFacts).
 */
export async function loadPlayerCardFacts(id: string): Promise<
  | { name: string; avatar: string | null; card: PlayerCardFacts }
  | "unjoined"
  | null
> {
  const [user, joined, season] = await Promise.all([
    prisma.user.findUnique({
      where: { id },
      select: { name: true, avatar: true, rankTier: true, pubStats: true },
    }),
    hasJoinedLeague(id),
    getActiveSeason(),
  ]);
  if (!user) return null;
  if (!joined) return "unjoined";
  const teamRef = { select: { id: true, name: true, logoUrl: true } } as const;
  const [registration, membership, rosterHistory, gameFacts, covers, recordBook] =
    await Promise.all([
      season
        ? prisma.registration.findUnique({
            where: { seasonId_userId: { seasonId: season.id, userId: id } },
            select: { status: true, mmr: true, type: true },
          })
        : null,
      season
        ? prisma.teamMember.findFirst({
            where: { seasonId: season.id, userId: id },
            select: { isCaptain: true, team: teamRef },
          })
        : null,
      getRosterHistory(id),
      getPlayerGameFacts(id),
      // Cover they served: bookings on COMPLETED matches, as the profile's
      // Seasons card counts them.
      prisma.standinAssignment.findMany({
        where: { standinUserId: id, match: { status: MATCH_STATUS.COMPLETED } },
        select: {
          matchId: true,
          teamId: true,
          match: {
            select: { seasonId: true, homeTeam: teamRef, awayTeam: teamRef },
          },
        },
      }),
      getRecordWatchBook(),
    ]);
  const myGameIds = gameFacts
    .filter((game) =>
      trustedGamePlayers(decodeGamePlayers(game.players)).some(
        (player) => player.userId === id,
      ),
    )
    .map((game) => game.id);
  const games = myGameIds.length
    ? await prisma.game.findMany({
        where: { id: { in: myGameIds } },
        select: {
          id: true,
          matchId: true,
          players: true,
          radiantWin: true,
          durationSecs: true,
          startTime: true,
          match: {
            select: { seasonId: true, homeTeam: teamRef, awayTeam: teamRef },
          },
        },
        orderBy: { startTime: "desc" },
      })
    : [];
  const { rows: seasonRows, teamLogos } = await loadProfileSeasonRows(id, {
    games,
    rosterHistory,
    covers,
  });
  const { badges, reportCard, leagueHeroes } = profileGameFolds(
    id,
    profileGameRows(id, games),
  );
  // Only an ACTIVE signup is a live one (the profile's activeReg).
  const signup =
    registration?.status === REGISTRATION_STATUS.ACTIVE ? registration : null;
  return {
    name: user.name,
    avatar: user.avatar,
    card: playerCardFacts({
      activeSeason: season ? { id: season.id, name: season.name } : null,
      signup: signup ? { mmr: signup.mmr, type: signup.type } : null,
      membership: membership
        ? {
            teamId: membership.team.id,
            teamName: membership.team.name,
            teamLogoUrl: membership.team.logoUrl,
            isCaptain: membership.isCaptain,
          }
        : null,
      seasonRows,
      teamLogos,
      rankTier: user.rankTier,
      leagueHeroes,
      pubHeroes: parsePubStats(user.pubStats)?.topHeroes ?? [],
      report: reportCard,
      achievements: badges,
      recordsHeld: recordBook.records.filter(
        (record) => record.userId === id,
      ).length,
    }),
  };
}
