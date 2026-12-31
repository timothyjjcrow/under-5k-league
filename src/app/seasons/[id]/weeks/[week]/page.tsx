import { LandscapeHeader } from "@/components/landscape/landscape-header";
import { SectionNav } from "@/components/section-nav";
import { getSessionUser } from "@/lib/auth";
import { WeekLinks, seasonWeeks } from "../../../week-links";
import Link from "@/components/app-link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { HighlightPreview } from "@/components/highlight-preview";
import { getHighlights, weeklyHighlightsPath } from "@/lib/highlights";
import { HeroIcon } from "@/components/hero-icon";
import { ShareButton } from "@/components/share-button";
import { StandingsTableView } from "@/components/standings-table";
import { WeekSeries } from "./week-series";
import { CopyPostLink } from "@/components/copy-post-link";
import { LocalTime } from "@/components/local-time";
import { SiteResult, SiteSpoilerToggle } from "@/components/tv-spoilers";
import { WeeklyNewsletter } from "@/components/weekly-newsletter";
import { formatLeagueMatchTime } from "@/lib/match-time";
import { weeklyNewsId } from "@/lib/news";
import { SEASON_FORMAT_SELECT } from "@/lib/season-format";
import {
  Card,
  CardBody,
  CardHeader,
  TeamCrest,
  EmptyState,
  LinkArrow,
  PlayerLink,
  textLink,
} from "@/components/ui";
import { getPublicSeasonHonorReadiness } from "@/lib/cached-queries";
import { MATCH_PHASE } from "@/lib/constants";
import { LEAGUE_CONFIG } from "@/lib/league-config";
import { cn } from "@/lib/utils";
import { heroById } from "@/lib/heroes";
import { weeklyHonors } from "@/lib/honors";
import { HONOR_WEEK_STATE, missingGamesNote } from "@/lib/honors-readiness";
import { weekOracles } from "@/lib/pickem";
import { projectPlayoffField } from "@/lib/playoff-field";
import { prisma } from "@/lib/prisma";
import { MATCH_LIST_ORDER } from "@/lib/schedule";
import { standingsSections } from "@/lib/season-groups";
import { shareMetadata } from "@/lib/share-metadata";
import { upsetContext } from "@/lib/upsets";
import {
  bestGameOfWeek,
  weekProgress,
  weekWrapPath,
  weekWrapTables,
  type WeekWrapRow,
} from "@/lib/week-wrap";

/** A regular week's number from the URL; null for anything else. */
function parseWeek(raw: string): number | null {
  if (!/^\d{1,3}$/.test(raw)) return null;
  const week = Number(raw);
  return week >= 1 ? week : null;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string; week: string }>;
}): Promise<Metadata> {
  const { id, week: raw } = await params;
  const week = parseWeek(raw);
  const season = week
    ? await prisma.season.findUnique({ where: { id }, select: { name: true } })
    : null;
  if (!season || !week) return {};
  return shareMetadata(
    `Week ${week} wrap · ${season.name}`,
    `Results, awards and the table after week ${week} of ${season.name}.`,
    weekWrapPath(id, week),
  );
}

/**
 * The week wrap: one regular week's story from stored results. Its results
 * (upsets tagged by the same rule as Home), the week's honors (or why they
 * are held), the best single game, the pick'em oracle, how the table moved,
 * and who plays next. The honors post links here; it was a link to the
 * leaderboards, which tell no week's story. Tim's call, 2026-10-05.
 */
export default async function WeekWrapPage({
  params,
}: {
  params: Promise<{ id: string; week: string }>;
}) {
  const { id, week: raw } = await params;
  const week = parseWeek(raw);
  if (!week) notFound();
  const season = await prisma.season.findUnique({
    where: { id },
    select: {
      id: true,
      name: true,
      isActive: true,
      status: true,
      ...SEASON_FORMAT_SELECT,
      teams: {
        select: {
          id: true,
          name: true,
          logoUrl: true,
          withdrawn: true,
          groupKey: true,
          members: { select: { userId: true } },
        },
      },
      matches: {
        orderBy: MATCH_LIST_ORDER,
        select: {
          id: true,
          week: true,
          phase: true,
          status: true,
          homeTeamId: true,
          awayTeamId: true,
          homeScore: true,
          awayScore: true,
          winnerTeamId: true,
          forfeit: true,
          scheduledAt: true,
          bracketSlot: true,
          bestOf: true,
        },
      },
    },
  });
  if (!season) notFound();
  const regular = season.matches.filter((m) => m.phase === MATCH_PHASE.REGULAR);
  const slate = regular.filter((m) => m.week === week);
  if (slate.length === 0) notFound();

  const progress = weekProgress(season.matches, week);
  const teamIds = season.teams.map((t) => t.id);
  const team = new Map(season.teams.map((t) => [t.id, t]));
  const teamOf = new Map(
    season.teams.flatMap((t) => t.members.map((m) => [m.userId, t.id] as const)),
  );
  const weeks = [...new Set(regular.map((m) => m.week))].sort((a, b) => a - b);
  const nextWeek = weeks.find((w) => w > week) ?? null;
  const upsets = upsetContext(teamIds, season.matches, season.teams);

  const edition = { seasonId: season.id, phase: MATCH_PHASE.REGULAR, week };
  const [readinessRows, predictions, viewer, clips, story] = await Promise.all([
    getPublicSeasonHonorReadiness(season.id),
    progress.done
      ? prisma.prediction.findMany({
          where: { matchId: { in: slate.map((m) => m.id) } },
          select: { matchId: true, userId: true, pickedTeamId: true },
        })
      : Promise.resolve([]),
    getSessionUser(),
    getHighlights({ ...edition, limit: 5 }),
    prisma.newsPost.findUnique({
      where: { id: weeklyNewsId(season.id, MATCH_PHASE.REGULAR, week) },
      select: { id: true, title: true, body: true, createdAt: true },
    }),
  ]);
  const viewerTeamId = viewer ? teamOf.get(viewer.id) : undefined;
  const readiness = readinessRows.find((row) => row.week === week) ?? null;
  const ready = readiness?.state === HONOR_WEEK_STATE.READY;
  const honors = ready && readiness ? weeklyHonors(readiness.games, teamOf, readiness.unrecordedWins) : null;
  const best = ready && readiness ? bestGameOfWeek(readiness.games) : null;
  const oracles = progress.done ? weekOracles(predictions, slate) : [];
  const nameIds = [
    honors?.player?.userId,
    best?.userId,
    ...oracles.map((row) => row.userId),
  ].filter((value): value is string => !!value);
  const names = new Map(
    (nameIds.length
      ? await prisma.user.findMany({
          where: { id: { in: nameIds } },
          select: { id: true, name: true },
        })
      : []
    ).map((user) => [user.id, user.name]),
  );
  // The league's one table, or each group's own: places and arrows inside
  // the group. The playoff field decides whether the season plays groups,
  // as it does for every other table on the site.
  const tables = weekWrapTables(
    standingsSections(projectPlayoffField(season.teams, season.matches, season)),
    season.matches,
    week,
  );
  const grouped = tables.some((table) => table.title !== null);
  const moved = tables.some((table) => table.rows.some((row) => row.movement !== null));
  const upNext = nextWeek ? regular.filter((m) => m.week === nextWeek) : [];

  // eslint-disable-next-line react-hooks/purity -- request time for open fixtures
  const nowMs = Date.now();
  const seasonPath = `/seasons/${encodeURIComponent(season.id)}`;
  const running = season.isActive && season.status !== "COMPLETE";
  const hasPlayoffs = season.matches.some((m) =>
    m.phase === MATCH_PHASE.PLAYOFF || m.phase === MATCH_PHASE.FINAL,
  );

  // Only historical values belong here. A team's current playoff place or
  // winning streak may reflect games played long after this week.
  const tableList = (rows: WeekWrapRow[], title?: string | null) => (
    <StandingsTableView
      viewerTeamId={viewerTeamId}
      label={`${title ?? "League"} standings after week ${week}`}
      rows={rows.map((row) => ({
        ...row,
        name: team.get(row.teamId)?.name ?? "?",
        logoUrl: team.get(row.teamId)?.logoUrl,
        move: row.movement ?? 0,
        form: null,
        clinch: null,
        withdrawn: false,
        playoffSeed: null,
        idDecided: false,
      }))}
    />
  );

  return (
    <div className="space-y-4">
      <LandscapeHeader
        scene="history"
        title={`Week ${week} wrap`}
        subtitle={
          progress.done
            ? `${season.name} · every series is final`
            : `${season.name} · ${progress.final} of ${progress.total} series final so far`
        }
      />
      {/* On a phone these lie right on the opal, so they bring their own dark. */}
      <div className="space-y-2 max-sm:-mx-4 max-sm:bg-[linear-gradient(transparent,#0b0f17cc_1rem,#0b0f17cc_calc(100%-0.5rem),transparent)] max-sm:px-4">
        <div className="flex flex-wrap items-center justify-between gap-x-3 text-sm">
          {/* While a season runs, Schedule is its page; its own page is the
              archive's (src/app/seasons/page.tsx sends its card there too). */}
          <Link href={running ? "/schedule" : seasonPath} className={textLink("inline-flex min-h-10 items-center")}>
            ← {running ? "Schedule" : "Season"}
          </Link>
          <span className="flex items-center gap-4">
            <Link href={`/leaders?season=${encodeURIComponent(season.id)}`} className={textLink("inline-flex min-h-10 items-center")}>
              Leaders <LinkArrow />
            </Link>
            <ShareButton path={weekWrapPath(season.id, week)} title={`Week ${week} wrap · ${season.name}`} />
          </span>
        </div>
        <WeekLinks seasonId={season.id} weeks={seasonWeeks(regular)} selected={week} label="Weeks" />
      </div>
      <div className="sticky top-16 z-20 bg-bg max-sm:[&_a]:px-1 max-sm:[&_a]:text-[13px] max-sm:[&_ul]:justify-between">
        <SectionNav label="Week sections" items={[
          ...(story ? [{ id: "story", label: "Story" }] : []),
          { id: "scores", label: "Results" },
          { id: "honors", label: "Awards" },
          ...(clips.length ? [{ id: "week-clips", label: "Clips" }] : []),
          { id: "standings", label: "Standings" },
          { id: "up-next", label: nextWeek ? `Week ${nextWeek}` : "Final week" },
        ]} />
      </div>

      <div className={cn("grid grid-cols-1 gap-6 lg:items-start", story ? "lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]" : "lg:grid-cols-2")}>
        {story ? (
          <section id="story" aria-label="The story" className="min-w-0 scroll-mt-32">
            <article id={story.id} className="scroll-mt-32">
              <SiteResult fallback={
                <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
                  <h2 className="font-semibold">Week {week} story · Results hidden</h2>
                  <SiteSpoilerToggle />
                </Card>
              }>
                <Card className="border-t-2 border-t-accent">
                  <CardBody className="sm:px-8 sm:py-6">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                      <span className="font-bold uppercase tracking-widest text-accent [overflow-wrap:anywhere]">{LEAGUE_CONFIG.name} Weekly</span>
                      <span className="font-medium text-fg">Written by AI</span>
                      <LocalTime ts={story.createdAt.getTime()} variant="short" initial={formatLeagueMatchTime(story.createdAt, "short")} />
                    </div>
                    <h2 className="mt-2 font-display text-2xl font-semibold leading-tight text-balance [overflow-wrap:anywhere] sm:text-4xl">
                      {story.title}
                    </h2>
                    <WeeklyNewsletter body={story.body} mediaLabel={`Media attached to “${story.title}”`} foldFor={story.id} />
                    <div className="mt-4 border-t border-line-soft">
                      <CopyPostLink path={`/news?${new URLSearchParams({ post: story.id })}#${story.id}`} title={story.title} />
                    </div>
                  </CardBody>
                </Card>
              </SiteResult>
            </article>
          </section>
        ) : null}
        <div className={story ? "min-w-0 space-y-6" : "contents"}>
          <Card id="scores" className="min-w-0 scroll-mt-32">
            <CardHeader headingLevel={2} title="Results" />
            <CardBody className="p-0">
              <WeekSeries viewerTeamId={viewerTeamId} matches={slate} teams={team} nowMs={nowMs} upsets={upsets} />
            </CardBody>
          </Card>

          <Card id="honors" className="min-w-0 scroll-mt-32">
            <CardHeader headingLevel={2} title="Awards" />
            <CardBody className="space-y-3 text-sm [overflow-wrap:anywhere]">
              {honors && (honors.player || honors.team) ? (
                <div className="grid gap-2 min-[460px]:grid-cols-2">
                  {honors.player ? (
                    <div className="min-w-0 space-y-2 rounded-lg border border-accent/35 bg-linear-to-br from-accent/10 to-transparent p-3">
                      <span className="text-xs font-semibold text-accent">Player of the Week</span>
                      <div className="flex items-center gap-2">
                        {honors.player.heroId && heroById(honors.player.heroId) ? (
                          <HeroIcon hero={heroById(honors.player.heroId)!} size={30} />
                        ) : null}
                        <PlayerLink userId={honors.player.userId} className="font-display text-xl font-semibold">
                          {names.get(honors.player.userId) ?? "Former player"}
                        </PlayerLink>
                      </div>
                      <p className="text-xs leading-relaxed text-muted">
                        {honors.player.points} impact points
                        {honors.player.heroId != null
                          ? ` · best game on ${heroById(honors.player.heroId)?.name ?? `hero #${honors.player.heroId}`}`
                          : ""}
                      </p>
                    </div>
                  ) : null}
                  {honors.team ? (
                    <div className="min-w-0 space-y-2 rounded-lg border border-info/35 bg-linear-to-br from-info/10 to-transparent p-3">
                      <span className="text-xs font-semibold text-info">Team of the Week</span>
                      <Link href={`/teams/${honors.team.teamId}`} className="flex items-center gap-2 font-display text-xl font-semibold hover:text-info">
                        <TeamCrest name={team.get(honors.team.teamId)?.name ?? "?"}
                          seed={honors.team.teamId} logoUrl={team.get(honors.team.teamId)?.logoUrl}
                          size={30} className="rounded-lg" />
                        {team.get(honors.team.teamId)?.name ?? "?"}
                      </Link>
                      <p className="text-xs text-muted">
                        {honors.team.gameWins} game win{honors.team.gameWins === 1 ? "" : "s"}
                      </p>
                    </div>
                  ) : null}
                </div>
              ) : (
                <p className="text-muted">
                  {!progress.done
                    ? "Awards come once every series this week is final."
                    : ready
                      ? "No games were played this week, so no performance awards."
                      : "Awards are waiting for complete, valid 5v5 box scores from every played series."}
                </p>
              )}
              {readiness && missingGamesNote(readiness) ? (
                <p className="text-xs text-muted">{missingGamesNote(readiness)}</p>
              ) : null}
              {oracles.length > 0 ? (
                <p>
                  <span aria-hidden>🔮 </span>
                  <span className="text-muted">
                    Pick&apos;em oracle{oracles.length === 1 ? "" : "s"}:{" "}
                  </span>
                  {oracles.map((row, index) => (
                    <span key={row.userId}>
                      {index > 0 ? ", " : ""}
                      <PlayerLink userId={row.userId} className="font-medium">
                        {names.get(row.userId) ?? "Former player"}
                      </PlayerLink>
                    </span>
                  ))}
                  <span className="text-muted">
                    {" "}
                    · {oracles[0].correct} of {oracles[0].graded} right
                  </span>
                </p>
              ) : null}
              {best ? (
                <div className="rounded-lg border border-line bg-surface-2/40 p-3">
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted">
                    Best single game
                  </p>
                  <p className="mt-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                    {best.heroId != null && heroById(best.heroId) ? (
                      <HeroIcon hero={heroById(best.heroId)!} size={26} />
                    ) : null}
                    <PlayerLink userId={best.userId} className="font-medium">
                      {names.get(best.userId) ?? "Former player"}
                    </PlayerLink>
                    <span className="text-muted">
                      {best.heroId != null ? `${heroById(best.heroId)?.name ?? "?"} · ` : ""}
                      {best.kills}/{best.deaths}/{best.assists} · {best.impact} impact
                      {best.won ? " · win" : " · in a loss"}
                    </span>
                  </p>
                </div>
              ) : null}
            </CardBody>
          </Card>
        </div>
      </div>

      <HighlightPreview
        id="week-clips"
        title={clips.length === 5 ? "Top 5 clips of the week" : "Clips of the week"}
        clips={clips}
        href={weeklyHighlightsPath(edition)}
        action={`All week ${week} clips`}
      />

      {/* Two group tables fill the width side by side; stacked, they ran
          twice as tall as the week beside them. */}
      <div className={cn("grid grid-cols-1 gap-6 lg:items-start", !grouped && "lg:grid-cols-2")}>
        <Card id="standings" className="min-w-0 scroll-mt-32 overflow-hidden">
          <CardHeader
            headingLevel={2}
            title={grouped ? `The groups after week ${week}` : `The table after week ${week}`}
            subtitle={
              moved
                ? grouped
                  ? "Arrows show places moved within each group this week."
                  : "Arrows show places moved this week."
                : undefined
            }
          />
          <CardBody className="p-0">
            {grouped ? (
              <div className="grid grid-cols-1 divide-y divide-line lg:grid-cols-2 lg:divide-x lg:divide-y-0">
                {tables.map((table) => (
                  <section
                    key={table.key ?? "table"}
                    aria-label={`${table.title} after week ${week}`}
                  >
                    <h3 className="bg-surface-2/35 px-4 pb-1 pt-3 text-xs font-semibold uppercase tracking-[0.15em] text-fg">
                      {table.title}
                    </h3>
                    {tableList(table.rows, table.title)}
                  </section>
                ))}
              </div>
            ) : (
              tableList(tables[0]?.rows ?? [])
            )}
          </CardBody>
        </Card>

        <Card id="up-next" className="min-w-0 scroll-mt-32">
          <CardHeader
            headingLevel={2}
            title={nextWeek ? `Week ${nextWeek}` : "End of regular season"}
            action={nextWeek ? (
              <Link href={weekWrapPath(season.id, nextWeek)} className={textLink("text-sm")}>
                Week wrap <LinkArrow />
              </Link>
            ) : undefined}
          />
          <CardBody className={upNext.length ? "p-0" : undefined}>
            {upNext.length ? (
              <WeekSeries viewerTeamId={viewerTeamId} matches={upNext} teams={team} nowMs={nowMs} upsets={upsets} wide={grouped} />
            ) : (
              <EmptyState
                title={`Week ${week} is the last regular week`}
                action={
                  <Link href={running ? `/schedule#${hasPlayoffs ? "playoff-bracket" : "fixtures"}` : `${seasonPath}#${hasPlayoffs ? "playoffs" : "results"}`} className={textLink("text-sm")}>
                    {hasPlayoffs ? "Playoff bracket" : "All results"} <LinkArrow />
                  </Link>
                }
                description={
                  grouped
                    ? "The group tables above are final once every series is in."
                    : "The table above is the final regular-season table once every series is in."
                }
              />
            )}
          </CardBody>
          {upNext.length ? (
            <CardBody className="border-t border-line-soft pt-3">
              {/* /schedule is the active season's; an archived season's
                  fixtures live on its own page. */}
              <Link
                href={
                  season.isActive
                    ? "/schedule"
                    : `${seasonPath}#results`
                }
                className={textLink("text-sm")}
              >
                {season.isActive ? "Full schedule" : "All results"} <LinkArrow />
              </Link>
            </CardBody>
          ) : null}
        </Card>
      </div>
    </div>
  );
}
