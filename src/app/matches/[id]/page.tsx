import { SiteResult, SiteSpoilerToggle } from "@/components/tv-spoilers";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { getSessionUser } from "@/lib/auth";
import { liveGameWindow } from "@/lib/live-game";
import { peekLiveGames } from "@/lib/live-game-service";
import { signInHref } from "@/lib/sign-in";
import { canPlanCast, getCastPlans, getMatchLiveAlert } from "@/lib/cast-planning";
import { CastPlans, MatchLiveAlert } from "@/components/cast-plans";
import { getMatchStreams } from "@/lib/match-stream-service";
import { streamListingCursor } from "@/lib/result-sync-status";
import { rivalPath } from "@/lib/rivalries";
import { singleSearchParam } from "@/lib/search-params";
import { matchMetadata } from "@/lib/link-preview-metadata";
import { waitingForResultNote } from "@/lib/match-hosting";
import { matchResultsOpen } from "@/lib/league-lifecycle";
import { getSetting, missingTicketKey } from "@/lib/settings";
import { groupPlayoffRounds, matchRoundLabel } from "@/lib/schedule";
import { resolveChampionPresentation } from "@/lib/champion-presentation";
import { MATCH_ANCHOR } from "@/lib/match-anchors";
import { MoreMenu } from "@/components/more-menu";
import { AdminMatchTools } from "@/components/admin-match-tools";
import { LiveGameCard } from "@/components/live-game";
import { MatchStreamPanel } from "@/components/match-streams";
import { TeamRoomLinks } from "@/components/team-room-links";
import Link from "@/components/app-link";
import { ContextBackLink, SourceBackLink } from "@/components/context-back-link";
import { ShareButton } from "@/components/share-button";
import { comparisonPath } from "@/app/teams/compare-data";
import { SectionHashReveal, SectionLink, SectionNav } from "@/components/section-nav";
import { CardSkeleton, EmptyState, FoldChevron, textLink } from "@/components/ui";
import { CaptainTodos } from "./captain-todos";
import { CaptainTools } from "./captain-tools";
import { loadMatchHighlights, MatchHighlights } from "./highlights";
import { LiveSeriesCheckin } from "./live-series-checkin";
import { MatchCheckin } from "./match-checkin";
import {
  loadMatch,
  loadPostseason,
  loadRecordWatchBook,
  parseMatchGames,
  type MatchPageMatch,
  type MatchPostseason,
} from "./load";
import { PlayerLobbyPanel } from "./lobby-panel";
import { MatchGames } from "./match-games";
import { MatchPreview } from "./match-preview";
import { RescheduleSection } from "./reschedule";
import { PlayoffContextLine, TiebreakerNote } from "./round-context";
import { MatchScoreboard } from "./scoreboard";
import { StreamOverlayLinks } from "./stream-overlay-links";

function roundLabel(match: MatchPageMatch, postseason: MatchPostseason) {
  return matchRoundLabel(match, groupPlayoffRounds(postseason).totalRounds);
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  // Both reads share the page's request cache, including the match object
  // that keys the postseason lookup.
  const match = await loadMatch(id);
  // notFound() in metadata: crawlers wait for metadata, so they get a real
  // 404 status. Browsers get streamed metadata, so the not-found page
  // arrives with a 200 and Next's noindex tag (its documented streaming
  // behaviour).
  if (!match) notFound();
  return matchMetadata({ match, round: roundLabel(match, await loadPostseason(match)) });
}

/**
 * One fixture: the scoreboard, then the preview (before the first game) or
 * the box scores, then the captain's tools. The match, its season and the
 * viewer are loaded here once and passed to every card (./load.ts); each card
 * lives in its own file beside this one.
 */
export default async function MatchDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ stream?: string | string[]; angle?: string | string[] }>;
}) {
  const { id } = await params;
  const [match, viewer, query] = await Promise.all([
    loadMatch(id),
    getSessionUser(),
    searchParams,
  ]);
  if (!match) notFound();

  const games = parseMatchGames(match);
  // A missing import can be anywhere in the series. Never infer map numbers.
  const manualStats = match.status === "COMPLETED" && !match.forfeit &&
    games.length < match.homeScore + match.awayScore;
  const partialStats = manualStats && games.length > 0;
  const requested = singleSearchParam(query.stream);
  // Async server component: capture request time once for the overdue-result
  // explanation; this is not client render state.
  // eslint-disable-next-line react-hooks/purity
  const renderedAt = Date.now();
  // Start the match panels alongside the record book. Only an upcoming
  // fixture's preview needs the book. Await it here because that cached
  // read once hung the stream inside a card's Suspense.
  const [recordBook, postseason, coverage, highlights, plans, alert, ticketNote] = await Promise.all([
    games.length === 0 && match.status !== "COMPLETED" && match.season.isActive
      ? loadRecordWatchBook()
      : null,
    loadPostseason(match),
    (match.season.isActive && match.status !== "COMPLETED") || requested
      ? getMatchStreams(viewer?.id)
      : null,
    loadMatchHighlights(match, viewer, renderedAt, singleSearchParam(query.angle)),
    getCastPlans(canPlanCast(match, renderedAt) ? [id] : [], viewer?.id, renderedAt),
    getMatchLiveAlert(match, viewer?.id, renderedAt),
    manualStats ? getSetting(missingTicketKey(match.id)) : null,
  ]);
  const championPresentation = resolveChampionPresentation(
    match.season,
    postseason,
  );
  const postseasonLabel = roundLabel(match, postseason);
  const isCaptain =
    !!viewer &&
    (match.homeTeam.captainId === viewer.id ||
      match.awayTeam.captainId === viewer.id);
  // A final series has nothing left for a captain to do here: corrections go
  // through an admin, so it gets one line under the games, not a tools jump.
  const showCaptainTools =
    isCaptain && match.season.isActive && match.status !== "COMPLETED";
  const showCorrectionNote =
    isCaptain && match.season.isActive && match.status === "COMPLETED";
  const captainsFaced = games.some(g => {
    if (!g.completeRoster) return false;
    const home = g.parsed.find(p => p.userId === match.homeTeam.captainId);
    const away = g.parsed.find(p => p.userId === match.awayTeam.captainId);
    return home && away && home.isRadiant !== away.isRadiant;
  });
  const hasPreview = games.length === 0 && match.status !== "COMPLETED";
  const live = !!coverage?.streams.some((stream) => stream.match.id === id);
  const streamPanel = coverage ? (
    <MatchStreamPanel coverage={coverage} matchId={id} requested={requested} signedIn={!!viewer} />
  ) : null;
  const canShare = !!coverage?.choices.some((choice) => choice.id === id);
  const planned = plans[id]?.casters.length ?? 0;
  // What the closed fold holds, named so nobody opens it to find out.
  const watchParts = [
    highlights?.clips.length ? "clips" : highlights?.canSubmit ? "submit a clip" : null,
    planned ? `${planned} ${planned === 1 ? "caster" : "casters"} planned` : plans[id] ? "cast this match" : null,
    match._count?.broadcasts ? "replays" : null,
    match.status !== "COMPLETED" ? "caster sheet" : null,
    match.season.isActive ? "stream graphics" : null,
  ].filter(Boolean);
  const resultPending =
    match.status !== "COMPLETED" &&
    match.scheduledAt != null &&
    match.scheduledAt.getTime() < renderedAt;
  // Valve lists games played on the season's ticket, so without one there is
  // nothing to ask about.
  const liveScores = match.season.isActive && match.status !== "COMPLETED" && !!match.season.dotaLeagueId &&
    !!match.scheduledAt && liveGameWindow(match.scheduledAt.getTime()).closesAt > renderedAt;
  const sectionItems = [
    ...(hasPreview
      ? [
          { id: "series-score", label: "Overview" },
          ...(showCaptainTools
            ? [{ id: MATCH_ANCHOR.tools, label: "Captain tools" }]
            : []),
          { id: "match-matchup", label: "Matchup" },
          { id: "match-scouting", label: "Scouting" },
        ]
      : []),
  ];

  // Links a phone has no room for in the row: they wrapped to three lines
  // above the teams. On a phone they open from More; from sm they sit in it.
  const compare = match.season.isActive ? (
    <Link href={comparisonPath(match.homeTeamId, match.awayTeamId)}
      className={textLink("inline-flex min-h-10 items-center text-sm")}>
      Compare teams
    </Link>
  ) : null;
  const extras = (
    <>
      {match.season.isActive && (
        <Link href="/schedule#standings" className={textLink("inline-flex min-h-10 items-center text-sm")}>
          Standings
        </Link>
      )}
      {match.season.isActive && (
        <TeamRoomLinks
          userId={viewer?.id}
          seasonId={match.seasonId}
          teamIds={[match.homeTeamId, match.awayTeamId]}
          scope={`match-${match.id}`}
        />
      )}
      {plans[id] && (
        <SectionLink id="cast-plans" className={textLink("inline-flex min-h-10 items-center text-sm")}>
          Broadcast plans
        </SectionLink>
      )}
      {match.season.isActive && (
        <SectionLink id="match-overlay" className={textLink("inline-flex min-h-10 items-center text-sm")}>
          OBS graphics
        </SectionLink>
      )}
      {highlights && (
        <SectionLink id="highlights" className={textLink("inline-flex min-h-10 items-center text-sm")}>
          {highlights.clips.length || !highlights.canSubmit ? "Highlights" : "Submit clip"}
        </SectionLink>
      )}
    </>
  );

  // Keep the return path and share action together above the teams.
  const navigation = (
    <div className="landscape-tools z-10 max-sm:[&_a]:text-[0.8125rem]">
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 sm:gap-x-4">
        <SourceBackLink />
        {match.season.isActive && (
          <ContextBackLink href="/" onlyOnReturn className={textLink("inline-flex min-h-10 items-center text-sm")}>
            ← Home
          </ContextBackLink>
        )}
        <ContextBackLink
          href={
            match.season.isActive
              ? match.phase === "REGULAR" || match.phase === "TIEBREAKER"
                ? match.phase === "TIEBREAKER"
                  ? "/schedule#tiebreakers"
                  : `/schedule?week=${match.week}&team=all#fixtures`
                : "/schedule#playoff-bracket"
              : `/seasons/${match.seasonId}`
          }
          className={textLink("inline-flex min-h-10 items-center text-sm [overflow-wrap:anywhere]")}
        >
          {match.season.isActive
            ? match.phase === "REGULAR" || match.phase === "TIEBREAKER"
              ? "← Schedule"
              : "← Playoff bracket"
            : `← ${match.season.name}`}
        </ContextBackLink>
        {/* A phone keeps these behind More, beside Share. */}
        <span className="contents max-sm:hidden">{extras}</span>
      </div>
      <span>
        {compare && <span className="max-sm:hidden">{compare}</span>}
        <ShareButton
          path={`/matches/${match.id}`}
          className="min-h-10 max-sm:text-[0.8125rem] max-[23rem]:[&_svg]:hidden"
          title={`${postseasonLabel} · ${match.homeTeam.name} vs ${match.awayTeam.name}`}
        />
        {compare || plans[id] || highlights ? (
          <span className="sm:hidden">
            <MoreMenu label="More for this match">
              {compare}
              {extras}
            </MoreMenu>
          </span>
        ) : null}
      </span>
    </div>
  );

  return (
    <div className="space-y-5"
      data-tv-cursor={coverage ? streamListingCursor(coverage) : undefined}>
      {match.season.isActive || games.length || coverage || highlights ? (
        <SectionHashReveal
          ids={[
            "streams", "cast-plans", "highlights", "match-overlay", "series-score", "game-index", "series-totals", "match-games", "match-watch", "match-tape",
            ...games.flatMap(({ id }) => [`game-${id}`, `radiant-${id}`, `dire-${id}`]),
          ]}
          openNested="marked"
        />
      ) : null}
      <MatchScoreboard
        navigation={navigation}
        match={match}
        games={games}
        viewer={viewer}
        roundLabel={postseasonLabel}
        championPresentation={championPresentation}
        resultPending={resultPending}
        showCaptainTools={showCaptainTools}
        renderedAt={renderedAt}
      />
      {/* Not streamed: a late banner would push the page down under the
          reader's thumb. */}
      {hasPreview ? <MatchCheckin match={match} viewer={viewer} /> : null}
      {/* The broadcast itself leads. Everything else about watching or
          covering the match is in the Watch and stream fold below. */}
      {live || (coverage && requested) ? streamPanel : null}
      {liveScores ? (
        <LiveGameCard
          matchId={match.id}
          kickoffMs={match.scheduledAt!.getTime()}
          initial={peekLiveGames(renderedAt).games[match.id] ?? null}
          home={match.homeTeam.name}
          away={match.awayTeam.name}
          gameNumber={match.bestOf > 1 && games.length < match.bestOf ? games.length + 1 : null}
        />
      ) : null}

      {/* Between games, being ready for the next one is the only thing a
          player has to do here, so it sits right under the scoreboard, not
          after every box score. It renders only for players on either side. */}
      {match.status === "LIVE" && match.season.isActive ? (
        <Suspense fallback={null}>
          <LiveSeriesCheckin
            match={match}
            viewer={viewer}
            names={!hasPreview}
          />
        </Suspense>
      ) : null}

      <SiteResult>
        <TiebreakerNote match={match} />

        <PlayoffContextLine match={match} postseason={postseason} />
      </SiteResult>

      {/* The season lobby bot's name and password for the players, standins
          and admins who join it; the captains' copy, with the controls, is in
          Captain tools. Renders nothing unless the season lobby bot is on and
          answers with a lobby. */}
      {!showCaptainTools ? (
        <Suspense fallback={null}>
          <PlayerLobbyPanel match={match} viewer={viewer} />
        </Suspense>
      ) : null}

      {/* What is waiting on this captain, one line each, linking to the card
          that answers it: those cards sit below the scoreboard and every
          box score, about a phone-height or more down the page. */}
      {showCaptainTools ? (
        <Suspense fallback={null}>
          <CaptainTodos match={match} viewerId={viewer!.id} />
        </Suspense>
      ) : null}

      {/* Admins get this fixture's /admin controls here, folded shut.
          /admin's Needs attention items land on it (#match-admin), which
          opens it. Captains' own tools stay as they are below. */}
      {viewer?.role === "ADMIN" && match.season.isActive ? (
        <AdminMatchTools
          match={match}
          label={postseasonLabel}
          viewerHasCaptainTools={showCaptainTools}
          viewerId={viewer.id}
        />
      ) : null}

      {/* Keep the report reachable even on a phone where it starts closed.
          Played matches have their own game chips and box-score controls. */}
      {sectionItems.length >= 3 ? (
        <div className="border-b border-line-soft">
          <SectionNav
            items={sectionItems}
            label="Match sections"
            openNested="marked"
            bare
          />
        </div>
      ) : null}

      {!match.season.isActive ? (
        <div className="rounded-[var(--radius)] border border-line bg-surface-2/40 px-4 py-3 text-sm text-muted">
          <strong className="text-fg">Archived result.</strong> This match is
          part of {match.season.name}; its schedule, reporting, and logistics
          are read-only.
        </div>
      ) : resultPending && match.status !== "LIVE" && games.length === 0 ? (
        // Once a game is in, the LIVE badge and the score say it all. Before
        // that, say where things stand without promising an import: forfeits
        // and private match data never arrive on their own.
        <div className="rounded-[var(--radius)] border border-accent/30 bg-accent/5 px-4 py-3 text-sm text-muted">
          <strong className="text-fg">Waiting for the result.</strong> Kickoff
          has passed and no game is recorded yet.
          {!matchResultsOpen(match.season.status, match.phase)
            ? null
            : ` ${waitingForResultNote({
                hasLeagueTicket: !!match.season.dotaLeagueId,
                viewerIsCaptain: showCaptainTools,
              })}`}
        </div>
      ) : null}

      {/* Pending time changes stay visible to spectators. Captain controls
          live together in Captain tools below, with their jumps in the scoreboard;
          a captain still gets "moved by ready check" up here, where the
          players see it, not at the bottom of the page. */}
      {match.status !== "COMPLETED" ? (
        <RescheduleSection
          match={match}
          viewer={viewer}
          part={showCaptainTools ? "moved" : "all"}
        />
      ) : null}

      {/* A captain has a job on this page, so it comes before the numbers. */}
      {showCaptainTools ? (
        <CaptainTools
          match={match}
          viewer={viewer!}
          renderedAt={renderedAt}
        />
      ) : null}

      <section
        id="match-games"
        className="scroll-mt-24 space-y-5"
        aria-label={hasPreview ? "Match preview" : "Match games"}
      >
        {games.length === 0 && match.status !== "COMPLETED" ? (
          <Suspense fallback={<CardSkeleton rows={5} />}>
            {/* Rosters, scouting (scans all seasons' box scores) and the stakes
              banner stream in; the header and check-in paint first. */}
            <MatchPreview
              match={match}
              viewer={viewer}
              roundLabel={postseasonLabel}
              recordBook={recordBook}
            />
          </Suspense>
        ) : games.length === 0 ? (
          <SiteResult>
            <EmptyState
              title={
                match.forfeit
                  ? "Series awarded by forfeit"
                  : "Final score entered manually"
              }
              description={
                match.forfeit
                  ? "This is an administrative ruling; no Dota game was recorded for this series."
                  : ticketNote === "1"
                    ? "The series was played. The league ticket was missing, so game stats are unavailable."
                    : "The final result is official, but detailed OpenDota box-score data is unavailable."
              }
            />
          </SiteResult>
        ) : (
          // Say why nothing shows, and how to see it.
          <SiteResult fallback={
            <div id="game-index" className="flex min-h-14 flex-wrap items-center justify-center gap-3 rounded-[var(--radius)] border border-line px-3 py-2">
              <span className="text-sm text-muted">Box scores are hidden with the results.</span>
              <SiteSpoilerToggle />
            </div>
          }>
            <MatchGames match={match} games={games} viewer={viewer} partialStats={partialStats} ticketMissing={ticketNote === "1"} />
          </SiteResult>
        )}
      </section>

      {captainsFaced && (
        <Link href={rivalPath(match.homeTeam.captainId, null, match.awayTeam.captainId) + "#meetings"}
          data-rival-captains-entry className={textLink("inline-flex min-h-11 items-center text-sm [overflow-wrap:anywhere]")}>
          Captain history · {match.homeTeam.captain.name} vs {match.awayTeam.captain.name} →
        </Link>
      )}
      {showCorrectionNote ? (
        <p className="text-sm text-muted">
          Result wrong? Send an admin this page and the Dota match ID.
        </p>
      ) : null}
      {watchParts.length > 0 || canShare ? (
        <details id="match-watch" suppressHydrationWarning className="group/watch scroll-mt-24 rounded-[var(--radius)] border border-line bg-surface/40"
          open={!!highlights?.angle || undefined}>
          <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 rounded-[var(--radius)] px-4 py-3 hover:bg-surface-2/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60 [&::-webkit-details-marker]:hidden">
            <div className="min-w-0">
              <h2 className="text-[0.9375rem] font-semibold leading-snug">Watch and stream</h2>
              <p className="text-xs text-muted first-letter:uppercase">{watchParts.join(" · ")}</p>
            </div>
            <FoldChevron className="shrink-0 text-muted group-open/watch:rotate-180" />
          </summary>
          <div className="space-y-3 border-t border-line-soft p-2 sm:p-3">
            {highlights && (
              <MatchHighlights match={match} data={highlights} signedIn={!!viewer} />
            )}
            {!!match._count?.broadcasts && <Link href={"/watch/archive?match=" + id}
              className={textLink("inline-flex min-h-11 items-center px-2 text-sm")}>
              Broadcast history and replays ({match._count.broadcasts}) →
            </Link>}
            {plans[id] && <CastPlans listing={plans[id]} viewerId={viewer?.id} live={live} />}
            {viewer && alert && (alert.enabled || !live) && (
              <MatchLiveAlert alert={alert} viewerId={viewer.id} />
            )}
            {match.status !== "COMPLETED" ? (
              <Link href={`/matches/${id}/cast`} className={textLink("inline-flex min-h-11 items-center px-2 text-sm")}>
                Caster sheet: talking points, key heroes and draft habits →
              </Link>
            ) : null}
            {live || requested ? null : streamPanel}
            {/* Only the static match links are public. The private source stays in Studio. */}
            {match.season.isActive ? (
              <StreamOverlayLinks
                matchId={match.id}
                home={{ id: match.homeTeam.id, name: match.homeTeam.name, logoUrl: match.homeTeam.logoUrl }}
                away={{ id: match.awayTeam.id, name: match.awayTeam.name, logoUrl: match.awayTeam.logoUrl }}
                setupHref={coverage
                  ? viewer ? "/watch/studio#studio-obs" : signInHref("/watch/studio#studio-obs")
                  : null}
              />
            ) : null}
          </div>
        </details>
      ) : null}

      {match.season.isActive && match.phase === "REGULAR" ? (
        <nav aria-label="More from this week" className="flex flex-wrap items-center justify-between gap-x-4 border-t border-line-soft pt-2">
          <Link href={`/schedule?week=${match.week}&team=all#fixtures`} className={textLink("inline-flex min-h-11 items-center text-sm")}>
            Week {match.week} fixtures
          </Link>
          <Link href="/schedule#head-to-head" className={textLink("inline-flex min-h-11 items-center text-sm")}>
            Head-to-head →
          </Link>
        </nav>
      ) : null}

    </div>
  );
}
