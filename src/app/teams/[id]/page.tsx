import { SiteResult } from "@/components/tv-spoilers";
import { twitchConfigured } from "@/lib/twitch";
import { FollowLink } from "@/components/follow-links";
import { AddToCalendar } from "@/components/add-to-calendar";
import { resolveSiteUrl } from "@/lib/site-url";
import { LEAGUE_CONFIG } from "@/lib/league-config";
import {
  PlayoffOutlook,
  settledPlayoffStatus,
} from "@/components/playoff-outlook";
import Link from "@/components/app-link";
import { LiveWatchLink } from "@/components/live-watch-link";
import { ContextBackLink, SourceBackLink } from "@/components/context-back-link";
import { MoreMenu } from "@/components/more-menu";
import { loadTeamScrims, TeamScrims } from "./team-scrims";
import { TeamRoomLinks } from "@/components/team-room-links";
import { ShareButton } from "@/components/share-button";
import { TeamFixtures } from "./team-fixtures";
import { SectionNav } from "@/components/section-nav";
import { ProfileMatchSpotlight } from "@/components/profile-match-spotlight";
import { profileMatch, profileMatchState } from "@/lib/profile-match";
import { formatLeagueMatchTime } from "@/lib/match-time";
import { getSeasonGameScores } from "@/lib/cached-queries";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { getSessionUser } from "@/lib/auth";
import { DiscordTag } from "@/components/discord-tag";
import { shareMetadata } from "@/lib/share-metadata";
import { LocalTime } from "@/components/local-time";
import { Countdown } from "@/components/countdown";
import { DRAFT_PASSED_LABEL } from "@/lib/season-copy";
import { seasonScenarioReport } from "@/lib/stakes";
import { rivalPath } from "@/lib/rivalries";
import { rootingGuideHref } from "@/lib/rooting-link";
import { projectPlayoffField } from "@/lib/playoff-field";
import type { TeamScenario } from "@/lib/scenarios";
import type { TeamStanding } from "@/lib/standings";
import {
  headToHead,
  recentForm,
  rematches,
  teamFixtureOrder,
  type FormResult,
} from "@/lib/team-matches";
import {
  matchRoundLabel,
  playoffTotalRounds,
  teamByeWeek,
} from "@/lib/schedule";
import { ByeWeekNote } from "@/components/bye-week-note";
import { roleCoverage, rosterAverageMmr } from "@/lib/pool-stats";
import {
  summarizePlayerGames,
  type PlayerGameLine,
  decodeGamePlayers,
  trustedGamePlayers,
} from "@/lib/player-stats";
import { heroPagePath } from "@/lib/heroes";
import { HeroIcon } from "@/components/hero-icon";
import { Landscape } from "@/components/landscape/landscape";
import styles from "./team-banner.module.css";
import { rosterHero } from "../team-directory";
import { comparisonPath, teamProgress } from "../compare-data";
import { SeasonTrend } from "./season-trend";
import { CAPTAINS_ANCHOR, CAPTAINS_HREF, captainsMatchHref, captainsPageOpen } from "@/lib/captains";
import { postAuctionWorkOpen } from "@/lib/league-lifecycle";
import { cn } from "@/lib/utils";
import { draftBudgetsForDisplay } from "@/lib/draft-budgets";
import { draftSetupOpen } from "@/lib/draft-setup";
import { resolveChampionPresentation } from "@/lib/champion-presentation";
import { championFinalLine } from "@/lib/champion-moment";
import { ChampionStrip } from "@/components/champion-moment";
import { getTeamJersey } from "@/lib/team-jerseys";
import { TeamJerseyLinks } from "@/components/team-jersey-links";
import { TeamIdentityForm } from "@/components/team-identity-form";
import { MatchPrep } from "./match-prep";
import { editTeamIdentity, uploadTeamLogo } from "@/app/actions/teams";
import { canEditTeamIdentity } from "@/lib/team-identity";
import { canViewLeagueContact } from "@/lib/visibility";
import {
  DRAFT_STATUS,
  MATCH_PHASE,
  REGISTRATION_STATUS,
  REGISTRATION_TYPE,
  SEASON_STATUS,
} from "@/lib/constants";
import { playoffStatuses } from "@/lib/playoff-status";
import { seedsFromFirstRound } from "@/lib/bracket-view";
import { bracketSeedLabels, placeInTable, rankOfLabel, standingsSections } from "@/lib/season-groups";
import { PlayoffStatusLine } from "@/components/playoff-status-line";
import { SeriesRecord } from "@/components/series-record";
import { rosterOrder } from "@/lib/team-roster";
import { teamHueVar } from "@/lib/team-hues";
import { teamTint } from "@/lib/team-tint";
import {
  Avatar,
  Badge,
  Card,
  CardBody,
  CardHeader,
  FormStrip,
  HeroPool,
  LinkArrow,
  PlayerLink,
  RankBadge,
  RoleBadges,
  Stat,
  TeamCrest,
  textLink,
} from "@/components/ui";

// A fixed locale: a number in server-rendered markup (CLAUDE.md).
const MMR_NUMBER = new Intl.NumberFormat("en-US");

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const team = await prisma.team.findUnique({
    where: { id },
    select: { name: true },
  });
  // notFound() in metadata: crawlers wait for metadata, so they get a real
  // 404 status (the root loading.tsx otherwise commits a 200 shell before
  // the page's own notFound throws). Browsers get streamed metadata, so the
  // not-found page arrives with a 200 and Next's noindex tag (its documented
  // streaming behaviour).
  if (!team) notFound();
  return shareMetadata(
    team.name,
    `${team.name} — roster, results, and stats in ${LEAGUE_CONFIG.name}.`,
    undefined,
    // The team's own picture (./opengraph-image.tsx).
    { pageImage: true },
  );
}

export default async function TeamPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const team = await prisma.team.findUnique({
    where: { id },
    include: {
      season: {
        include: { draft: { select: { status: true } } },
      },
      captain: true,
      members: { include: { user: true }, orderBy: { price: "desc" } },
    },
  });
  if (!team) notFound();
  const jersey = team.season.isActive
    ? getTeamJersey({
        id: team.id,
        roster: team.members.map((member) => member.user),
      })
    : null;
  const viewer = await getSessionUser();
  // The captain (or an admin) edits the team's name and logo right here, all
  // season until it is complete; the service enforces the same rule on save.
  const canEditTeam = canEditTeamIdentity({
    viewer,
    captainId: team.captainId,
    seasonIsActive: team.season.isActive,
    seasonStatus: team.season.status,
  });

  const memberIds = team.members.map((m) => m.userId);
  const shouldProjectBudget =
    team.season.isActive &&
    draftSetupOpen(team.season.status, team.season.draft?.status);
  const [
    allTeams,
    allMatches,
    rosterRegs,
    seasonGames,
    captainRegs,
    viewerRegistration,
    broadcast,
  ] = await Promise.all([
    prisma.team.findMany({ where: { seasonId: team.seasonId } }),
    prisma.match.findMany({ where: { seasonId: team.seasonId } }),
    memberIds.length
      ? prisma.registration.findMany({
          where: { seasonId: team.seasonId, userId: { in: memberIds } },
          select: {
            userId: true,
            roles: true,
            favoriteHeroes: true,
            mmr: true,
          },
        })
      : Promise.resolve([]),
    memberIds.length ? getSeasonGameScores(team.seasonId) : Promise.resolve([]),
    shouldProjectBudget
      ? prisma.registration.findMany({
          where: {
            seasonId: team.seasonId,
            status: REGISTRATION_STATUS.ACTIVE,
            type: REGISTRATION_TYPE.PLAYER,
          },
          select: { userId: true, mmr: true },
        })
      : Promise.resolve([]),
    viewer
      ? prisma.registration.findUnique({
          where: {
            seasonId_userId: { seasonId: team.seasonId, userId: viewer.id },
          },
          select: { status: true },
        })
      : null,
    twitchConfigured() ? prisma.broadcast.findFirst({
      where: { match: { OR: [{ homeTeamId: id }, { awayTeamId: id }] } },
      select: { id: true },
    }) : null,
  ]);
  // This team's fixtures are a filter of the season's, so derive them here
  // rather than paying a second query. Same order the old query asked for:
  // week, then creation time (Array.prototype.sort is stable).
  const myMatches = allMatches
    .filter((m) => m.homeTeamId === id || m.awayTeamId === id)
    .sort(
      (a, b) =>
        a.week - b.week || a.createdAt.getTime() - b.createdAt.getTime(),
    );
  const viewerHasActiveRegistration =
    team.season.isActive &&
    viewerRegistration?.status === REGISTRATION_STATUS.ACTIVE;

  const displayBudgets = draftBudgetsForDisplay({
    seasonIsActive: team.season.isActive,
    seasonStatus: team.season.status,
    draftStatus: team.season.draft?.status,
    baseBudget: team.season.draftBudget,
    budgetMmrWeight: team.season.budgetMmrWeight,
    teamSize: team.season.teamSize,
    teams: allTeams,
    captainMmrs: captainRegs,
  });
  const displayBudget = displayBudgets.byTeam.get(team.id) ?? team.budget;
  const championPresentation = resolveChampionPresentation(
    team.season,
    allMatches,
  );

  // Aggregate every rostered player's game lines into the team's hero pool.
  const memberIdSet = new Set(memberIds);
  const teamLines: PlayerGameLine[] = [];
  let captainPlayed = false;
  for (const g of seasonGames) {
    for (const pl of trustedGamePlayers(decodeGamePlayers(g.players))) {
      if (pl.userId === team.captainId) captainPlayed = true;
      if (pl.userId && memberIdSet.has(pl.userId)) {
        teamLines.push({
          isRadiant: pl.isRadiant,
          radiantWin: g.radiantWin,
          kills: pl.kills,
          deaths: pl.deaths,
          assists: pl.assists,
          heroId: pl.heroId,
          netWorth: pl.netWorth,
          gpm: pl.gpm,
        });
      }
    }
  }
  const teamHeroes = summarizePlayerGames(teamLines).topHeroes;

  const playoffField = projectPlayoffField(allTeams, allMatches, team.season);
  const playoffRounds = playoffTotalRounds(allMatches);
  const standings = playoffField.standings;
  // Its place in its own table and that table's size: its group's in a group
  // season ("#2 of 6 in Group A"), where a standings index is no place.
  const place = placeInTable(playoffField, id);
  const row = standings.find((s) => s.teamId === id);
  const teamName = new Map(allTeams.map((t) => [t.id, t.name]));
  const teamLogoUrl = new Map(allTeams.map((t) => [t.id, t.logoUrl]));
  // "What we need": this team's playoff scenario, from the exact engine.
  const stakesReport =
    team.season.status === "REGULAR_SEASON"
      ? seasonScenarioReport(
          playoffField.eligibleStandings,
          allMatches,
          playoffField.eligibleTeamIds.length,
          playoffField,
        )
      : null;
  const myScenario = team.withdrawn
    ? null
    : (stakesReport?.teams.get(id) ?? null);

  const form = recentForm(id, myMatches);
  // Only opponents met more than once: a single meeting is already on the
  // Matches list, so the card would repeat it.
  const h2h = rematches(headToHead(id, myMatches)).sort(
    (a, b) => b.wins - a.wins || a.losses - b.losses,
  );
  const spent = team.members.reduce((sum, m) => sum + m.price, 0);
  const draftStatus = team.season.draft?.status;
  const auctionStarted =
    draftStatus != null && draftStatus !== DRAFT_STATUS.NOT_STARTED;
  // Signups, or a draft phase whose auction hasn't finished: fixtures come
  // after the draft.
  const draftAhead =
    team.season.isActive &&
    (team.season.status === SEASON_STATUS.SIGNUPS ||
      (team.season.status === SEASON_STATUS.DRAFT &&
        draftStatus !== DRAFT_STATUS.COMPLETE));
  // Before any result exists, record/points/rank are noise (and the "rank"
  // is just draft order) — show draft-shaped tiles instead.
  const played = allMatches.some((m) => m.status === "COMPLETED");
  // Once nothing left can change the team's fate, its status is a chip by
  // the name; the outlook card at the bottom stays only while results still
  // matter.
  const hasOutlook = !!(myScenario && stakesReport && played);
  const settledStatus =
    hasOutlook && myScenario ? settledPlayoffStatus(myScenario) : null;
  const showOutlookCard = hasOutlook && !settledStatus;
  const rootingHref = rootingGuideHref(team.season, playoffField, allMatches, id);
  const rootingLink = rootingHref && (
    <Link href={rootingHref} className={textLink("inline-flex min-h-11 items-center text-sm")}>
      Who should I root for?
    </Link>
  );
  // Shared with the Teams overview's cards, so the two always agree.
  const avgMmr = rosterAverageMmr(memberIds, rosterRegs) || null;
  // Role coverage helps a captain decide whom to buy, so it shows only in
  // the draft phase before the auction completes. In signups it is all gaps
  // (only the captain is rostered); after the draft the team can't act on
  // it, and each player's roles stay on their roster row.
  const coverage = roleCoverage(rosterRegs);
  const showCoverage =
    team.season.isActive &&
    team.season.status === SEASON_STATUS.DRAFT &&
    draftStatus !== DRAFT_STATUS.COMPLETE &&
    coverage.some((r) => r.count > 0);
  // Which player prefers which roles → per-row badges in the roster card.
  const rolesByUser = new Map(rosterRegs.map((r) => [r.userId, r.roles]));
  // Each player's signup MMR, beside their name on the roster.
  const mmrByUser = new Map(rosterRegs.map((r) => [r.userId, r.mmr]));
  // The season hue its crest wears (published by the root layout).
  const hue = teamHueVar(team.id);
  const teamHero = rosterHero(rosterOrder(team.members).map((m) => m.userId), rosterRegs);
  // One server snapshot keeps every fixture label consistent on the page.
  // eslint-disable-next-line react-hooks/purity -- async server component
  const nowMs = Date.now();
  // Playoffs (and the finished season): the bracket seed replaces the
  // regular-season rank badge, and a line says where the team stands.
  const postseason =
    team.season.status === SEASON_STATUS.PLAYOFFS ||
    team.season.status === SEASON_STATUS.COMPLETE;
  const playoffStatus = postseason
    ? (playoffStatuses(
        allTeams,
        allMatches,
        championPresentation.championTeamId,
        nowMs,
      ).get(id) ?? null)
    : null;
  const seeds = postseason
    ? seedsFromFirstRound(
        allMatches.filter(
          (m) =>
            m.phase === MATCH_PHASE.PLAYOFF || m.phase === MATCH_PHASE.FINAL,
        ),
      )
    : new Map<string, number>();
  const seed = seeds.get(id);
  // The bracket's name for it in a group season ("A1"); for one table the
  // badge keeps its number ("Seed #2").
  const seedLabel = seed ? bracketSeedLabels(seeds, allTeams).get(id) : undefined;
  const seedText = !seed
    ? null
    : seedLabel && seedLabel !== String(seed)
      ? `Seed ${seedLabel}`
      : `Seed #${seed}`;
  const featuredMatch = profileMatch(
    myMatches,
    nowMs,
    team.season.isActive && team.season.status !== SEASON_STATUS.COMPLETE,
  );
  // The team's own people get a "Match prep" card for an unfinished series:
  // check-ins, cover and anything waiting, with links to the match's cards.
  const prepMatch =
    viewer &&
    team.season.isActive &&
    !team.withdrawn &&
    featuredMatch &&
    featuredMatch.status !== "COMPLETED" &&
    (viewer.id === team.captainId || memberIds.includes(viewer.id))
      ? featuredMatch
      : null;
  // Resting this week: say so before the spotlight shows a match a week away.
  const byeWeek =
    team.season.isActive &&
    !team.withdrawn &&
    (team.season.status === SEASON_STATUS.REGULAR_SEASON ||
      team.season.status === SEASON_STATUS.DRAFT)
      ? teamByeWeek(allMatches, id, nowMs)
      : null;
  const byeNext =
    byeWeek != null && featuredMatch && featuredMatch.status !== "COMPLETED"
      ? `${matchRoundLabel(featuredMatch, playoffRounds)} vs ${
          teamName.get(
            featuredMatch.homeTeamId === id
              ? featuredMatch.awayTeamId
              : featuredMatch.homeTeamId,
          ) ?? "?"
        }`
      : null;
  // The page leads with what's next: the live or next series (or, before
  // any result, the draft numbers), then the roster, then every fixture.
  const showOverview = !played || featuredMatch != null;
  const fixtureList = teamFixtureOrder(myMatches);
  const archive = `/seasons/${team.seasonId}`;
  const hasStandings =
    team.season.status === SEASON_STATUS.COMPLETE ||
    team.season.status === SEASON_STATUS.REGULAR_SEASON ||
    team.season.status === SEASON_STATUS.PLAYOFFS;
  // The same "Add to calendar" menu as Schedule, offering this team's feed
  // (or the whole league's), once the team has a kickoff time to add.
  const showCalendar =
    team.season.isActive &&
    (team.season.status === SEASON_STATUS.REGULAR_SEASON ||
      team.season.status === SEASON_STATUS.PLAYOFFS) &&
    myMatches.some((m) => m.scheduledAt);
  const managesTeam = viewer?.id === team.captainId && captainsPageOpen(team.season, team);
  const captainHref = prepMatch && postAuctionWorkOpen(team.season.status, draftStatus)
    ? captainsMatchHref(prepMatch.id, CAPTAINS_ANCHOR.matches)
    : CAPTAINS_HREF;
  const progress = row?.played
    ? teamProgress(id, standingsSections(playoffField), allMatches)
    : null;
  const scrims = await loadTeamScrims({
    teamId: team.id,
    seasonId: team.seasonId,
    seasonActive: team.season.isActive,
    nowMs,
  });
  const showScrims =
    scrims.upcoming.length + scrims.completed.length > 0 ||
    (team.season.isActive && managesTeam);
  const sectionItems = [
    ...(showOverview ? [{ id: "team-overview", label: "Overview" }] : []),
    { id: "team-roster", label: "Roster" },
    ...(myMatches.length > 0 ? [{ id: "team-matches", label: "Matches" }] : []),
    ...(showScrims ? [{ id: "team-scrims", label: "Scrims" }] : []),
    ...(progress ? [{ id: "team-progress", label: "Points" }] : []),
    ...(teamHeroes.length > 0 ? [{ id: "team-heroes", label: "Heroes" }] : []),
    ...(h2h.length > 0 ? [{ id: "team-rivals", label: "Head-to-head" }] : []),
    ...(showOutlookCard
      ? [{ id: "team-outlook", label: "Playoff outlook" }]
      : []),
    ...(jersey ? [{ id: "team-jersey", label: "Jerseys" }] : []),
  ];
  const hasRail =
    !!progress || teamHeroes.length > 0 || h2h.length > 0 || (showOutlookCard && !!myScenario);
  // The crowned team's strip under its header: the resolved champion only
  // (a COMPLETE season, archived ones included), with its final's score.
  const crowned = championPresentation.championTeamId === team.id;
  const championFinal = crowned
    ? championFinalLine(
        allMatches.find(
          (m) => m.id === championPresentation.authoritativeFinalId,
        ),
        team.id,
      )
    : null;

  const comparable = team.season.isActive && hasStandings && allTeams.length > 1;
  const preDraft =
    team.season.status === SEASON_STATUS.SIGNUPS || team.season.status === SEASON_STATUS.DRAFT;
  // The header's other destinations: in its toolbar from sm, behind More on a
  // phone, where they wrapped to three lines above the team's name.
  const extras = (
    <>
      {comparable && (
        <Link href={comparisonPath(team.id)} className={textLink("inline-flex min-h-11 items-center text-sm")}>
          Compare teams
        </Link>
      )}
      {team.season.isActive && !team.withdrawn && (
        <TeamRoomLinks userId={viewer?.id} seasonId={team.seasonId} teamIds={[team.id]} />
      )}
      {team.season.isActive ? (
        preDraft && (
          // The week's job before the draft: scouting the pool.
          <Link
            href={team.season.status === SEASON_STATUS.SIGNUPS ? "/players" : "/draft"}
            className={textLink("inline-flex min-h-11 items-center text-sm")}
          >
            {team.season.status === SEASON_STATUS.SIGNUPS ? "Player pool →" : "Draft room →"}
          </Link>
        )
      ) : (
        <Link
          href={hasStandings ? `${archive}#standings` : archive}
          className={textLink("inline-flex min-h-11 items-center text-sm")}
        >
          {team.season.status === SEASON_STATUS.COMPLETE
            ? "Final standings →"
            : team.season.status === SEASON_STATUS.REGULAR_SEASON ||
                team.season.status === SEASON_STATUS.PLAYOFFS
              ? "Standings at archive →"
              : "Season overview →"}
        </Link>
      )}
    </>
  );

  return (
    <div className="space-y-5">
      <div>
        <div>
          <div className={cn(styles.arena, "landscape-band relative isolate bg-surface")}>
            <Landscape place="arena" teamId={team.id} />
            <div
              aria-hidden
              className="pointer-events-none absolute inset-0"
              {...teamTint(team.id, "to right")}
            />
            <div className="landscape-tools">
              {/* An archived team belongs to its season's archive — /teams and
                  /schedule only know the ACTIVE season. */}
              <div className="flex min-w-0 flex-wrap items-center gap-x-4">
                <SourceBackLink />
                <ContextBackLink
                  href={team.season.isActive ? "/teams" : `/seasons/${team.seasonId}`}
                  className={textLink("inline-flex min-h-11 items-center text-sm [overflow-wrap:anywhere]")}
                >
                  {team.season.isActive ? "← All teams" : `← ${team.season.name}`}
                </ContextBackLink>
              </div>
              {/* The standings sit behind the rank badge beside the team's
                  name, and the calendar in the Matches card. */}
              <span>
                {/* A phone keeps these behind More, beside Share. */}
                <span className="contents max-sm:hidden">{extras}</span>
                {team.season.isActive && !team.withdrawn && (
                  <LiveWatchLink matchIds={myMatches.filter(m => m.status !== "COMPLETED").map(m => m.id)} />
                )}
                {managesTeam ? (
                  <Link href={captainHref} className={textLink("text-sm")}>
                    Captain tools <LinkArrow />
                  </Link>
                ) : null}
                {team.season.isActive && !team.withdrawn &&
                  <FollowLink userId={viewer?.id} kind="team" subjectId={team.id} label={team.name} />}
                {/* A captain's row also holds Captain tools, which pushed More
                    onto a line of its own: their Share opens from More. */}
                <span className={cn("contents", managesTeam && "max-sm:hidden")}>
                  <ShareButton path={`/teams/${team.id}`} title={team.name} className="min-h-11" />
                </span>
                {comparable || preDraft || managesTeam || !team.season.isActive ? (
                  <span className="sm:hidden">
                    <MoreMenu label="More for this team">
                      {extras}
                      {managesTeam ? (
                        <ShareButton path={`/teams/${team.id}`} title={team.name} className="min-h-11" />
                      ) : null}
                    </MoreMenu>
                  </span>
                ) : null}
              </span>
            </div>
            <div className={styles.identity}>
              <div
                className={styles.crest}
                data-team-hue={team.id}
                style={{ borderColor: `hsl(${hue} 65% 65% / 0.7)` }}
              >
                <TeamCrest
                  name={team.name}
                  seed={team.id}
                  logoUrl={team.logoUrl}
                  size={64}
                  imageFit="cover"
                  className="rounded-xl shadow-lg sm:hidden"
                />
                <TeamCrest
                  name={team.name}
                  seed={team.id}
                  logoUrl={team.logoUrl}
                  size={96}
                  imageFit="cover"
                  className="hidden rounded-2xl shadow-lg sm:grid"
                />
              </div>
              <div className="min-w-0 [overflow-wrap:anywhere]">
                <p className="text-xs font-semibold uppercase tracking-wider text-muted">
                  {team.season.name}
                </p>
                <h1 className="mt-1 font-display font-bold tracking-tight text-balance text-white">
                  {team.name}
                </h1>
              </div>
              <div className={styles.detail}>
                <div className="flex flex-wrap items-center gap-2 empty:hidden">
                  {/* The team's tabs sit under this row, so blanks of the
                      same size hold its lines while results are hidden or
                      not yet known. */}
                  <SiteResult fallback={
                    <span aria-hidden className="invisible contents">
                      {seed || (played && place) ? <Badge className="w-20">&nbsp;</Badge> : null}
                      {!showOutlookCard && rootingLink}
                      {settledStatus ? <Badge className="w-36">&nbsp;</Badge> : null}
                      {championPresentation.championTeamId === team.id ? <Badge className="w-26">&nbsp;</Badge> : null}
                    </span>
                  }>
                    {seed ? (
                      <StandingBadge
                        href={
                          team.season.isActive
                            ? "/schedule#playoff-bracket"
                            : `${archive}#playoffs`
                        }
                        where="in the playoff bracket"
                      >
                        {seedText}
                      </StandingBadge>
                    ) : played && place ? (
                      <StandingBadge
                        href={
                          team.season.isActive ? "/schedule#standings" : `${archive}#standings`
                        }
                        where="in the standings"
                      >
                        {rankOfLabel(place)}
                      </StandingBadge>
                    ) : null}
                    {!showOutlookCard && rootingLink}
                    {settledStatus ? (
                      <Badge tone={settledStatus.tone}>{settledStatus.text}</Badge>
                    ) : null}
                    {championPresentation.championTeamId === team.id ? (
                      <Badge tone="accent">🏆 Champion</Badge>
                    ) : null}
                  </SiteResult>
                  {team.withdrawn ? <Badge tone="danger">Withdrawn</Badge> : null}
                </div>
                {playoffStatus && playoffStatus.kind !== "champion" ? (
                  <PlayoffStatusLine status={playoffStatus} teamName={teamName} className="text-sm" />
                ) : null}
                {seed && place ? (
                  <SiteResult><p className="text-sm text-muted">Regular season · {rankOfLabel(place)}</p></SiteResult>
                ) : null}
                <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-2 text-sm sm:gap-x-5">
                  <span className="flex min-w-0 items-center gap-1.5 text-muted">
                    Captain
                    <PlayerLink
                      userId={team.captainId}
                      className="flex min-w-6 max-w-full items-center gap-1.5 text-info"
                    >
                      <Avatar
                        name={team.captain.name}
                        src={team.captain.avatar}
                        size={20}
                      />
                      <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{team.captain.name}</span>
                    </PlayerLink>
                  </span>
                  {captainPlayed && (
                    <Link href={rivalPath(team.captainId, team.seasonId)}
                      className={textLink("inline-flex min-h-11 items-center gap-1.5 font-medium")}>
                      Captain’s teammates and rivals →
                    </Link>
                  )}
                  {teamHero && (
                    <Link
                      href={heroPagePath(teamHero, team.season.isActive ? undefined : team.seasonId)}
                      className={textLink("inline-flex items-center gap-1.5 font-medium")}
                    >
                      <span className="font-normal text-muted">Roster favorite</span>
                      <span aria-hidden><HeroIcon hero={teamHero} size={20} /></span>
                      {teamHero.name}
                    </Link>
                  )}
                </div>
              </div>
            </div>
          </div>
          {played && row ? (
            <SiteResult fallback={
              <TeamRecord row={row} form={form} avgMmr={avgMmr} postseason={postseason} hidden />
            }>
              <TeamRecord row={row} form={form} avgMmr={avgMmr} postseason={postseason} />
            </SiteResult>
          ) : null}
        </div>
        {canEditTeam ? (
          // A quiet line, not a full-width bar: it is a once-a-season job,
          // and it sat above everything the captain came for.
          <details className="group mt-2">
            <summary className="inline-flex min-h-11 cursor-pointer list-none items-center gap-1 rounded text-xs font-medium text-muted hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 [&::-webkit-details-marker]:hidden">
              <span aria-hidden>✎</span> Edit team name and logo
              <span
                aria-hidden
                className="transition-transform group-open:rotate-180"
              >
                ▾
              </span>
            </summary>
            <div className="space-y-3 rounded-[var(--radius)] border border-line bg-surface px-4 py-4">
              <p className="text-xs text-muted">
                Choose Upload image to preview a logo, then Save team to publish.
                If Discord is connected, renames are announced. Repeat captain logo edits stay quiet for 15 minutes.
              </p>
              <TeamIdentityForm
                // Remount on a saved change so the fields start from it.
                key={`${team.name}|${team.logoUrl ?? ""}`}
                action={editTeamIdentity}
                uploadLogo={uploadTeamLogo}
                teamId={team.id}
                name={team.name}
                logoUrl={team.logoUrl}
                note={
                  jersey
                    ? "This team's Fourthwall jerseys stay linked when it is renamed."
                    : undefined
                }
              />
            </div>
          </details>
        ) : null}
      </div>

      {crowned ? (
        <ChampionStrip
          seasonName={team.season.name}
          final={championFinal}
          opponentName={
            championFinal
              ? (teamName.get(championFinal.opponentTeamId) ?? null)
              : null
          }
        />
      ) : null}

      {team.withdrawn ? (
        <div className="rounded-[var(--radius)] border border-line bg-surface-2/40 px-4 py-3 text-sm">
          <div className="font-medium">Withdrawn from this season</div>
          <p className="mt-1 text-muted">
            Played results remain in the standings, and the team no longer
            occupies a playoff seed. Remaining fixtures are recorded as league
            rulings for its opponents.
          </p>
        </div>
      ) : null}

      {byeWeek != null ? (
        <ByeWeekNote week={byeWeek} who={team.name} next={byeNext} />
      ) : null}

      <SectionNav items={sectionItems} label="Team sections" sticky />

      {/* From lg, two columns: what the team is and plays (the next
          series, the roster, every fixture) and a rail of its numbers (hero
          pool, rematches, playoff outlook). A phone reads them in that
          order. The jerseys keep the full width below. */}
      <div
        className={cn(
          "grid grid-cols-1 items-start gap-5",
          hasRail &&
            "lg:grid-cols-[minmax(0,1fr)_22rem] xl:grid-cols-[minmax(0,1fr)_24rem]",
        )}
      >
        <div className="@container min-w-0 space-y-5">
          {showOverview ? (
            <section
              id="team-overview"
              aria-label="Team overview"
              className={cn(
                "scroll-mt-40 grid grid-cols-1 gap-4",
                !played && featuredMatch && "@2xl:grid-cols-2",
              )}
            >
              {/* Record, points and rank sit in the header once results exist;
                  before that the draft numbers are what this team is about. */}
              {!played ? (
                <div
                  className={cn(
                    "grid min-w-0 grid-cols-2 gap-3",
                    !auctionStarted && spent === 0 && "[&>:first-child]:col-span-2",
                  )}
                >
                  <Stat
                    label={
                      displayBudgets.isProjected ? "Projected budget" : "Budget left"
                    }
                    value={`$${displayBudget}`}
                    hint={
                      displayBudgets.isProjected
                        ? "Finalized when the auction starts"
                        : undefined
                    }
                  />
                  <Stat
                    label="Roster"
                    value={`${team.members.length}/${team.season.teamSize}`}
                  />
                  <Stat label="Avg MMR" value={avgMmr ?? "—"} />
                  {/* Nothing is spent before the auction opens. */}
                  {auctionStarted || spent > 0 ? (
                    <Stat label="Spent" value={`$${spent}`} />
                  ) : null}
                </div>
              ) : null}

              {featuredMatch ? (
                <ProfileMatchSpotlight
                  match={featuredMatch}
                  teams={allTeams}
                  playoffRounds={playoffRounds}
                  nowMs={nowMs}
                />
              ) : null}
            </section>
          ) : null}

          {prepMatch && viewer ? (
            <Suspense fallback={null}>
              <MatchPrep
                match={prepMatch}
                season={team.season}
                draftStatus={draftStatus}
                teamId={team.id}
                otherTeamName={
                  teamName.get(
                    prepMatch.homeTeamId === id
                      ? prepMatch.awayTeamId
                      : prepMatch.homeTeamId,
                  ) ?? "the other team"
                }
                roundLabel={matchRoundLabel(prepMatch, playoffRounds)}
                viewer={viewer}
                nowMs={nowMs}
              />
            </Suspense>
          ) : null}

          <section
            id="team-roster"
            aria-label="Team roster"
            className="scroll-mt-40 space-y-4"
          >
            <Card>
              <CardHeader
                title="Roster"
                headingLevel={2}
                subtitle={[
                  `${team.members.length} of ${team.season.teamSize} players`,
                  ...(spent > 0
                    ? [
                        displayBudgets.isProjected
                          ? `Recorded $${spent} · projected start $${displayBudget}`
                          : `Spent $${spent} · $${displayBudget} left`,
                      ]
                    : []),
                ].join(" · ")}
              />
              {/* Two across once the column is 42rem wide: five rows of a
                  wide band each were most of a desktop screen. */}
              <CardBody className="grid grid-cols-1 gap-1.5 @2xl:grid-cols-2">
                {team.members.length === 0 ? (
                  <p className="text-sm text-muted">No players yet.</p>
                ) : (
                  rosterOrder(team.members).map((m) => (
                    <div
                      key={m.id}
                      className="flex items-center gap-3 rounded-lg border border-line/60 bg-surface-2/20 px-3 py-1 text-sm"
                    >
                      <Avatar
                        name={m.user.name}
                        src={m.user.avatar}
                        size={32}
                        className="shrink-0"
                      />
                      {/* The chips follow the name on its line and wrap
                          under it only when they don't fit, so most rows
                          are one line. */}
                      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1.5 py-0.5">
                        <PlayerLink
                          userId={m.userId}
                          className="my-0 inline-flex min-h-11 min-w-6 max-w-full items-center font-medium [overflow-wrap:anywhere]"
                        >
                          {m.user.name}
                        </PlayerLink>
                        {m.isCaptain ? (
                          <Badge tone="accent">Captain</Badge>
                        ) : null}
                        <RankBadge rankTier={m.user.rankTier} />
                        {/* The signup MMR: the number the standin rule
                            measures cover against. Left out while unknown. */}
                        {mmrByUser.get(m.userId) ? (
                          <span className="text-xs tabular-nums text-muted">
                            {MMR_NUMBER.format(mmrByUser.get(m.userId)!)} MMR
                          </span>
                        ) : null}
                        {canViewLeagueContact(
                          viewer,
                          m.userId,
                          viewerHasActiveRegistration,
                        ) ? (
                          // Shown on phones too: match night is when teammates
                          // look each other up. Still members-only.
                          <DiscordTag
                            name={m.user.discordName}
                            verified={!!m.user.discordId}
                          />
                        ) : null}
                        <RoleBadges roles={rolesByUser.get(m.userId)} />
                      </div>
                      {/* Prices matter while the draft is ahead; after it, phones
                          give the room to the name and contact chips. */}
                      <span
                        className={cn(
                          "shrink-0 font-mono text-muted",
                          !draftAhead && "hidden sm:inline",
                        )}
                      >
                        {m.isCaptain ? "—" : `$${m.price}`}
                      </span>
                    </div>
                  ))
                )}
              </CardBody>
            </Card>

            {showCoverage ? (
              <Card>
                <CardHeader
                  title="Role coverage"
                  subtitle="Positions the roster prefers to play"
                />
                <CardBody>
                  <div className="grid grid-cols-5 gap-2">
                    {coverage.map((r) => (
                      <div
                        key={r.key}
                        className={cn(
                          "rounded-lg border px-2 py-3 text-center",
                          r.count > 0
                            ? "border-line bg-surface-2/40"
                            : "border-dashed border-danger/40 bg-danger/5",
                        )}
                        title={r.label}
                      >
                        <div className="text-xs font-medium text-muted">
                          {r.short}
                        </div>
                        <div
                          className={cn(
                            "mt-1 text-lg font-semibold tabular-nums",
                            r.count === 0 ? "text-danger" : "text-fg",
                          )}
                        >
                          {r.count}
                        </div>
                        <div className="text-[10px] uppercase tracking-wide text-muted">
                          {r.count === 0
                            ? "gap"
                            : r.count === 1
                              ? "player"
                              : "players"}
                        </div>
                      </div>
                    ))}
                  </div>
                </CardBody>
              </Card>
            ) : null}
          </section>

          {myMatches.length === 0 ? (
            // No fixtures yet: one line saying when they come, not an empty card.
            <p className="rounded-[var(--radius)] border border-line-soft bg-surface/50 px-4 py-3 text-sm text-muted">
              {draftAhead ? (
                <>
                  No matches until after the draft.
                  {team.season.draftAt && !auctionStarted ? (
                    <>
                      {" "}
                      🗓️ Draft night:{" "}
                      <strong className="text-fg">
                        <LocalTime
                          ts={team.season.draftAt.getTime()}
                          variant="full"
                          initial={formatLeagueMatchTime(team.season.draftAt, "full")}
                        />
                      </strong>{" "}
                      <Countdown
                        targetMs={team.season.draftAt.getTime()}
                        eventLabel="Draft"
                        passedLabel={DRAFT_PASSED_LABEL}
                      />
                    </>
                  ) : null}
                </>
              ) : team.season.isActive ? (
                "No matches scheduled yet."
              ) : (
                "No matches were scheduled for this team."
              )}
            </p>
          ) : (
            // No overflow-hidden on the card: it would clip the calendar menu.
            // The body clips the rows' hover background to the corners instead.
            <Card id="team-matches" className="scroll-mt-40">
              <CardHeader
                title="Matches"
                headingLevel={2}
                action={
                  team.season.isActive || broadcast ? (
                    // Full width on phones so the calendar button, and the menu
                    // under it, keep to the card's right edge.
                    <div className="flex w-full flex-wrap items-center justify-between gap-x-4 gap-y-2 sm:w-auto">
                      {team.season.isActive && (
                        <Link href={`/schedule?team=${team.id}#fixtures`} className={textLink("text-sm")}>
                          Team schedule <LinkArrow />
                        </Link>
                      )}
                      {broadcast && (
                        <Link href={"/watch/archive?team=" + encodeURIComponent(team.id)} className={textLink("inline-flex min-h-11 items-center text-sm")}>
                          Team broadcasts <LinkArrow />
                        </Link>
                      )}
                      {showCalendar ? (
                        <div className="ml-auto">
                          <AddToCalendar
                            site={resolveSiteUrl()}
                            teams={[{ id: team.id, name: team.name }]}
                            initialTeamId={team.id}
                          />
                        </div>
                      ) : null}
                    </div>
                  ) : undefined
                }
              />
              <CardBody className="overflow-hidden rounded-b-[var(--radius)] p-0">
                <TeamFixtures
                  key={team.id}
                  matches={fixtureList.map((m) => {
                    const isHome = m.homeTeamId === id;
                    const oppId = isHome ? m.awayTeamId : m.homeTeamId;
                    const oppName = teamName.get(oppId) ?? "?";
                    const myScore = isHome ? m.homeScore : m.awayScore;
                    const oppScore = isHome ? m.awayScore : m.homeScore;
                    const done = m.status === "COMPLETED";
                    const matchState = profileMatchState(m, nowMs);
                    // A series stopped partway days ago is "Unfinished",
                    // not Live (seriesStalled, via profileMatchState).
                    const unfinished = matchState === "Unfinished";
                    const live = m.status === "LIVE" && !unfinished;
                    const result =
                      m.winnerTeamId === id
                        ? "W"
                        : m.winnerTeamId === null
                          ? "D"
                          : "L";
                    const row = (
                      <li key={m.id}>
                        <Link
                          href={`/matches/${m.id}`}
                          className="group flex min-h-14 min-w-0 items-center gap-2 px-3 py-2.5 text-sm transition-colors hover:bg-surface-2 sm:gap-3 sm:px-5"
                        >
                          <TeamCrest
                            name={oppName}
                            seed={oppId}
                            logoUrl={teamLogoUrl.get(oppId)}
                            size={28}
                            imageFit="cover"
                            className="shrink-0 rounded-lg"
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block font-medium leading-snug [overflow-wrap:anywhere] group-hover:underline">
                              <span className="font-normal text-muted">vs </span>
                              {oppName}
                            </span>
                            <span className="mt-0.5 flex flex-wrap gap-x-2 text-xs text-muted">
                              <span>{matchRoundLabel(m, playoffRounds)}</span>
                              {m.scheduledAt ? (
                                <LocalTime
                                  ts={m.scheduledAt.getTime()}
                                  variant="short"
                                  initial={formatLeagueMatchTime(m.scheduledAt, "short")}
                                />
                              ) : done ? (
                                "Time not recorded"
                              ) : matchState === "Time TBD" ? null : (
                                "Time TBD"
                              )}
                              <SiteResult>
                                {done && m.forfeit ? <span>Forfeit</span> : null}
                              </SiteResult>
                            </span>
                          </span>
                          <SiteResult fallback={<Badge tone={live ? "danger" : "neutral"}>{done ? "Final" : matchState}</Badge>}>
                            {done || live || unfinished ? (
                              <span className="shrink-0 font-display text-lg font-semibold tabular-nums">
                                {myScore}–{oppScore}
                              </span>
                            ) : null}
                            {done ? (
                              <Badge
                                tone={
                                  result === "W"
                                    ? "success"
                                    : result === "L"
                                      ? "danger"
                                      : "neutral"
                                }
                                className="w-7 shrink-0 justify-center px-0"
                              >
                                <span aria-hidden>{result}</span>
                                <span className="sr-only">
                                  {result === "W"
                                    ? "Won"
                                    : result === "L"
                                      ? "Lost"
                                      : "Draw"}
                                </span>
                              </Badge>
                            ) : (
                              <Badge
                                tone={live ? "danger" : "neutral"}
                                className="max-w-24 shrink-0 justify-center text-center whitespace-normal sm:max-w-none"
                              >
                                {live
                                  ? "Live"
                                  : unfinished
                                    ? "Unfinished"
                                    : matchState === "Awaiting result"
                                      ? "Awaiting result"
                                      : matchState === "Time TBD"
                                        ? "Time TBD"
                                        : "Upcoming"}
                              </Badge>
                            )}
                          </SiteResult>
                        </Link>
                      </li>
                    );
                    return { done, row };
                  })}
                />
              </CardBody>
            </Card>
          )}

          {/* Practice, apart from the league card above: what's coming up
              (with the lobby setup), recent results and the scrim record. */}
          {showScrims ? (
            <TeamScrims teamId={team.id} seasonId={team.seasonId} scrims={scrims} />
          ) : null}
        </div>
        {hasRail ? (
          <div className="@container min-w-0 space-y-5">
          {progress && (
            <SeasonTrend
              key={team.id}
              name={team.name}
              weeks={progress.weeks}
              benchmark={progress.benchmark}
              names={teamName}
            />
          )}
          {teamHeroes.length > 0 ? (
            <Card id="team-heroes" className="scroll-mt-40">
              <CardHeader
                title="Team hero pool"
                headingLevel={2}
                subtitle="Most-played heroes across the roster, with win rate"
              />
              <CardBody>
                <HeroPool heroes={teamHeroes} columns="container" />
              </CardBody>
            </Card>
          ) : null}

          {h2h.length > 0 ? (
            <Card id="team-rivals" className="scroll-mt-40">
              <CardHeader
                title="Head-to-head"
                headingLevel={2}
                subtitle="Opponents met more than once"
              />
              <CardBody className="p-0">
                <ul className="divide-y divide-line/60">
                  {h2h.map((r) => {
                    const edge =
                      r.wins > r.losses
                        ? "success"
                        : r.losses > r.wins
                          ? "danger"
                          : "neutral";
                    return (
                      <li
                        key={r.opponentId}
                        className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm transition-colors hover:bg-surface-2/40"
                      >
                        <Link
                          href={`/teams/${r.opponentId}`}
                          className="-my-1 flex min-h-9 min-w-0 flex-1 items-center gap-2 py-1 font-medium hover:text-info"
                        >
                          <TeamCrest
                            name={teamName.get(r.opponentId) ?? "?"}
                            seed={r.opponentId}
                            logoUrl={teamLogoUrl.get(r.opponentId)}
                            size={20}
                            className="shrink-0 rounded"
                          />
                          <span className="[overflow-wrap:anywhere]">
                            {teamName.get(r.opponentId) ?? "?"}
                          </span>
                        </Link>
                        <span className="flex shrink-0 flex-col-reverse items-end gap-1 sm:flex-row sm:items-center sm:gap-3">
                          <span className="text-xs text-muted">
                            {r.gamesFor}–{r.gamesAgainst} games
                          </span>
                          <Badge tone={edge}>
                            <SeriesRecord record={r} />
                          </Badge>
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </CardBody>
            </Card>
          ) : null}

          {showOutlookCard && myScenario ? (
            <section
              id="team-outlook"
              aria-label="Playoff outlook"
              className="scroll-mt-40"
            >
              <WhatWeNeed scenario={myScenario} teamNames={teamName} rooting={!!rootingHref} />
            </section>
          ) : null}
          </div>
        ) : null}
      </div>

      {jersey ? (
        <section
          id="team-jersey"
          aria-labelledby="team-jersey-title"
          className="scroll-mt-40 space-y-4"
        >
          <div>
            <h2 id="team-jersey-title" className="text-lg font-semibold">
              Team jerseys
            </h2>
            <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted">
              Each player&apos;s jersey has their name and number on the back.
              Tap one to see it in the league&apos;s Fourthwall shop.
            </p>
          </div>
          <TeamJerseyLinks jersey={jersey} teamName={team.name} />
        </section>
      ) : null}
    </div>
  );
}

/**
 * The team's place beside its name ("#2 of 8", "Seed #2"; in a group season
 * "#2 of 6 in Group A", "Seed A1"). In the active season it opens that table
 * on Schedule. Archived teams link to the same section in their own season.
 */
/** The numbers under the team's name. `hidden` keeps the same block, with a
 * dash for each result: it stands in until the browser's spoiler choice is
 * known, so the tabs below never move out from under a tap. */
function TeamRecord({ row, form, avgMmr, postseason, hidden = false }: {
  row: TeamStanding;
  form: FormResult[];
  avgMmr: number | null;
  postseason: boolean;
  hidden?: boolean;
}) {
  return (
    <dl
      aria-label={hidden ? "Team record, hidden with match results" : "Regular season record and roster average"}
      className={cn(styles.stats, "rounded-2xl border border-line bg-surface shadow-sm")}
    >
      <div className={styles.record}>
        <dt>{postseason ? "Regular series" : "Series"}</dt>
        <dd>
          {hidden ? "–" : (
            <>
              <SeriesRecord record={row} />
              <span className="whitespace-nowrap text-accent">
                <span aria-hidden className="mx-1.5 text-muted">·</span>
                {row.points} {row.points === 1 ? "pt" : "pts"}
              </span>
            </>
          )}
        </dd>
      </div>
      {form.length > 0 && (
        <div className={styles.form}>
          <dt>Recent form</dt>
          {hidden ? <dd>–</dd> : <dd title="Most recent result first"><FormStrip form={form} /></dd>}
        </div>
      )}
      {row.played > 0 && (
        <>
          <div>
            <dt>{postseason ? "Regular games" : "Games"}</dt>
            <dd>{hidden ? "–" : <>{row.gameWins}W {row.gameLosses}L</>}</dd>
          </div>
          <div>
            <dt>Game diff<span className="sr-only">erence</span></dt>
            <dd>{hidden ? "–" : row.gameDiff > 0 ? `+${row.gameDiff}` : row.gameDiff}</dd>
          </div>
          {avgMmr && (
            <div>
              <dt>Avg MMR</dt>
              <dd>{MMR_NUMBER.format(avgMmr)}</dd>
            </div>
          )}
        </>
      )}
    </dl>
  );
}

function StandingBadge({
  href,
  where,
  children,
}: {
  href: string;
  /** Spoken after the badge text when it is a link: "in the standings". */
  where: string;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      className="group rounded-full py-1 -my-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
    >
      <Badge
        tone="accent"
        className="transition-colors group-hover:border-accent/70 group-hover:bg-accent/25"
      >
        {/* Its own element, so the badge's text can be found on its own. */}
        <span>{children}</span>
        <span className="sr-only"> {where}</span>
        <span aria-hidden>→</span>
      </Badge>
    </Link>
  );
}

/** A team's authoritative playoff status and remaining feasible result paths. */
function WhatWeNeed({
  scenario,
  teamNames,
  rooting,
}: {
  scenario: TeamScenario;
  teamNames: Map<string, string>;
  /** Other series still matter to this team. */
  rooting: boolean;
}) {
  return (
    <Card className={scenario.status === "CLINCHED" ? "border-success/30" : "border-accent/30"}>
      <CardHeader
        title="Playoff outlook"
        headingLevel={2}
        action={
          <Link href={"/simulator?" + new URLSearchParams({ team: scenario.teamId })}
            className={textLink("inline-flex min-h-11 items-center text-sm")}>
            {rooting ? "Try scores and see who to root for →" : "Try scores →"}
          </Link>
        }
      />
      <CardBody>
        <PlayoffOutlook scenario={scenario} teamNames={teamNames} />
      </CardBody>
    </Card>
  );
}
