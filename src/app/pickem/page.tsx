import { SiteResult } from "@/components/tv-spoilers";
import { LandscapeHeader } from "@/components/landscape/landscape-header";
import { LEAGUE_CONFIG } from "@/lib/league-config";
import Link from "@/components/app-link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import {
  loadSeasonChoices,
  resolveSideGameSeason,
  seasonScopeMetadata,
} from "@/lib/season-scope";
import { LastSeasonNote, SideGamesBar } from "@/components/side-games-bar";
import { pickemScoreLine } from "@/lib/side-game-scores";
import { NoSeasonYet, SeasonBrowseLink, SeasonSwitcher } from "@/components/season-scope";
import { getSessionUser } from "@/lib/auth";
import {
  calledItCount,
  groupOpenByWeek,
  partitionPickemMatches,
  PICKEM_RANKING_NOTE,
  pickemStandings,
  pickHistory,
  type PickResult,
  pickSplit,
} from "@/lib/pickem";
import { formByTeam } from "@/lib/team-matches";
import { SectionNav } from "@/components/section-nav";
import { LinkSwitch } from "@/components/link-switch";
import { bracketSeries, PLAYOFF_GAME, playoffGamesOpen } from "@/lib/bracket-pickem";
import { BracketGame } from "./bracket-game";
import { CrowdBoard } from "./crowd-board";
import { crowdResults } from "./crowd-summary";
import { NextPick, OracleBoard, PickHistory } from "./pick-tools";
import { LocalTime } from "@/components/local-time";
import { Countdown } from "@/components/countdown";
import { formatLeagueMatchTime } from "@/lib/match-time";
import {
  Badge,
  Card,
  CardBody,
  CardHeader,
  EmptyState,
  SectionTitle,
  textLink,
} from "@/components/ui";
import { cn } from "@/lib/utils";
import { postAuctionWorkOpen } from "@/lib/league-lifecycle";
import { PickemPickForm } from "@/components/pickem-pick-form";
import { PickemDeadlineRefresh } from "@/components/pickem-deadline-refresh";
import { singleSearchParam } from "@/lib/search-params";
import {
  MATCH_LIST_ORDER,
  matchRoundLabel,
  playoffTotalRounds,
  roundGroupLabel,
} from "@/lib/schedule";

function PickDeadline({ at }: { at: Date | null }) {
  if (at == null) return <span>Time TBD</span>;
  return (
    <span className="flex flex-wrap items-center gap-y-1 text-xs text-muted">
      <LocalTime
        ts={at.getTime()}
        variant="full"
        initial={formatLeagueMatchTime(at, "full")}
      />
      <Countdown
        targetMs={at.getTime()}
        eventLabel="Picks"
        futureVerb="lock"
        passedLabel="picks locked"
        passesAtTarget
      />
    </span>
  );
}

type PickemSearchParams = { season?: string | string[]; view?: string | string[] };

/** The mark on each row of "Your picks". */
const PICK_MARK: Record<
  PickResult | "locked",
  { glyph: string; label: string; className: string }
> = {
  right: { glyph: "✓", label: "Correct pick", className: "text-success" },
  wrong: { glyph: "✗", label: "Wrong pick", className: "text-danger-soft" },
  locked: {
    glyph: "🔒",
    label: "Locked, waiting for the result",
    className: "",
  },
  void: { glyph: "➖", label: "Void pick", className: "text-muted" },
};

export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<PickemSearchParams>;
}): Promise<Metadata> {
  return seasonScopeMetadata((await searchParams).season, {
    path: "/pickem",
    title: "Pick'em",
    description: `Call every ${LEAGUE_CONFIG.name} match before kickoff and climb the season's oracle board.`,
    archived: (name) => ({
      title: `${name} Pick'em`,
      description: `Final predictions and oracle standings from ${name}.`,
    }),
  });
}

export default async function PickemPage({
  searchParams,
}: {
  searchParams: Promise<PickemSearchParams>;
}) {
  const query = await searchParams;
  const seasonParam = singleSearchParam(query.season);
  const viewParam = singleSearchParam(query.view);
  if (seasonParam === null || viewParam === null) notFound();
  // ?season=<id> shows an archived season's oracle board. Prediction rows
  // hang off Match and outlive archival, so without this the season's oracle
  // champion became unreachable the moment season N+1 was created. With no
  // season running the page opens on the most recent one.
  const { season, waiting } = await resolveSideGameSeason(seasonParam, "predictions");
  if (!season) return <NoSeasonYet title="Pick'em" />;
  // Structurally read-only: savePrediction resolves the ACTIVE season itself,
  // and predictionOpen returns true for any SCHEDULED match with no kickoff —
  // so an archived season would otherwise render live pick buttons that can
  // only error.
  const readOnly = !season.isActive;

  const viewer = await getSessionUser();
  const [draft, matches, teams, predictions, users, seasonChoices] =
    await Promise.all([
      prisma.draft.findUnique({
        where: { seasonId: season.id },
        select: { status: true },
      }),
      prisma.match.findMany({
        where: { seasonId: season.id },
        orderBy: MATCH_LIST_ORDER,
      }),
      prisma.team.findMany({ where: { seasonId: season.id } }),
      prisma.prediction.findMany({ where: { match: { seasonId: season.id } } }),
      prisma.user.findMany({
        where: { predictions: { some: { match: { seasonId: season.id } } } },
        select: { id: true, name: true, avatar: true },
      }),
      loadSeasonChoices("predictions", season.id),
    ]);
  const bar = (score: string) => (
    <>
      <SideGamesBar active="pickem" score={score} season={season} linked={readOnly}
        viewerId={viewer?.id ?? null} draftStatus={draft?.status}>
        <SeasonSwitcher
          inline
          label="pick'em"
          basePath="/pickem"
          seasons={waiting ? seasonChoices.filter((choice) => !choice.isActive) : seasonChoices}
          selectedId={season.id}
        />
      </SideGamesBar>
      {waiting ? <LastSeasonNote waiting={waiting} showing={season} opens="picks open once its schedule is out" /> : null}
    </>
  );

  const phaseOpen = postAuctionWorkOpen(season.status, draft?.status);
  const canPlay = !readOnly && phaseOpen;

  if (matches.length === 0) {
    return (
      <div className="space-y-6">
        <LandscapeHeader
          scene="games"
          title="Side games"
          subtitle={`${season.name}${readOnly ? " · archived" : ""}`}
        />
        {bar("No matches yet")}
        <EmptyState
          action={<SeasonBrowseLink seasonId={season.id} />}
          title={
            readOnly || season.status === "COMPLETE"
              ? "No Pick'em board on record"
              : "No matches to predict yet"
          }
          description={
            readOnly || season.status === "COMPLETE"
              ? "This season has no scheduled match history to grade."
              : "Pick'em opens once the schedule is generated. Call every winner and top the oracle board."
          }
        />
      </div>
    );
  }

  const teamName = new Map(teams.map((t) => [t.id, t.name]));
  const teamLogoUrl = new Map(teams.map((t) => [t.id, t.logoUrl]));
  // The whole-bracket game closes at the first playoff series. The matches
  // stay the bare address: reminders link one of them by its #pick-<id>.
  const bracketMatches = matches.filter((match) => match.phase === "PLAYOFF" || match.phase === "FINAL");
  const bracketOpen = canPlay && season.status === "PLAYOFFS" && playoffGamesOpen(bracketMatches) && bracketSeries(bracketMatches) !== null;
  const bracketEntries = bracketMatches.length === 0 ? [] : await prisma.playoffEntry.findMany({
    where: { seasonId: season.id, game: PLAYOFF_GAME.BRACKET }, select: { userId: true },
  });
  const hasBracket = bracketOpen || bracketEntries.length > 0;
  const showBracket = hasBracket && viewParam === "bracket";
  const seasonQuery = readOnly ? { season: season.id } : undefined;
  const matchesHref = `/pickem${seasonQuery ? `?${new URLSearchParams(seasonQuery)}` : ""}`;
  const bracketHref = `/pickem?${new URLSearchParams({ ...seasonQuery, view: "bracket" })}`;
  const views = hasBracket ? (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <LinkSwitch label="Which Pick'em" current={showBracket ? "bracket" : "matches"} options={[
        { key: "matches", label: "Matches", href: matchesHref },
        { key: "bracket", label: "Bracket", href: bracketHref },
      ]} />
      {bracketOpen && !showBracket && !bracketEntries.some((entry) => entry.userId === viewer?.id) ? (
        <p className="text-sm text-muted">New for the playoffs: <Link href={bracketHref} className={textLink()}>call the whole bracket</Link> before the first series.</p>
      ) : null}
    </div>
  ) : null;
  // Playoff rows keep counting weeks; name them by their round instead.
  const playoffRounds = playoffTotalRounds(matches);
  const roundLabel = (m: (typeof matches)[number]) =>
    matchRoundLabel(m, playoffRounds);
  const userName = new Map(users.map((u) => [u.id, u.name]));
  const userAvatar = new Map(users.map((u) => [u.id, u.avatar]));
  const myPicks = viewer
    ? new Map(
        predictions
          .filter((p) => p.userId === viewer.id)
          .map((p) => [p.matchId, p.pickedTeamId]),
      )
    : new Map<string, string>();

  const standings = pickemStandings(predictions, matches);
  const buckets = partitionPickemMatches(matches);
  // Structurally read-only in archives and closed phases: no match can reach
  // the branch that renders a server-action form.
  const open = canPlay ? buckets.open : [];
  const pastLock = new Set(buckets.locked.map(match => match.id));
  // A future fixture from a closed phase is review-only too; direct actions
  // are rejected by the same phase gate in savePrediction.
  const lockedForReview = canPlay
    ? buckets.locked
    : [...buckets.locked, ...buckets.open];
  const graded = buckets.graded;
  const voided = buckets.voided;
  const crowd = crowdResults(graded, predictions);
  const side = (id: string, score: number) => ({
    id, name: teamName.get(id) ?? "Unknown team", logo: teamLogoUrl.get(id) ?? null, score,
  });
  // Every closed match the viewer picked, as one newest-first list.
  const history = viewer
    ? pickHistory([...lockedForReview, ...graded, ...voided], myPicks)
    : [];
  if (showBracket) {
    return (
      <div className="space-y-5">
        <LandscapeHeader scene="games" title="Side games"
          subtitle={`${season.name}${readOnly ? " · archived" : ""} · the whole bracket`}
          action={<Badge tone={bracketOpen ? "success" : "accent"}>{bracketOpen ? "Picks open" : readOnly || season.status === "COMPLETE" ? "Final standings" : "Picks locked"}</Badge>} />
        {bar(bracketOpen ? "Call the bracket" : "Bracket standings")}
        {views}
        <BracketGame season={season} matches={bracketMatches} viewerId={viewer?.id ?? null}
          teams={Object.fromEntries(teams.map((team) => [team.id, { name: team.name, logoUrl: team.logoUrl }]))} />
      </div>
    );
  }
  const sections = [
    ...(open.length ? [{ id: "upcoming", label: "Upcoming" }] : []),
    ...(standings.length ? [{ id: "oracle", label: "Oracle board" }] : []),
    ...(history.length ? [{ id: "picks", label: "Your picks" }] : []),
    ...(crowd.length ? [{ id: "crowd", label: "Crowd" }] : []),
  ];
  const mine = standings.find(row => row.userId === viewer?.id);
  const form = formByTeam(teams.map(team => team.id), matches, 3);
  const unpicked = viewer ? open.filter(match => !myPicks.has(match.id)) : [];
  // Urgency can differ from the week number when a fixture moves.
  const nextUnpicked = groupOpenByWeek(unpicked)[0]?.matches[0];
  const nextOpenDeadline = open.reduce<number | null>((next, match) => {
    const at = match.scheduledAt?.getTime();
    return at == null || (next != null && next <= at) ? next : at;
  }, null);

  return (
    <div className="space-y-5">
      <LandscapeHeader
        scene="games"
        title="Side games"
        subtitle={`${season.name}${readOnly ? " · archived" : ""} · call every match, top the oracle board`}
        action={
          readOnly ? (
            <Badge tone="neutral">Archived</Badge>
          ) : !phaseOpen ? (
            <Badge tone="accent">
              {season.status === "COMPLETE"
                ? "Pick'em closed"
                : "Opens after draft"}
            </Badge>
          ) : viewer || !open.length ? null : (
            <Link href="/login?next=/pickem" className={textLink("text-sm")}>
              Sign in to play →
            </Link>
          )
        }
      />
      {bar(pickemScoreLine({ signedIn: !!viewer, open: open.length, unpicked: unpicked.length, mine: mine ?? null }))}
      {views}

      {sections.length > 1 && (
        <div className="sticky top-16 z-20 bg-bg/95 backdrop-blur max-sm:[&_a]:px-1 max-sm:[&_a]:text-xs max-sm:[&_ul]:justify-between">
          <SectionNav items={sections} label="Pick'em sections" sticky={false} openNested="marked" />
        </div>
      )}

      {viewer && (open.length > 0 || mine) ? (
        <Card className="flex flex-wrap items-center gap-x-6 gap-y-3 border-accent/25 bg-linear-to-r from-accent/10 to-surface px-4 py-3">
          {open.length > 0 && (
            <div className="min-w-0 flex-1 basis-36">
              <div role="status" className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm font-semibold">
                <span>{nextUnpicked ? "Open matches" : "All picks saved"}</span>
                <span className="text-xs font-medium text-accent tabular-nums">{open.length - unpicked.length} of {open.length} picked</span>
              </div>
              <div className="mt-2 h-1.5 overflow-hidden rounded-full bg-line" aria-hidden>
                <div className="h-full rounded-full bg-accent transition-[width] motion-reduce:transition-none" style={{ width: `${100 * (open.length - unpicked.length) / open.length}%` }} />
              </div>
              {!nextUnpicked && <p className="mt-1.5 text-xs text-muted">You can change any open pick until kickoff.</p>}
            </div>
          )}
          {mine && (
            <div className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
              <span className="text-muted">Your rank <strong className="text-fg">#{mine.place}</strong></span>
              <span className="text-muted">Correct <strong className="text-fg">{mine.correct}/{mine.graded}</strong></span>
              <span className="text-muted">Accuracy <strong className="text-fg">{Math.round(mine.accuracy * 100)}%</strong></span>
            </div>
          )}
          {nextUnpicked && <NextPick matchId={nextUnpicked.id} />}
        </Card>
      ) : null}

      {canPlay ? (
        <section id="upcoming" className="scroll-mt-24 space-y-4">
          {nextOpenDeadline != null ? (
            <PickemDeadlineRefresh targetMs={nextOpenDeadline} />
          ) : null}
          {open.length > 0 && (
            <SectionTitle aside="Pick a winner. Picks lock at kickoff and the crowd's picks stay hidden until then.">
              Upcoming matches
            </SectionTitle>
          )}
          {open.length === 0 ? (
            <p className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-surface px-4 py-2 text-sm text-muted">
              <span><strong className="text-fg">Nothing open to predict.</strong> All current matches are locked or finished.</span>
              <Link href="/schedule" className={textLink("inline-flex min-h-10 items-center")}>See schedule →</Link>
            </p>
          ) : (
            <div className="space-y-4">
              <p className="text-xs text-muted">
                Draws void picks.{" "}
                {graded.length + voided.length > 0 && "Last three results, newest first. W = win · L = loss · D = draw."}
              </p>
              {groupOpenByWeek(open).map(
                ({ week, matches: weekMatches }, wi) => {
                  const isFirstGroup = wi === 0;
                  const picked = viewer
                    ? weekMatches.filter((wm) => myPicks.has(wm.id)).length
                    : 0;
                  const kickoff = weekMatches[0].scheduledAt;
                  const commonTime = weekMatches.every(match => match.scheduledAt?.getTime() === kickoff?.getTime());
                  const grid = (
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      {weekMatches.map(m => {
                        const pickSide = (teamId: string) => ({
                          id: teamId,
                          name: teamName.get(teamId) ?? "?",
                          logoUrl: teamLogoUrl.get(teamId) ?? null,
                          form: form.get(teamId),
                        });
                        const hasPick = myPicks.has(m.id);
                        return (
                          <Card key={m.id} id={`pick-${m.id}`} className={cn(
                            "scroll-mt-24",
                            hasPick && "border-accent/35 bg-linear-to-r from-accent/[0.045] to-surface",
                          )}>
                            <CardBody className="space-y-2 p-3 sm:p-4">
                              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted">
                                {m.phase === "REGULAR" ? (
                                  <span className="font-medium">
                                    {m.bestOf === 1 ? "Single game" : m.bestOf % 2 === 0 ? `${m.bestOf} games` : `Best of ${m.bestOf}`}
                                  </span>
                                ) : (
                                  <Badge tone="accent">
                                    {matchRoundLabel(m, playoffRounds, { bestOf: true })}
                                  </Badge>
                                )}
                                {hasPick && <span className="font-medium text-success">✓ Saved</span>}
                                {!commonTime && <PickDeadline at={m.scheduledAt} />}
                                <Link href={`/matches/${m.id}`} className={textLink("ml-auto inline-flex min-h-7 items-center whitespace-nowrap")}>
                                  Preview →<span className="sr-only"> {teamName.get(m.homeTeamId)} vs {teamName.get(m.awayTeamId)}</span>
                                </Link>
                              </div>
                              <PickemPickForm
                                matchId={m.id}
                                roundLabel={roundLabel(m)}
                                home={pickSide(m.homeTeamId)}
                                away={pickSide(m.awayTeamId)}
                                pickedTeamId={myPicks.get(m.id) ?? null}
                                signInHref={
                                  viewer ? undefined : "/login?next=/pickem"
                                }
                                locksAt={m.scheduledAt?.getTime() ?? null}
                              />
                            </CardBody>
                          </Card>
                        );
                      })}
                    </div>
                  );
                  const headerAside = viewer
                    ? ` · you've picked ${picked} of ${weekMatches.length}`
                    : ` · ${weekMatches.length} match${weekMatches.length === 1 ? "" : "es"}`;
                  const nextKickoff = weekMatches.find(
                    (match) => match.scheduledAt,
                  )?.scheduledAt;
                  const groupLabel = roundGroupLabel(weekMatches, playoffRounds);
                  return isFirstGroup ? (
                    <section key={week} className="space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <h3 className="text-sm font-semibold">
                          {groupLabel}
                          <span className="font-normal text-muted">
                            {headerAside}
                          </span>
                        </h3>
                        {commonTime && <PickDeadline at={kickoff} />}
                      </div>
                      {grid}
                    </section>
                  ) : (
                    // Later weeks stay pickable but collapsed — the weekly ritual
                    // is about what locks NEXT, not week 7's coin flips.
                    <details
                      key={week}
                      className="rounded-[var(--radius)] border border-line bg-surface/60 px-4 py-3"
                    >
                      <summary className="cursor-pointer py-1 text-sm font-semibold marker:text-muted">
                        {groupLabel}
                        <span className="font-normal text-muted">
                          {headerAside}
                        </span>
                        {commonTime ? (
                          <span className="mt-1 block"><PickDeadline at={kickoff} /></span>
                        ) : nextKickoff ? (
                          <span className="ml-1 font-normal text-muted">
                            · next lock{" "}
                            <LocalTime
                              ts={nextKickoff.getTime()}
                              variant="short"
                              initial={formatLeagueMatchTime(nextKickoff, "short")}
                            />
                          </span>
                        ) : null}
                      </summary>
                      <div className="mt-4">{grid}</div>
                    </details>
                  );
                },
              )}
            </div>
          )}
        </section>
      ) : standings.length === 0 ? (
        <EmptyState
          title={
            predictions.length > 0
              ? "No Pick'em results graded"
              : readOnly
                ? "No Pick'em entries on record"
                : season.status === "COMPLETE"
                  ? "Pick'em is closed"
                  : "Pick'em opens after the draft"
          }
          description={
            predictions.length > 0
              ? "Predictions were recorded, but no completed match has a winner. Drawn or voided picks do not affect the oracle board."
              : readOnly
                ? "This archived season has no submitted predictions."
                : season.status === "COMPLETE"
                  ? "The season is complete. Final oracle standings appear here when picks were recorded."
                  : "Once the auction is complete and fixtures are published, every signed-in visitor can call the winners."
          }
        />
      ) : null}

      {(standings.length > 0 || history.length > 0) && (
        <div className={cn("grid items-start gap-4", standings.length > 0 && (history.length > 0 || crowd.length > 0) && "lg:grid-cols-2")}>
          {standings.length > 0 && (
            <Card id="oracle" className="min-w-0 scroll-mt-24 overflow-hidden">
              <CardHeader
                title="Oracle board"
                subtitle={`${graded.length} decided match${graded.length === 1 ? "" : "es"} graded · draws void picks`}
                headingLevel={2}
                prominent
              />
              <OracleBoard key={season.id} rows={standings.map(row => ({
                ...row,
                name: userName.get(row.userId) ?? "?",
                avatar: userAvatar.get(row.userId) ?? null,
                isViewer: viewer?.id === row.userId,
              }))} />
              <p className="border-t border-line-soft px-4 py-3 text-xs text-muted">{PICKEM_RANKING_NOTE}</p>
            </Card>
          )}

          {history.length > 0 && (
            <SiteResult>
              <section id="picks" className="min-w-0 scroll-mt-24">
                <Card>
                  <CardHeader title="Your picks" subtitle="Newest first" headingLevel={2} prominent />
                  <PickHistory key={season.id} rows={history.map(({ match: m, pickedTeamId: pick, result }) => {
                    const mark = PICK_MARK[result ?? "locked"];
                    const home = teamName.get(m.homeTeamId) ?? "?";
                    const away = teamName.get(m.awayTeamId) ?? "?";
                    // Closing a phase can make future fixtures read-only before
                    // kickoff. Only a real match lock reveals the crowd split.
                    const split = pastLock.has(m.id) ? pickSplit(predictions, m.id, m.homeTeamId) : null;
                    const splitTotal = split ? split.home + split.away : 0;
                    const called = calledItCount(predictions, m);
                    const round = roundLabel(m);
                    return {
                      round, result,
                      content: (
                        <div key={m.id} className="grid grid-cols-[1.25rem_minmax(0,1fr)] gap-x-2.5 gap-y-1 px-4 py-2.5 text-sm [overflow-wrap:anywhere]">
                          <span
                            role="img"
                            aria-label={mark.label}
                            title={mark.label}
                            className={cn("text-center", mark.className)}
                          >
                            <span aria-hidden>{mark.glyph}</span>
                          </span>
                          <Link href={`/matches/${m.id}`} className="hover:text-info hover:underline">
                            <span className="text-xs text-muted">{round} · </span>
                            {home}{" "}
                            <span className="whitespace-nowrap font-semibold tabular-nums">
                              {result === null ? "vs" : `${m.homeScore}–${m.awayScore}`}
                            </span>{" "}
                            {away}
                          </Link>
                          <span className="col-start-2 text-xs text-muted">
                            You picked{" "}
                            <Link href={`/teams/${pick}`} className="font-medium text-fg hover:text-info hover:underline">
                              {teamName.get(pick) ?? "?"}
                            </Link>
                            {result === "void" && " · void (draw or no-contest)"}
                            {called && ` · ${called.called} of ${called.total} called it`}
                          </span>
                          {split && splitTotal > 0 && (
                            <span className="col-start-2 text-xs text-muted">
                              Crowd · {Math.round((split.home / splitTotal) * 100)}% {home}
                              {" · "}
                              {Math.round((split.away / splitTotal) * 100)}% {away}
                            </span>
                          )}
                        </div>
                      ),
                    };
                  })} />
                </Card>
              </section>
            </SiteResult>
          )}
          {crowd.length > 0 && (
            <SiteResult>
              <Card id="crowd" className={cn("min-w-0 scroll-mt-24 overflow-hidden", history.length && "lg:col-span-2")}>
                <CardHeader title="Community picks" subtitle="Winner first · percentage of picks for each team and the final score." headingLevel={2} prominent />
                <CrowdBoard key={season.id} rows={crowd.map(({ match, winner, loser, ...votes }) => ({
                  ...votes, id: match.id, round: roundLabel(match),
                  winner: side(winner, match.homeTeamId === winner ? match.homeScore : match.awayScore),
                  loser: side(loser, match.homeTeamId === loser ? match.homeScore : match.awayScore),
                }))} />
              </Card>
            </SiteResult>
          )}
        </div>
      )}
    </div>
  );
}
