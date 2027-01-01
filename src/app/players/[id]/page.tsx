import { twitchConfigured } from "@/lib/twitch";
import { FollowLink } from "@/components/follow-links";
import { LEAGUE_CONFIG } from "@/lib/league-config";
import { notFound } from "next/navigation";
import { MovedSections } from "@/components/moved-sections";
import { PlayerTabs } from "@/components/player-page-header";
import { HighlightPreview } from "@/components/highlight-preview";
import { getHighlights } from "@/lib/highlights";
import { PlayerActivityBand } from "@/components/player-highlights";
import { loadDuelActivity, loadInhouseActivity, signupActivity } from "@/lib/player-activity";
import { PlayerSeasons } from "@/components/player-seasons";
import { ProfileHeader } from "@/components/profile-header";
import { UnjoinedProfile } from "@/components/unjoined-profile";
import { ProfileHeroPool, ProfileRecords } from "@/components/profile-heroes-records";
import { ProfileForm, ProfileOverview } from "@/components/profile-overview";
import { YouAndThem } from "@/components/you-and-them";
import { ProfilePubScouting } from "@/components/profile-pub-scouting";
import { ProfileLiveMmr } from "@/components/profile-live-mmr";
import { loadLiveMmrRow } from "@/lib/inhouse-rating-service";
import { profileMatch } from "@/lib/profile-match";
import { profilePubs } from "@/lib/profile-pubs";
import { movedPlayerSections, profileCareerScope } from "@/lib/career-links";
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
import { playoffTotalRounds } from "@/lib/schedule";
import { loadPlayoffRoundsBySeason } from "@/lib/playoff-rounds";
import { getSessionUser } from "@/lib/auth";
import {
  currentStreak,
  summarizePlayerGames,
  type PlayerGameLine,
} from "@/lib/player-stats";
import { profileGameFolds, profileGameRows } from "@/lib/profile-games";
import { sharedRecord } from "@/lib/rivalries";
import { recordWatchFor } from "@/lib/records";
import { aboutText } from "@/lib/about-you";
import {
  MATCH_PHASE,
  MATCH_STATUS,
  REGISTRATION_STATUS,
} from "@/lib/constants";
import { seriesOpponent } from "@/lib/profile-history";
import { resolveChampionPresentation } from "@/lib/champion-presentation";
import { playoffRunTile, teamPlayoffRun } from "@/lib/playoff-run";
import { canViewLeagueContact } from "@/lib/visibility";
import { canStaff } from "@/lib/staff-permissions";
import { staffRefusal } from "@/lib/staff-scope";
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
  // An account that only signed in: an unindexed page whose preview names no
  // medal or heroes (the page itself shows them, see UnjoinedProfile).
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

  const [season, viewer, joined, liveRow] = await Promise.all([
    getActiveSeason(),
    getSessionUser(),
    hasJoinedLeague(id),
    loadLiveMmrRow(id),
  ]);
  const isSelf = viewer?.id === id;
  // Admins, and moderators for anyone but themselves and other staff.
  const canEditLive =
    !!viewer &&
    canStaff(viewer.role, "liveMmr") &&
    (await staffRefusal(viewer, { userIds: [id] })) === null;
  const liveMmr = liveRow ? (
    <ProfileLiveMmr row={liveRow} canEdit={canEditLive} />
  ) : null;
  // Signing in once creates an account, and pick'em, fantasy and inhouse
  // boards link to it, the inhouse queue above all: the others in it look a
  // newcomer up before the first game (Tim, 2027-01-01). So their links,
  // medal and pub record, all stored at the sign-in, show at once. The page
  // never reads as a season signup: it says they haven't joined one.
  if (!joined) {
    // eslint-disable-next-line react-hooks/purity -- async server component
    const nowMs = Date.now();
    const pubs = profilePubs(user, true, nowMs);
    return (
      <div className="space-y-5">
        <UnjoinedProfile
          user={user}
          isSelf={isSelf}
          poolListed={!!season}
          accountId={effectiveDotaAccountId(user)}
          pubScout={pubs.record}
          checkedLabel={pubs.checkedLabel}
          nowMs={nowMs}
          liveMmr={liveMmr}
        />
        <PubReport pubs={pubs} rankTier={user.rankTier} />
      </div>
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

  // One clock for every recency label.
  // eslint-disable-next-line react-hooks/purity -- async server component
  const nowMs = Date.now();
  // A player who only plays inhouses has no signup to show their pubs, and
  // the next ten to meet them still look them up. Someone who withdrew or was
  // removed, or whose seasons are past, keeps them hidden.
  const inhouseOnly = !registration && rosterHistory.length === 0 && games.length === 0;
  const pubs = profilePubs(user, !!activeReg || inhouseOnly, nowMs);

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
  // Trophy case, career report card and the hero card's per-hero W-L/KDA:
  // career-wide pure folds over the same rows as the match history (zero new
  // queries), shared with the link picture's season card.
  // NOTE: playerHeroPool tiebreaks games → winRate → heroId while the old
  // topHeroes source tiebreaks games → wins — a full tie can reorder tiles.
  const { badges, reportCard, leagueHeroes } = profileGameFolds(id, gameRows);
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
    pubHeroes: pubs.allTimeHeroes,
    report: reportCard,
    achievements: badges,
    recordsHeld: heldRecords.length,
  });

  const streak = currentStreak(careerLines); // newest-first (games desc)
  const streakLabel =
    streak.count > 1
      ? `${streak.type}${streak.count} streak${hasSeasonGames && streak.count > seasonLines.length ? " across seasons" : ""}`
      : undefined;
  // `?season=` scopes the latest games, Wrapped and the tabs beside them.
  const requested = gameRows.find(({ game }) => game.match.seasonId === historySeasonParam)?.game.match;
  const careerScope = profileCareerScope(
    historySeasonParam, gameRows.length > 0,
    requested && { seasonId: requested.seasonId, seasonName: requested.season.name },
    seasonRows,
  );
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
  // Not a title their name already wears.
  const playoffTile = playoffRun &&
    !(playoffRun.kind === "champion" && card.titles.some((t) => t.seasonId === season?.id))
    ? playoffRunTile(playoffRun) : null;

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
  // The viewer's own games with and against them, from the same rows.
  const shared = viewer && !isSelf ? sharedRecord(gameRows, viewer.id) : null;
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

  return (
    <div className="space-y-5">
      <ProfileHeader
        user={user}
        isSelf={isSelf}
        poolListed={!!season}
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
        pubScout={pubs.record}
        pubLast={pubs.lastPlayed}
        nowMs={nowMs}
        accountId={accountId}
        card={card}
        form={hasLeagueGames ? (
          <ProfileForm
            hasSeasonGames={hasSeasonGames}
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
          />
        ) : null}
        together={shared && viewer ? (
          <YouAndThem viewerId={viewer.id} player={user} record={shared} />
        ) : null}
        signupAbout={signupAbout}
        liveMmr={liveMmr}
        tabs={hasLeagueGames ? <PlayerTabs playerId={id} active="overview" seasonId={selectedSeason?.seasonId} /> : null}
        follow={<FollowLink userId={viewer?.id} kind="player" subjectId={id} label={user.name} />}
      />

      {/* A player with league games has a page for each kind of detail. One
          without keeps a single page: what captains scout, straight below
          the name. */}
      {hasLeagueGames ? <MovedSections targets={movedPlayerSections(id, selectedSeason?.seasonId)} /> : null}

      <div className="@container">
        <ProfileOverview
          hasLeagueGames={hasLeagueGames}
          featured={featured}
          inhouseUserId={!hasLeagueGames && inhouse ? user.id : null}
        >
          <PlayerActivityBand playerId={id} activity={{
            // The pub card steps aside for the scouting report, which covers
            // the same games (below, or on Heroes & pubs).
            pubs: hasLeagueGames || pubs.scout ? null : signupActivity(pubs.record, null).pubs,
            favoriteHeroId: null,
            inhouse,
            duels,
          }} />
        </ProfileOverview>
      </div>

      <ProfileRecords heldRecords={heldRecords} recordWatch={recordWatch} />

      <HighlightPreview
        id="player-highlights"
        title="Player highlights"
        clips={clips}
        href={`/highlights?${new URLSearchParams({ player: id })}`}
        action="All player clips"
      />

      {hasLeagueGames ? null : <>
        <PubReport pubs={pubs} rankTier={user.rankTier} signup={activeReg} leagueHeroes={leagueHeroes} />
        <PlayerSeasons rows={seasonRows} teamLogos={teamLogos} />
      </>}
    </div>
  );
}

/** What their pubs say: the scouting report, then their hero pool. */
function PubReport({
  pubs,
  rankTier,
  signup = null,
  leagueHeroes = [],
}: {
  pubs: ReturnType<typeof profilePubs>;
  rankTier: number | null;
  /** Their ACTIVE signup this season, if any. */
  signup?: { roles: string; mmr: number; favoriteHeroes: string } | null;
  leagueHeroes?: React.ComponentProps<typeof ProfileHeroPool>["leagueHeroes"];
}) {
  return (
    <>
      {pubs.scout ? (
        <div className="@container">
          <ProfilePubScouting
            scout={pubs.scout}
            context={{
              roles: signup?.roles,
              signupMmr: signup?.mmr,
              rankTier,
              league: LEAGUE_CONFIG.region,
            }}
            checkedLabel={pubs.checkedLabel}
          />
        </div>
      ) : null}
      <ProfileHeroPool
        leagueHeroes={leagueHeroes}
        selfPickedHeroes={signup?.favoriteHeroes}
        pubHeroes={pubs.allTimeHeroes}
        recentPubHeroes={pubs.recentHeroes}
        recentPubLabel={pubs.recentLabel}
        pubCheckedLabel={pubs.checkedLabel}
      />
    </>
  );
}
