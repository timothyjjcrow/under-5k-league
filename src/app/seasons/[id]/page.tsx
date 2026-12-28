import { SiteResult } from "@/components/tv-spoilers";
import { LandscapeHeader } from "@/components/landscape/landscape-header";
import { MATCH_LIST_ORDER, seriesStalled } from "@/lib/schedule";
import { RosterDirectory } from "@/components/roster-directory";
import { ShareButton } from "@/components/share-button";
import { preseasonAction } from "../preseason";
import { WeekLinks, seasonWeeks } from "../week-links";
import { standingsForm } from "@/lib/team-matches";
import { AutoOpenDetails } from "@/components/auto-open-details";
import { SectionNav, SectionReady } from "@/components/section-nav";
import { rosterOrder } from "@/lib/team-roster";
import Link from "@/components/app-link";
import { Suspense } from "react";
import type { Metadata } from "next";
import { ChampionBanner } from "@/components/champion-banner";
import { AuctionHistory } from "@/components/auction-history";
import { SeasonAwards } from "@/components/season-awards";
import {
  HISTORY_PHASE_LABEL as PHASE_LABEL,
  seasonPhaseLabel,
} from "@/lib/season-copy";
import { notFound } from "next/navigation";
import { wrappedPath } from "@/lib/wrapped";
import { getPlayerGameFacts } from "@/lib/player-game-history";
import { prisma } from "@/lib/prisma";
import { getSessionUser } from "@/lib/auth";
import { getSeasonDraftStatus, getViewerFantasyEntered } from "@/lib/queries";
import { fantasyListed } from "@/lib/site-nav";
import { SEASON_STATUS } from "@/lib/constants";
import { projectPlayoffField } from "@/lib/playoff-field";
import { buildBracketRounds, seedsFromFirstRound } from "@/lib/bracket-view";
import { Bracket } from "@/components/bracket";
import { SeasonStandings } from "@/components/season-standings";
import { bracketSeedLabels, standingsSections } from "@/lib/season-groups";
import { SeasonGrid } from "@/components/season-grid";
import { LocalTime } from "@/components/local-time";
import { formatLeagueMatchTime } from "@/lib/match-time";
import { shareMetadata } from "@/lib/share-metadata";
import {
  Avatar,
  Badge,
  Card,
  CardBody,
  CardHeader,
  CardSkeleton,
  EmptyState,
  LinkArrow,
  PlayerLink,
  RankBadge,
  SectionTitle,
  TeamCrest,
  buttonClasses,
  textLink,
} from "@/components/ui";
import { cn } from "@/lib/utils";
import type { Match } from "@prisma/client";
import { resolveChampionPresentation } from "@/lib/champion-presentation";
import { tiebreakerArchiveIntro } from "@/lib/tiebreaker-format";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const season = await prisma.season.findUnique({
    where: { id },
    select: { name: true, isActive: true, status: true },
  });
  // notFound() in metadata: crawlers wait for metadata, so they get a real
  // 404 status. Browsers get streamed metadata, so the not-found page
  // arrives with a 200 and Next's noindex tag (its documented streaming
  // behaviour).
  if (!season) notFound();
  // The champion post in Discord links here, so a finished season's preview
  // says what the page holds.
  return shareMetadata(
    `${season.name} · Season`,
    isFinishedSeason(season)
      ? `Champion, final standings, bracket, awards and every result from ${season.name}.`
      : `Standings, results and rosters from ${season.name}.`,
    `/seasons/${encodeURIComponent(id)}`,
    // The season's own picture (./opengraph-image.tsx).
    { pageImage: true },
  );
}

/** An archived season, or the current one once its final is played. */
function isFinishedSeason(season: { isActive: boolean; status: string }) {
  return !season.isActive || season.status === "COMPLETE";
}

function ResultRow({
  match: m,
  teamName,
  teamLogoUrl,
  nowMs,
}: {
  match: Match;
  teamName: Map<string, string>;
  teamLogoUrl: Map<string, string | null>;
  /** Request time, so a series stopped partway reads "Unfinished". */
  nowMs: number;
}) {
  const done = m.status === "COMPLETED";
  const unfinished = seriesStalled(m, nowMs);
  const live = m.status === "LIVE" && !unfinished;
  const awaiting = m.scheduledAt && m.scheduledAt.getTime() <= nowMs;
  const label = done
    ? m.forfeit
      ? "Forfeit"
      : "Final score"
    : live
      ? "Live"
      : unfinished
        ? "Unfinished"
        : awaiting
          ? "Awaiting result"
          : m.scheduledAt
            ? "Scheduled"
            : "Time TBD";
  const matchLabel = `View ${teamName.get(m.homeTeamId) ?? "unknown home team"} vs ${teamName.get(m.awayTeamId) ?? "unknown away team"}: ${done || live || unfinished ? `${live ? "live, " : unfinished ? "unfinished, " : ""}${m.homeScore} to ${m.awayScore}${m.forfeit ? " by forfeit" : ""}` : label.toLowerCase()}`;
  const fixture = (
    <div className="min-w-0 px-3 py-2 sm:px-4">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 text-xs text-muted">
        <span
          role={live ? "img" : undefined}
          aria-label={
            live ? `Live — series at ${m.homeScore}–${m.awayScore}` : undefined
          }
          title={
            done && m.forfeit
              ? "Forfeit — this score was ruled, not played"
              : undefined
          }
          className={cn(
            "inline-flex items-center gap-1.5 font-semibold",
            done ? "text-success" : live ? "text-danger" : "text-accent",
          )}
        >
          <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden />
          {label}
        </span>
        {m.scheduledAt ? (
          <LocalTime
            ts={m.scheduledAt.getTime()}
            variant="short"
            initial={formatLeagueMatchTime(m.scheduledAt, "short")}
          />
        ) : null}
        <Link
          href={`/matches/${m.id}`}
          aria-label={matchLabel}
          className="ml-auto inline-flex min-h-8 items-center gap-1 font-medium text-info hover:underline"
        >
          Match details <LinkArrow />
        </Link>
      </div>
      {[
        { id: m.homeTeamId, score: m.homeScore },
        { id: m.awayTeamId, score: m.awayScore },
      ].map((side) => {
        const winner = done && m.winnerTeamId === side.id;
        const name = teamName.get(side.id) ?? "?";
        return (
          <div
            key={side.id}
            className={cn(
              "flex min-w-0 items-center gap-2.5 rounded-md px-1.5",
              winner && "bg-success/[0.06]",
            )}
          >
            <TeamCrest
              name={name}
              seed={side.id}
              logoUrl={teamLogoUrl.get(side.id)}
              size={24}
              className="rounded-md"
            />
            <Link
              href={`/teams/${side.id}`}
              className={cn(
                "flex min-h-9 min-w-0 flex-1 items-center py-1.5 text-sm [overflow-wrap:anywhere] hover:text-info",
                done
                  ? winner
                    ? "font-semibold text-fg"
                    : "text-muted"
                  : "font-medium text-fg",
              )}
            >
              {name}
            </Link>
            <span
              className={cn(
                "w-7 shrink-0 text-center font-display text-xl tabular-nums",
                live ? "text-danger" : winner ? "text-fg" : "text-muted",
              )}
            >
              {done || live || unfinished ? side.score : "—"}
            </span>
          </div>
        );
      })}
    </div>
  );
  return <SiteResult fallback={<Link href={`/matches/${m.id}`} className={textLink("inline-flex min-h-11 items-center px-3 text-sm")}>
    {teamName.get(m.homeTeamId)} vs {teamName.get(m.awayTeamId)} <LinkArrow />
  </Link>}>{fixture}</SiteResult>;
}

async function YourSeasonStory({ userId, seasonId, fixtures }: {
  userId: string; seasonId: string; fixtures: string[];
}) {
  const ids = new Set(fixtures);
  const games = await getPlayerGameFacts(userId);
  if (!games.some(g => ids.has(g.matchId))) return null;
  return (
    <Link data-your-wrapped href={wrappedPath(userId, seasonId)} className={buttonClasses("accent", "sm")}>
      Your Season Wrapped
    </Link>
  );
}

export default async function SeasonArchivePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  // Request time, for telling a live series from one stopped partway.
  // eslint-disable-next-line react-hooks/purity
  const nowMs = Date.now();
  const [season, gameCount, fantasyEntry, viewer] = await Promise.all([
    prisma.season.findUnique({
      where: { id },
      include: {
        teams: {
          orderBy: { draftOrder: "asc" },
          include: {
            captain: true,
            members: { include: { user: true }, orderBy: { price: "desc" } },
          },
        },
        matches: { orderBy: MATCH_LIST_ORDER },
      },
    }),
    prisma.game.count({ where: { match: { seasonId: id } } }),
    // An archived season links Fantasy when it had managers; otherwise the
    // page would open onto "Entries 0".
    prisma.fantasyRoster.findFirst({
      where: { seasonId: id },
      select: { id: true },
    }),
    getSessionUser(),
  ]);
  if (!season) notFound();

  // The current season names its phase as the header and footer chips do,
  // and links Fantasy by the menus' rule. Both reads are request-cached: the
  // root layout already made them.
  const draftStatus =
    season.isActive && season.status === SEASON_STATUS.DRAFT
      ? await getSeasonDraftStatus(season.id)
      : null;
  const fantasyLocked = season.fantasyLockedAt != null || gameCount > 0;
  const myTeam = viewer
    ? season.teams.find(t => t.members.some(m => m.userId === viewer.id))
    : undefined;
  const showFantasy = season.isActive
    ? fantasyListed({
        phase: season.status,
        draftStatus,
        fantasyLocked,
        fantasyEntered: fantasyLocked && viewer
          ? await getViewerFantasyEntered(season.id, viewer.id)
          : false,
      })
    : fantasyEntry !== null;

  const preseason = preseasonAction(season, season.matches.length);
  const showStandings = season.teams.length > 0 && !preseason;
  const teamName = new Map(season.teams.map((t) => [t.id, t.name]));
  const teamLogoUrl = new Map(season.teams.map((t) => [t.id, t.logoUrl]));
  const archiveField = projectPlayoffField(season.teams, season.matches, season);
  const standings = archiveField.standings;
  // One table (and grid) per group in a group-stage season.
  const tableSections = standingsSections(archiveField);
  const regular = season.matches.filter((m) => m.phase === "REGULAR");
  const tiebreakers = season.matches.filter((m) => m.phase === "TIEBREAKER");
  const playoff = season.matches.filter(
    (m) => m.phase === "PLAYOFF" || m.phase === "FINAL",
  );
  const championPresentation = resolveChampionPresentation(
    season,
    season.matches,
  );
  const weeks = [...new Set(regular.map((m) => m.week))].sort((a, b) => a - b);
  const { form } = standingsForm([...teamName.keys()], season.matches, { streaks: false });
  const weeklyResults = weeks.map((week) => {
    const matches = regular.filter((match) => match.week === week);
    return {
      week,
      matches,
      completed: matches.filter((match) => match.status === "COMPLETED").length,
    };
  });
  // Same interactive bracket the live schedule uses — seeds derive from the
  // archived first-round pairings themselves.
  const archiveSeeds = seedsFromFirstRound(playoff);
  const bracketRoundsView = buildBracketRounds(
    playoff,
    teamName,
    archiveSeeds,
    (d) => formatLeagueMatchTime(d, "full"),
    teamLogoUrl,
    undefined,
    bracketSeedLabels(archiveSeeds, season.teams),
  );
  const champion = championPresentation.championTeamId
    ? season.teams.find((t) => t.id === championPresentation.championTeamId)
    : null;

  return (
    <div className="space-y-5">
      <LandscapeHeader
        scene="heartwood"
        detail
        title={season.name}
        subtitle={
          // The badge already says "Current season"; the subtitle says where
          // the season is, in the header chip's words, so a finished one
          // stops reading as running.
          season.isActive
            ? season.status === SEASON_STATUS.COMPLETE
              ? "Season complete"
              : seasonPhaseLabel(season.status, draftStatus)
            : "Archived season"
        }
        action={
          season.isActive ? (
            <Badge tone="success">Current season</Badge>
          ) : (
            <Badge tone="neutral">
              {PHASE_LABEL[season.status] ?? season.status}
            </Badge>
          )
        }
      />
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <div className="flex w-full flex-wrap items-center justify-between gap-4 sm:w-auto">
          <Link href="/seasons" className={textLink("text-muted hover:text-info")}>
            ← All seasons
          </Link>
          <ShareButton path={`/seasons/${season.id}`} title={season.name} />
        </div>
        <div className="flex flex-wrap gap-2">
          {gameCount > 0 ? (
            <>
              {viewer && (
                <Suspense fallback={null}>
                  <YourSeasonStory userId={viewer.id} seasonId={season.id} fixtures={season.matches.map(m => m.id)} />
                </Suspense>
              )}
              <Link
                href={`/leaders?season=${season.id}`}
                className={buttonClasses("secondary", "sm")}
              >
                Leaders
              </Link>
              <Link
                href={`/meta?season=${season.id}`}
                className={buttonClasses("secondary", "sm")}
              >
                Hero meta
              </Link>
            </>
          ) : null}
          {/* Fantasy and pick'em can have useful season state even when no
              OpenDota Game rows were imported. */}
          {showFantasy ? (
            <Link
              href={`/fantasy?season=${season.id}`}
              className={buttonClasses("secondary", "sm")}
            >
              Fantasy
            </Link>
          ) : null}
          {preseason ? (
            <Link href={preseason.href} className={buttonClasses("secondary", "sm")}>
              {preseason.label} <LinkArrow />
            </Link>
          ) : (
            <Link
              href={`/pickem?season=${season.id}`}
              className={buttonClasses("secondary", "sm")}
            >
              Pick&rsquo;em
            </Link>
          )}
        </div>
      </div>

      {season.teams.length === 0 && season.matches.length === 0 ? (
        <EmptyState
          title={preseason ? "Teams are forming" : "No competitive history on record"}
          description={
            season.isActive
              ? "This season has not created teams or fixtures yet."
              : "This archived season was closed before teams or fixtures were created. Its saved phase and configuration remain available to administrators."
          }
        />
      ) : null}

      {champion ? (
        <ChampionBanner
          teamId={champion.id}
          teamName={champion.name}
          teamLogoUrl={champion.logoUrl}
          seasonName={season.name}
        />
      ) : null}

      {season.status === "COMPLETE" && !champion ? (
        <div className="rounded-xl border border-accent/40 bg-accent/10 px-5 py-3 text-sm">
          <div className="font-medium">Champion state needs review</div>
          <p className="mt-1 text-muted">
            This season was closed without an authoritative champion. Results
            remain historical, but no team is labelled champion until the grand
            final is reconciled.
          </p>
        </div>
      ) : null}

      {/* The longest public page (standings, bracket, tiebreakers, awards,
          the head-to-head grid, every week, every roster) had no way to jump
          to a part of it on a phone. */}
      {(() => {
        const sections = [
          showStandings ? { id: "standings", label: "Standings" } : null,
          playoff.length > 0 ? { id: "playoffs", label: "Playoffs" } : null,
          tiebreakers.length > 0 ? { id: "tiebreakers", label: "Tiebreakers" } : null,
          isFinishedSeason(season) && season.matches.length > 0
            ? { id: "awards", label: "Awards" }
            : null,
          weeks.length > 0 ? { id: "results", label: "Results" } : null,
          season.teams.length > 0 ? { id: "rosters", label: "Rosters" } : null,
        ].filter((item): item is { id: string; label: string } => item !== null);
        return sections.length >= 3 ? (
          <SectionNav items={sections} label="Season sections" sticky openNested="marked" />
        ) : null;
      })()}

      {showStandings ? (
        <Card id="standings" className="scroll-mt-24 lg:scroll-mt-32">
          <CardHeader
            headingLevel={2}
            title={
              season.status === "COMPLETE"
                ? "Final standings"
                : season.isActive
                  ? "Current standings"
                  : "Standings at archive"
            }
          />
          <CardBody className="p-0">
            <SeasonStandings
              sideBySide
              viewerTeamId={myTeam?.id}
              formByTeam={regular.some(m => m.status === "COMPLETED") ? form : undefined}
              groups={archiveField.groups ? tableSections : null}
              standings={standings}
              teamName={teamName}
              teamLogoUrl={teamLogoUrl}
              withdrawnIds={
                new Set(
                  season.teams
                    .filter((team) => team.withdrawn)
                    .map((team) => team.id),
                )
              }
            />
          </CardBody>
        </Card>
      ) : null}

      {playoff.length > 0 ? (
        // #playoffs: the Discord playoff posts link straight to this bracket.
        <section id="playoffs" className="scroll-mt-24 lg:scroll-mt-32 space-y-4">
          <SectionTitle>Playoffs</SectionTitle>
          {/* overflow-hidden: Bracket scrolls horizontally inside itself, and
              without this the card leaks that width into the page scroll. */}
          <Card className="overflow-hidden">
            <CardBody className="p-0 pt-4">
              <Bracket
                rounds={bracketRoundsView}
                championTeamId={championPresentation.championTeamId}
              />
            </CardBody>
          </Card>
        </section>
      ) : null}

      {tiebreakers.length > 0 ? (
        <section id="tiebreakers" className="scroll-mt-24 lg:scroll-mt-32 space-y-4">
          <SectionTitle>Tiebreaker results</SectionTitle>
          <p className="text-sm text-muted">
            {tiebreakerArchiveIntro(tiebreakers.map((match) => match.bestOf))}
          </p>
          <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
            {[...new Set(tiebreakers.map((match) => match.week))]
              .sort((a, b) => a - b)
              .map((week) => (
                <Card key={week} className="min-w-0 overflow-hidden">
                  <CardHeader title={`Tiebreaker week ${week}`} />
                  <CardBody className="divide-y divide-line-soft p-0">
                    {tiebreakers.filter((match) => match.week === week).map((match) => (
                      <ResultRow
                        key={match.id}
                        match={match}
                        teamName={teamName}
                        teamLogoUrl={teamLogoUrl}
                        nowMs={nowMs}
                      />
                    ))}
                  </CardBody>
                </Card>
              ))}
          </div>
        </section>
      ) : null}

      {/* The season's numbers and awards live here, not on a separate recap
          page: /recap redirects to this page. Only for a finished season;
          mid-season the Leaders boards are the running version. */}
      {isFinishedSeason(season) && season.matches.length > 0 ? (
        <div id="awards" className="scroll-mt-24 lg:scroll-mt-32">
        <Suspense fallback={<CardSkeleton rows={4} />}>
          <SeasonAwards
            seasonId={season.id}
            completedSeries={
              season.matches.filter((m) => m.status === "COMPLETED").length
            }
          />
        </Suspense>
        </div>
      ) : null}

      {weeks.length > 0 ? (
        <section id="results" className="scroll-mt-24 lg:scroll-mt-32 space-y-4">
          <SectionTitle>Regular season results</SectionTitle>
          <WeekLinks seasonId={season.id} weeks={seasonWeeks(regular)} label="Weekly results and honors" />
          <Card className="min-w-0 overflow-hidden">
            <CardHeader
              title="Head-to-head results"
              subtitle="Choose a team for its scores by week, or read across its row with that team’s score first."
            />
            <CardBody className={cn("grid grid-cols-1 gap-4 p-2 sm:p-4", tableSections.length > 1 && tableSections.every(group => group.standings.length <= 6) && "xl:grid-cols-2")}>
              {tableSections.map((section) => (
                <div key={section.key ?? "table"} className="min-w-0">
                  {section.title ? (
                    <h3 className="pb-2 pt-1 text-xs font-semibold uppercase tracking-[0.15em] text-fg">
                      {section.title}
                    </h3>
                  ) : null}
                  <SeasonGrid
                    teamIds={section.standings.map((row) => row.teamId)}
                    {...(section.title ? { groupTitle: section.title } : {})}
                    teamName={teamName}
                    teamLogoUrl={teamLogoUrl}
                    matches={regular}
                    nowMs={nowMs}
                  />
                </div>
              ))}
            </CardBody>
          </Card>
          <details className="group rounded-xl border border-line-soft bg-surface">
            <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-semibold [&::-webkit-details-marker]:hidden sm:px-5">
              <span>
                All series by week{" "}
                <span className="ml-2 font-mono text-xs font-normal tabular-nums text-muted">
                  {regular.length}
                </span>
              </span>
              <svg
                aria-hidden
                viewBox="0 0 16 16"
                fill="none"
                className="h-4 w-4 shrink-0 text-muted transition-transform group-open:rotate-180"
              >
                <path
                  d="m4 6 4 4 4-4"
                  stroke="currentColor"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </summary>
            <div className="grid grid-cols-1 items-start gap-4 border-t border-line-soft p-3 sm:p-4 lg:grid-cols-2">
              {weeklyResults.map(({ week, matches, completed }) => (
                <Card key={week} className="min-w-0 overflow-hidden">
                  <CardHeader
                    title={`Week ${week}`}
                    action={
                      <span className="text-xs text-muted">
                        <span className="font-mono tabular-nums text-fg">
                          {completed}/{matches.length}
                        </span>{" "}
                        final
                      </span>
                    }
                  />
                  <CardBody className="divide-y divide-line-soft p-0">
                    {matches.map((m) => (
                      <ResultRow
                        key={m.id}
                        match={m}
                        teamName={teamName}
                        teamLogoUrl={teamLogoUrl}
                        nowMs={nowMs}
                      />
                    ))}
                  </CardBody>
                </Card>
              ))}
            </div>
          </details>
        </section>
      ) : null}

      {season.teams.length > 0 ? (
        <section id="rosters" className="scroll-mt-24 lg:scroll-mt-32 space-y-4">
          {/* Four to a row on a wide screen, one player per 36px line: the
              rosters were a column of 370px cards, about 3,000px on a
              phone. The captain is marked in the list, so the header only
              names them when they aren't on it. A phone starts with the
              section folded: the rosters were half of its page. */}
          <AutoOpenDetails id="roster-list" sectionJump openFromWidth="40rem" className="group/rosters space-y-4">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 [&::-webkit-details-marker]:hidden">
            <SectionTitle>Teams &amp; rosters</SectionTitle>
            <span className="text-sm tabular-nums text-muted">{season.teams.length}</span>
            <span aria-hidden className="text-muted transition-transform group-open/rosters:rotate-180 motion-reduce:transition-none">▾</span>
          </summary>
          <SectionReady />
          <RosterDirectory
            key={season.id}
            heading={null}
            className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
            rosters={season.teams.map((t) => {
              const showCaptain = !t.members.some((m) => m.isCaptain);
              const card = (
                <Card key={t.id} interactive className="min-w-0">
                  <CardHeader
                    title={
                      <Link
                        href={`/teams/${t.id}`}
                        className="-my-1 flex min-h-9 min-w-0 flex-wrap items-center gap-2 py-1 hover:text-info"
                      >
                        <TeamCrest
                          name={t.name}
                          seed={t.id}
                          logoUrl={t.logoUrl}
                          size={22}
                          className="rounded-md"
                        />
                        <span className="min-w-0 [overflow-wrap:anywhere]">
                          {t.name}
                        </span>
                        {t.id === championPresentation.championTeamId ? (
                          <span>🏆</span>
                        ) : null}
                        {t.withdrawn ? <Badge>Withdrawn</Badge> : null}
                      </Link>
                    }
                    subtitle={showCaptain ? `Captain: ${t.captain.name}` : undefined}
                  />
                  <CardBody className="p-0">
                    {t.members.length === 0 ? (
                      <p className="px-4 py-3 text-sm text-muted">No players yet.</p>
                    ) : null}
                    <ul className="divide-y divide-line-soft">
                      {/* Captain first, as on /teams (rosterOrder). */}
                      {rosterOrder(t.members).map((m) => (
                        // py-1.5 around a 24px avatar: 36px lines, so each
                        // name's 28px tap box keeps 8px from the next one.
                        <li
                          key={m.id}
                          className="flex min-w-0 items-center justify-between gap-3 px-4 py-1.5 text-sm"
                        >
                          <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
                            <Avatar
                              name={m.user.name}
                              src={m.user.avatar}
                              size={24}
                            />
                            <PlayerLink
                              userId={m.userId}
                              className="min-w-6 leading-snug [overflow-wrap:anywhere]"
                            >
                              {m.user.name}
                            </PlayerLink>
                            {m.isCaptain ? (
                              <Badge tone="accent">Captain</Badge>
                            ) : null}
                            <RankBadge rankTier={m.user.rankTier} />
                          </span>
                          <span className="shrink-0 tabular-nums text-muted">
                            {m.isCaptain ? "—" : `$${m.price}`}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </CardBody>
                </Card>
              );
              return {
                names: [
                  t.name,
                  ...(showCaptain ? [t.captain.name] : []),
                  ...t.members.map((m) => m.user.name),
                ],
                card,
              };
            })}
          />
          </AutoOpenDetails>
        </section>
      ) : null}
      <AuctionHistory seasonId={season.id} />
    </div>
  );
}
