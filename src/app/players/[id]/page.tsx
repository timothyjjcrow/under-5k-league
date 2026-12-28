import { twitchConfigured } from "@/lib/twitch";
import { FollowLink } from "@/components/follow-links";
import { LEAGUE_CONFIG } from "@/lib/league-config";
import { notFound } from "next/navigation";
import { SectionNav } from "@/components/section-nav";
import { HighlightPreview } from "@/components/highlight-preview";
import { getHighlights } from "@/lib/highlights";
import { LeagueHighlights, PlayerActivityBand } from "@/components/player-highlights";
import { leagueImpact } from "@/lib/career-stats";
import { loadDuelActivity, loadInhouseActivity, signupActivity } from "@/lib/player-activity";
import { ProfileCareer } from "@/components/profile-career";
import {
  ProfileHeader,
  UnjoinedProfile,
} from "@/components/profile-header";
import { ProfileHeroesAndRecords } from "@/components/profile-heroes-records";
import { ProfileMatchHistory } from "@/components/profile-match-history";
import { ProfileOverview } from "@/components/profile-overview";
import { ProfilePerformance } from "@/components/profile-performance";
import { ProfilePubScouting } from "@/components/profile-pub-scouting";
import { profileMatch } from "@/lib/profile-match";
import { profileSections } from "@/lib/profile-sections";
import { profileCareerScope } from "@/lib/career-links";
import { prisma } from "@/lib/prisma";
import { getRecordWatchBook } from "@/lib/cached-queries";
import { loadProfileFixtures } from "@/lib/player-game-history";
import { getRosterHistory } from "@/lib/player-roster-history";
import { playerProfileMetadata, shareMetadata } from "@/lib/share-metadata";
import { loadProfileSeasonRows } from "@/lib/profile-season-history";
import { playerCardFacts } from "@/lib/player-card";
import { singleSearchParam } from "@/lib/search-params";
import { getActiveSeason } from "@/lib/season";
import { effectiveDotaAccountId } from "@/lib/dota-account";
import { heroById, parseHeroList } from "@/lib/heroes";
import { projectPlayoffField, tablePlaceOf } from "@/lib/playoff-field";
import { profileWantsCaptain } from "@/lib/player-directory-lifecycle";
import { matchRoundLabel, playoffTotalRounds } from "@/lib/schedule";
import { loadPlayoffRoundsBySeason } from "@/lib/playoff-rounds";
import { getSessionUser } from "@/lib/auth";
import {
  currentStreak,
  summarizePlayerGames,
  type PlayerGameLine,
} from "@/lib/player-stats";
import { profileGameFolds, profileGameRows } from "@/lib/profile-games";
import { recordWatchFor } from "@/lib/records";
import { hasText } from "@/lib/utils";
import styles from "./profile-details.module.css";
import { aboutText } from "@/lib/about-you";
import {
  parsePubStats,
  poolPubRecord,
  pubCheckedAgo,
  pubLastPlayed,
} from "@/lib/pub-stats";
import { pubScoutHasReads } from "@/lib/pub-scout";
import {
  MATCH_PHASE,
  MATCH_STATUS,
  REGISTRATION_STATUS,
} from "@/lib/constants";
import {
  groupBySeries,
  historyGameForm,
  pickStandout,
  recordedAverage,
  seasonHistoryView,
  seriesOpponent,
  seriesOutcome,
} from "@/lib/profile-history";
import { reportVerdicts } from "@/lib/benchmarks";
import { resolveChampionPresentation } from "@/lib/champion-presentation";
import { playoffRunTile, teamPlayoffRun } from "@/lib/playoff-run";
import { canViewLeagueContact } from "@/lib/visibility";
import { hasJoinedLeague } from "@/lib/profile-footprint";
import { loadPlayerPreviewFacts } from "@/lib/link-preview-metadata";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const player = await loadPlayerPreviewFacts(id);
  // notFound() in metadata: crawlers wait for metadata, so they get a real
  // 404 status. Browsers get streamed metadata, so the not-found page
  // arrives with a 200 and Next's noindex tag (its documented streaming
  // behaviour).
  if (!player) notFound();
  // An account that only signed in: a plain, unindexed page, no medal or
  // hero highlights (see UnjoinedProfile).
  if (!player.joined) {
    return {
      ...shareMetadata(
        `${player.name} · Player`,
        `${player.name} hasn't joined a ${LEAGUE_CONFIG.name} season yet.`,
      ),
      robots: { index: false },
    };
  }
  return playerProfileMetadata(player.name, player.highlights);
}

export default async function PlayerProfilePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ season?: string | string[] }>;
}) {
  const [{ id }, rawSearchParams] = await Promise.all([params, searchParams]);
  const historySeasonParam = singleSearchParam(rawSearchParams.season);
  if (historySeasonParam === null) notFound();
  const user = await prisma.user.findUnique({ where: { id } });
  if (!user) notFound();

  const [season, viewer, joined] = await Promise.all([
    getActiveSeason(),
    getSessionUser(),
    hasJoinedLeague(id),
  ]);
  const isSelf = viewer?.id === id;
  // Signing in once creates an account, and pick'em, fantasy and inhouse
  // boards link to it. Until they join something the league records, the page
  // is their name and avatar only: no season subtitle (it read as a signup),
  // medal, pub numbers or outbound links. The sign-in medal fetch stays; the
  // inhouse queue uses it to sanity-check typed MMR.
  if (!joined) {
    return (
      <UnjoinedProfile user={user} isSelf={isSelf} poolListed={!!season} />
    );
  }

  const [
    registration,
    membership,
    { seasonTeams, seasonMatches, games },
    rosterHistory,
    inhouse,
    duels,
    recordBook,
    viewerRegistration,
    coversServed,
    draft,
    clips,
  ] = await Promise.all([
    season
      ? prisma.registration.findUnique({
          where: { seasonId_userId: { seasonId: season.id, userId: id } },
        })
      : null,
    season
      ? prisma.teamMember.findFirst({
          where: { seasonId: season.id, userId: id },
          include: { team: { include: { captain: true } } },
        })
      : null,
    loadProfileFixtures(id, season),
    getRosterHistory(id),
    loadInhouseActivity(id),
    loadDuelActivity(id),
    // The all-time record book and every career best, cached once per result
    // revision ("games"-tagged, cached-queries.ts), so a view decodes no box
    // score. Awaited in the page body on purpose: an unstable_cache wrapper
    // awaited inside a nested Suspense component silently never resolved once.
    getRecordWatchBook(),
    season && viewer
      ? prisma.registration.findUnique({
          where: {
            seasonId_userId: { seasonId: season.id, userId: viewer.id },
          },
          select: { status: true },
        })
      : null,
    // Cover they actually served: bookings on COMPLETED matches (pending ones
    // are /me's to-do list, not history). Feeds the Seasons card's
    // "Stood in for N matches" credit.
    prisma.standinAssignment.findMany({
      where: { standinUserId: id, match: { status: MATCH_STATUS.COMPLETED } },
      select: {
        matchId: true,
        teamId: true,
        match: {
          select: {
            seasonId: true,
            homeTeam: { select: { id: true, name: true, logoUrl: true } },
            awayTeam: { select: { id: true, name: true, logoUrl: true } },
          },
        },
      },
    }),
    // Only for the "Wants to captain" badge's window (captain selection).
    season
      ? prisma.draft.findUnique({
          where: { seasonId: season.id },
          select: { status: true },
        })
      : null,
    getHighlights({ playerId: id, limit: 3 }),
  ]);

  const accountId = effectiveDotaAccountId(user);

  // A signup row exists for WITHDRAWN/REMOVED players too — only an ACTIVE one
  // may render as a live signup (MMR, roles, Standin badge, their goals and
  // note for captains). Both render exactly as unregistered: the subtitle is
  // the bare season name, never "Registered", so nobody reads them as
  // biddable, and whether someone withdrew or was removed is theirs (on /me)
  // and the admins' to know, not a public label.
  const activeReg =
    registration?.status === REGISTRATION_STATUS.ACTIVE ? registration : null;
  const canSeeLeagueContact = canViewLeagueContact(
    viewer,
    id,
    viewerRegistration?.status === REGISTRATION_STATUS.ACTIVE,
  );

  // All-time league records THIS player holds, and the one within reach.
  // The book is mapped as /records maps it (shared toRecordGames), so neither
  // can disagree with it.
  const heldRecords = recordBook.records.filter((r) => r.userId === id);
  const recordWatch = recordWatchFor(recordBook, id);

  // Pub scouting (public data — same visibility rule as the medal): the token
  // gate comes from poolPubRecord (null when nothing is scoutable), the hero
  // card uses the full stored top-5. One clock for every recency label.
  // The pub numbers show only for an ACTIVE signup this season, the people
  // captains scout and the admin sync keeps refreshing. Anyone else's
  // snapshot is whatever OpenDota said at their last refresh, which can be
  // months old, so it isn't shown as if it were current.
  // eslint-disable-next-line react-hooks/purity -- async server component
  const nowMs = Date.now();
  const pubScout = activeReg
    ? poolPubRecord(user.pubStats, user.pubStatsAt)
    : null;
  const pubLast = pubScout ? pubLastPlayed(pubScout, nowMs) : null;
  const pubHeroes = parsePubStats(user.pubStats)?.topHeroes ?? [];
  // How they play pubs, under the same active-signup rule as the W/L token.
  const pubScouting =
    pubScout?.scout && pubScoutHasReads(pubScout.scout) ? pubScout.scout : null;
  const pubCheckedLabel = pubCheckedAgo(
    user.pubStatsAt?.getTime() ?? null,
    nowMs,
  );

  // Seasons card: every season they played in, were rostered in, or stood in
  // for, with the champion resolved the same way every public page does. The
  // same read feeds their season card and its link picture.
  const [{ rows: seasonRows, teamLogos }, playoffRoundsBySeason, broadcast] = await Promise.all([
    loadProfileSeasonRows(id, { games, rosterHistory, covers: coversServed }),
    // The active bracket is already in seasonMatches. Only older playoff
    // fixtures need another read to label rounds such as "Semifinal".
    loadPlayoffRoundsBySeason(
      games
        .filter(g => g.match.phase === MATCH_PHASE.PLAYOFF && g.match.seasonId !== season?.id)
        .map(g => g.match.seasonId),
    ),
    // Use actual participation, including legitimate stand-ins and games
    // from before the participant index was built. Only fetch existence.
    twitchConfigured() && games.length ? prisma.broadcast.findFirst({
      where: { matchId: { in: Array.from(new Set(games.map(g => g.matchId))) } },
      select: { id: true },
    }) : null,
  ]);
  const activePlayoffRounds = playoffTotalRounds(seasonMatches);
  if (season) playoffRoundsBySeason.set(season.id, activePlayoffRounds);

  // Pull this player's line out of each imported game — every season's games.
  // The parsed box score is kept so achievements can identify each game's MVP;
  // won/mvp are computed once here and shared by the tiles, the badge math,
  // the standout game and the match-history rows.
  const gameRows = profileGameRows(id, games);

  const toLine = ({
    game,
    stat,
  }: (typeof gameRows)[number]): PlayerGameLine => ({
    isRadiant: stat.isRadiant,
    radiantWin: game.radiantWin,
    kills: stat.kills,
    deaths: stat.deaths,
    assists: stat.assists,
    heroId: stat.heroId,
  });
  const careerLines = gameRows.map(toLine);
  const seasonGames = season ? gameRows.filter(r => r.game.match.seasonId === season.id) : [];
  const seasonLines = seasonGames.map(toLine);
  const careerSummary = summarizePlayerGames(careerLines);
  const seasonSummary = summarizePlayerGames(seasonLines);
  // The overview's tiles show this season once it has games, career before.
  const hasSeasonGames = seasonSummary.games > 0;
  const overviewGames = hasSeasonGames ? seasonGames : gameRows;
  // Story links always pin a played season, even during a signup handoff.
  const storySeason = hasSeasonGames ? season : gameRows.reduce<(typeof games)[number]["match"]["season"] | null>(
    (latest, { game }) => !latest || game.match.season.createdAt > latest.createdAt
      ? game.match.season : latest, null,
  );
  // Trophy case, career report card and the hero card's per-hero W-L/KDA:
  // career-wide pure folds over the same rows as the match history (zero new
  // queries), shared with the link picture's season card.
  // NOTE: playerHeroPool tiebreaks games → winRate → heroId while the old
  // topHeroes source tiebreaks games → wins — a full tie can reorder tiles.
  const { badges, reportCard, leagueHeroes } = profileGameFolds(id, gameRows);
  // No letter grades until there are enough graded games to mean something,
  // and "Work on" only for the player themselves.
  const verdicts = reportVerdicts(reportCard, isSelf);

  // Their season card in the header, and the titles beside their name: the
  // reads above, folded by the rule their link picture uses too.
  const card = playerCardFacts({
    activeSeason: season ? { id: season.id, name: season.name } : null,
    signup: activeReg ? { mmr: activeReg.mmr, type: activeReg.type } : null,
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
    pubHeroes,
    report: reportCard,
    achievements: badges,
    recordsHeld: heldRecords.length,
  });

  const streak = currentStreak(careerLines); // newest-first (games desc)
  const streakLabel =
    streak.count > 1
      ? `${streak.type}${streak.count} streak${hasSeasonGames && streak.count > seasonLines.length ? " across seasons" : ""}`
      : undefined;
  const trend = [...gameRows].reverse().map(({ game, stat, won }) => ({
    id: game.id, match: game.matchId, heroId: stat.heroId, won,
    round: matchRoundLabel(game.match, playoffRoundsBySeason.get(game.match.seasonId) ?? 0),
    opponent: seriesOpponent(game.match, stat.teamId),
    kda: Math.round(((stat.kills + stat.assists) / Math.max(1, stat.deaths)) * 10) / 10,
    gpm: stat.gpm, net: stat.netWorth, hits: stat.lastHits,
  }));

  // Match history is one entry per series (how the league scores), latest
  // first. gameRows is newest-first, so series and seasons keep that order.
  const seriesHistory = groupBySeries(
    gameRows.map((row) => ({
      ...row,
      matchId: row.game.matchId,
      startTime: row.game.startTime,
    })),
  ).map(({ matchId, games: seriesGames }) => {
    const match = seriesGames[0].game.match;
    // The team they played for in this series (a standin's covered team).
    const teamId =
      seriesGames
        .map((row) => row.stat.teamId)
        .find((t) => t === match.homeTeamId || t === match.awayTeamId) ?? null;
    const firstPlayed = seriesGames.find((row) => row.game.startTime > 0);
    const playedAt = firstPlayed
      ? new Date(firstPlayed.game.startTime * 1000)
      : match.scheduledAt;
    return {
      matchId,
      match,
      games: seriesGames,
      outcome: seriesOutcome(match, teamId, seriesGames),
      opponentName: seriesOpponent(match, teamId),
      round: matchRoundLabel(
        match,
        playoffRoundsBySeason.get(match.seasonId) ?? 0,
      ),
      playedAt,
    };
  });
  const history = seasonHistoryView(seriesHistory, historySeasonParam);
  const careerScope = profileCareerScope(historySeasonParam, gameRows.length > 0, history.selected, seasonRows);
  const selectedSeason = careerScope?.selected;
  const selectedGames = selectedSeason
    ? gameRows.filter(row => row.game.match.seasonId === selectedSeason.seasonId)
    : gameRows;
  const latestLeagueGame = gameRows.find((row) => row.game.startTime > 0);

  // Team + record for this season, if drafted.
  const team = membership?.team ?? null;
  const field =
    season && team && seasonTeams.length
      ? projectPlayoffField(seasonTeams, seasonMatches, season)
      : null;
  const teamRow = team
    ? field?.standings.find((s) => s.teamId === team.id)
    : undefined;
  // Its place in its own table: within its group in a group season, where
  // an index of the whole standings is no place at all.
  const teamPlace = team && field ? tablePlaceOf(field, team.id) : null;
  // Once the season has a bracket, the regular-season rank stops saying where
  // the team stands: the tile shows their playoff run instead.
  const playoffRun =
    team && season
      ? teamPlayoffRun(
          team.id,
          seasonMatches,
          resolveChampionPresentation(season, seasonMatches).championTeamId,
        )
      : null;
  const playoffTile = playoffRun ? playoffRunTile(playoffRun) : null;

  const isStandin = activeReg?.type === "STANDIN";
  const isCaptain = !!membership?.isCaptain;
  // The season card names the season and how they took part: the current
  // one while they are in it, else their latest league season (so last
  // season's champion still reads as one after the handoff). Only a player
  // with no season of their own keeps the bare season name under theirs.
  const inCurrentSeason = !!activeReg || !!team;
  const subtitle = card.season ? null : (season?.name ?? null);
  // Their own signup link belongs to the current season, never to a past
  // season's card.
  const editSignupLink =
    isSelf && !!season && (inCurrentSeason || seasonRows.length === 0);
  const mostPlayed = careerSummary.topHeroes[0]
    ? heroById(careerSummary.topHeroes[0].heroId)
    : null;
  const favorite = parseHeroList(activeReg?.favoriteHeroes).matched[0];

  const hasLeagueGames = gameRows.length > 0;
  // What they wrote about themselves, shown once under the header. Signups
  // from before the form had one "About you" box keep two answers; they show
  // joined, never one dropped.
  const signupAbout = activeReg ? aboutText(activeReg) || null : null;
  // Only while they could still be picked as one (the /players badge's
  // window); once the auction starts, or once on a team, it is old news.
  const wantsCaptainNow =
    !!season &&
    profileWantsCaptain({
      wantsCaptain: !!activeReg?.wantsCaptain,
      onTeam: !!team,
      standin: isStandin,
      seasonStatus: season.status,
      draftStatus: draft?.status,
    });
  const selfPickedHeroes = activeReg?.favoriteHeroes;

  // Economy averages + a standout game. Net-worth/GPM/last-hits are optional per
  // game (older imports may lack them), so average only over games that have it.
  const avgNet = recordedAverage(gameRows.map((r) => r.stat.netWorth));
  const avgGpm = recordedAverage(gameRows.map((r) => r.stat.gpm));
  const avgLh = recordedAverage(gameRows.map((r) => r.stat.lastHits));
  // Their best performance by impact points (the Match MVP rating), so a
  // support's big game can stand out, not just the richest one.
  const bestGame = pickStandout(gameRows);
  const bestView = bestGame
    ? {
        matchId: bestGame.game.matchId,
        gameId: bestGame.game.id,
        hero: heroById(bestGame.stat.heroId),
        heroId: bestGame.stat.heroId,
        won: bestGame.won,
        kills: bestGame.stat.kills,
        deaths: bestGame.stat.deaths,
        assists: bestGame.stat.assists,
        netWorth: bestGame.stat.netWorth,
        gpm: bestGame.stat.gpm,
        round: matchRoundLabel(
          bestGame.game.match,
          playoffRoundsBySeason.get(bestGame.game.match.seasonId) ?? 0,
        ),
        opponent: seriesOpponent(bestGame.game.match, bestGame.stat.teamId),
      }
    : null;

  const teamSpotlight = team
    ? profileMatch(
        seasonMatches.filter(
          (match) =>
            match.homeTeamId === team.id || match.awayTeamId === team.id,
        ),
        nowMs,
        season?.status !== "COMPLETE",
      )
    : null;
  const featuredMatch = teamSpotlight ?? latestLeagueGame?.game.match ?? null;
  const featured = featuredMatch
    ? {
        match: featuredMatch,
        teams: teamSpotlight
          ? seasonTeams
          : latestLeagueGame
            ? [
                latestLeagueGame.game.match.homeTeam,
                latestLeagueGame.game.match.awayTeam,
              ]
            : [],
        playoffRounds: teamSpotlight
          ? activePlayoffRounds
          : latestLeagueGame
            ? (playoffRoundsBySeason.get(
                latestLeagueGame.game.match.seasonId,
              ) ?? 0)
            : 0,
        nowMs,
        teamContext: !!teamSpotlight,
      }
    : null;

  // Which bands render (and the tabs that jump to them), decided once.
  const sections = profileSections({
    leagueGames: hasLeagueGames,
    highlights: clips.length > 0,
    economy: avgNet != null || avgGpm != null,
    gradedGames: reportCard.graded > 0,
    heroes:
      leagueHeroes.length > 0 ||
      pubHeroes.length > 0 ||
      hasText(selfPickedHeroes),
    pubScouting: pubScouting != null,
    records: heldRecords.length > 0,
    recordWatch: recordWatch != null,
    achievements: badges.length > 0,
    seasons: seasonRows.length > 0,
    inhouse: !!inhouse,
  });

  return (
    <div className="space-y-5">
      <ProfileHeader
        user={user}
        isSelf={isSelf}
        poolListed={!!season}
        poolSeasonId={activeReg ? season?.id : undefined}
        canSeeLeagueContact={canSeeLeagueContact}
        comparable={hasLeagueGames}
        hasBroadcast={!!broadcast}
        careerScope={careerScope}
        recentGames={selectedGames.slice(0, 5).map(({ game, stat, won }) => ({
          matchId: game.matchId,
          gameId: game.id,
          heroId: stat.heroId,
          won,
          kda: `${stat.kills}/${stat.deaths}/${stat.assists}`,
          opponent: seriesOpponent(game.match, stat.teamId),
        }))}
        signatureHero={
          mostPlayed
            ? { hero: mostPlayed, label: "Most played" }
            : favorite
              ? { hero: favorite, label: "Favorite" }
              : null
        }
        isCaptain={isCaptain}
        isStandin={isStandin}
        wantsCaptainNow={wantsCaptainNow}
        subtitle={subtitle}
        editSignupLink={editSignupLink}
        signup={activeReg}
        pubScout={pubScout}
        pubLast={pubLast}
        nowMs={nowMs}
        accountId={accountId}
        card={card}
        signupAbout={signupAbout}
        follow={<FollowLink userId={viewer?.id} kind="player" subjectId={id} label={user.name} />}
      />

      {/* Tabs only earn their space with three or more sections to jump
          between; a new signup's page is short enough to scroll. */}
      {sections.nav.length >= 3 ? (
        <SectionNav items={sections.nav} label="Player sections" sticky />
      ) : null}

      <div className="@container">
        <ProfileOverview
          hasLeagueGames={hasLeagueGames}
          hasSeasonGames={hasSeasonGames}
          seasonName={season?.name}
          seasonSummary={seasonSummary}
          careerSummary={careerSummary}
          streakLabel={streakLabel}
          team={
            team
              ? {
                  rank: teamPlace?.place ?? 0,
                  groupKey: teamPlace?.groupKey ?? null,
                  row: teamRow,
                  playoffTile,
                }
              : null
          }
          featured={featured}
          inhouseUserId={sections.inhouseInOverview ? user.id : null}
        >
          {storySeason && (
            <LeagueHighlights playerId={id} story={storySeason} games={overviewGames}
              impact={leagueImpact(overviewGames)} career={!hasSeasonGames} />
          )}
          <PlayerActivityBand playerId={id} activity={{
            // Pub scouting below covers the same games in more detail, and
            // Hero pool lists every signup favorite.
            pubs: pubScouting ? null : signupActivity(pubScout, null).pubs,
            favoriteHeroId: null,
            inhouse,
            duels,
          }} />
        </ProfileOverview>
      </div>

      <div className={styles.details}>
        {sections.matches ? (
          <ProfileMatchHistory
            playerId={id}
            history={history}
            form={historyGameForm(selectedGames)}
            emptySeason={selectedSeason && !careerScope?.played ? selectedSeason.seasonName : undefined}
          />
        ) : null}

        <HighlightPreview
          id="player-highlights"
          title="Player highlights"
          clips={clips}
          href={`/highlights?${new URLSearchParams({ player: id })}`}
          action="All player clips"
        />

        {sections.performance ? (
          <ProfilePerformance
            showPerformance={sections.performanceCard}
            showReportCard={sections.reportCard}
            avgNet={avgNet}
            avgGpm={avgGpm}
            avgLh={avgLh}
            trend={trend}
            bestView={bestView}
            reportCard={reportCard}
            verdicts={verdicts}
          />
        ) : null}

        {sections.profile ? (
          <ProfileHeroesAndRecords
            scouting={
              pubScouting ? (
                <ProfilePubScouting
                  scout={pubScouting}
                  context={{
                    roles: activeReg?.roles,
                    signupMmr: activeReg?.mmr,
                    rankTier: user.rankTier,
                    league: LEAGUE_CONFIG.region,
                  }}
                  checkedLabel={pubCheckedLabel}
                />
              ) : null
            }
            showHeroes={sections.heroes}
            showRecords={sections.records}
            leagueHeroes={leagueHeroes}
            selfPickedHeroes={selfPickedHeroes}
            pubHeroes={pubHeroes}
            pubCheckedLabel={pubCheckedLabel}
            heldRecords={heldRecords}
            recordWatch={recordWatch}
          />
        ) : null}

        {sections.career ? (
          <ProfileCareer
            badges={badges}
            seasonRows={seasonRows}
            teamLogos={teamLogos}
            inhouseUserId={sections.inhouseInCareer ? user.id : null}
          />
        ) : null}
      </div>
    </div>
  );
}
