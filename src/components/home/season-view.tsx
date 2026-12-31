import { SiteResult } from "@/components/tv-spoilers";
import { isDoubleSlot, doubleRoundName } from "@/lib/double-elimination";
import { loserNextRound } from "@/lib/playoff-match-context";
import type { Match } from "@prisma/client";
import Link from "@/components/app-link";
import { Suspense, type ReactNode } from "react";
import { Bracket } from "@/components/bracket";
import { RegularSeasonProgress } from "@/components/league-progress";
import {
  playoffPathLines,
  playoffStatusLine,
  settledPlayoffStatus,
} from "@/components/playoff-outlook";
import { PlayoffStatusLine } from "@/components/playoff-status-line";
import {
  resolveSeasonFormat,
  seasonPlan,
  withBracket,
} from "@/lib/season-format";
import { parseBreakDates } from "@/lib/season-breaks";
import { BreakNotice } from "./break-notice";
import {
  bracketSeedLabels,
  standingsSections,
} from "@/lib/season-groups";
import { SteamSignInNote } from "@/components/steam-sign-in";
import { TiebreakerNotice } from "@/components/tiebreaker-notice";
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
  Skeleton,
  TAP_SAFE,
  TeamCrest,
  buttonClasses,
  textLink,
} from "@/components/ui";
import { buildBracketRounds, seedsFromFirstRound } from "@/lib/bracket-view";
import { REGISTRATION_TYPE } from "@/lib/constants";
import { heroById } from "@/lib/heroes";
import {
  everyoneQualifies,
  playoffRace,
  playoffRaceParts,
  standingSummary,
  tablePlace,
} from "@/lib/home-slate";
import { honorBestGame, weeklyHonors } from "@/lib/honors";
import { HONOR_WEEK_STATE } from "@/lib/honors-readiness";
import { getSeasonHonorReadiness } from "@/lib/honors-readiness-service";
import { MyMatchNightCard } from "./my-match-night";
import { weekWrapPath } from "@/lib/week-wrap";
import { postAuctionWorkOpen } from "@/lib/league-lifecycle";
import { rootingGuideHref } from "@/lib/rooting-link";
import { leagueProgress } from "@/lib/league-progress";
import { predictionOpen } from "@/lib/pickem";
import {
  projectPlayoffField,
  publicDeadHeatTeamIds,
} from "@/lib/playoff-field";
import { playoffStatuses, type TeamPlayoffStatus } from "@/lib/playoff-status";
import { prisma } from "@/lib/prisma";
import { getViewerFantasyEntered, type SeasonSnapshot } from "@/lib/queries";
import {
  bracketRounds,
  focusSlate,
  matchRoundLabel,
  playoffTotalRounds,
  roundName,
  slotRound,
} from "@/lib/schedule";
import {
  playoffPlacesPhrase,
  regularSeasonStatus,
} from "@/lib/schedule-status";
import type { TeamScenario } from "@/lib/scenarios";
import { fantasyListed } from "@/lib/site-nav";
import {
  playoffOutlookShown,
  seasonScenarioReport,
} from "@/lib/stakes";
import { nextNightOpensAt } from "@/lib/match-night-board";
import type { MatchStream } from "@/lib/match-stream";
import { biggestUpset, seriesUpset, upsetContext } from "@/lib/upsets";
import { cn } from "@/lib/utils";
import {
  NewcomerStandinLine,
  SignInHereButton,
  StandinSignupLink,
} from "./hero-controls";
import { HeroStat, type HeroParts, type HomeViewer } from "./hero";
import { InhouseStrip } from "./inhouse-strip";
import { NightRefresh } from "./match-night-board";
import { MiniStandings } from "./mini-standings";
import { MyNextMatch } from "./my-next-match";
import { StandinGamesCallout } from "./standin-games";
import { ThisWeek } from "./this-week";
import { WeekHighlights } from "./week-highlights";
import { fmtWhen } from "./when";

/**
 * The hero in the regular season and the playoffs. A signed-in viewer gets
 * their own panel (MyNextMatch: what waits on them, then their next match, or
 * what is true for them), unless they have no team and no signup: then the late standin
 * signup and the inhouse queue take the slot. The counts are the season's
 * progress, or in the playoffs the teams still alive.
 */
export function seasonHero(
  snapshot: SeasonSnapshot,
  viewer: HomeViewer,
  matches: Match[],
  championTeamId: string | null,
  /** The inhouse queue isn't already leading the page. */
  inhouseTile = false,
): HeroParts {
  const { season } = snapshot;
  const { user, isActiveReg, standinRegistrationOpen } = viewer;

  let action: ReactNode = null;
  if (standinRegistrationOpen) {
    // Someone without a team mid-season can still play tonight: the inhouse
    // queue has no season gate, and it was otherwise the last thing on the
    // page, below the news.
    const inhouse = (
      <Link href="/inhouse" className={buttonClasses("secondary", "lg")}>
        Play an inhouse <LinkArrow />
      </Link>
    );
    // Leads the slot: a game short a player is the fastest way in, and it
    // renders nothing when no game needs anyone (StandinGamesCallout).
    const standinGames = (
      <Suspense fallback={null}>
        <StandinGamesCallout season={season} />
      </Suspense>
    );
    action = !user ? (
      <>
        {standinGames}
        <SignInHereButton variant="primary" />
        {inhouse}
        <NewcomerStandinLine />
        <SteamSignInNote />
      </>
    ) : season.status === "PLAYOFFS" ? (
      // Two or three matches are left, so the standin signup has almost no
      // use: the playoffs lead, and the signup is a line.
      <>
        {standinGames}
        <Link
          href="/schedule#playoff-bracket"
          className={buttonClasses("primary", "lg")}
        >
          Follow the playoffs <LinkArrow />
        </Link>
        {inhouse}
        <p className="w-full text-sm text-muted">
          Want to play?{" "}
          <Link href="/me" className={textLink()}>
            Register as a standin
          </Link>
        </p>
      </>
    ) : (
      // One standin button, never two: the callout when a game needs
      // someone (it leads to the same signup), else the plain signup link.
      <>
        <Suspense fallback={<StandinSignupLink variant="primary" />}>
          <StandinGamesCallout
            season={season}
            whenNone={<StandinSignupLink variant="primary" />}
          />
        </Suspense>
        {inhouse}
      </>
    );
  }

  let meta: ReactNode = null;
  // The viewer's own standing, under their next-match panel.
  let standing: ReactNode = null;
  if (season.status === "REGULAR_SEASON") {
    // One time snapshot for the progress labels.
    const progressNow = Date.now();
    // The same field and report SeasonView reads below the hero (the report
    // is memoised on its inputs, so this is its one computation).
    const field = projectPlayoffField(snapshot.teams, matches, season);
    const report = seasonScenarioReport(
      field.eligibleStandings,
      matches,
      field.eligibleTeamIds.length,
      field,
    );
    const myTeam = user
      ? snapshot.teams.find((t) => t.members.some((m) => m.userId === user.id))
      : undefined;
    meta = (
      <>
        <RegularSeasonProgress
          progress={leagueProgress(matches, progressNow)}
        />
        <PlayoffRaceLine
          rootingHref={rootingGuideHref(
            season, field, matches, myTeam?.withdrawn ? undefined : myTeam?.id,
          )}
          race={playoffRace(report, field.bracketSize)}
          // "All 8 teams are in" already says how many places there are.
          places={everyoneQualifies(report) ? null : playoffPlacesPhrase(
            field.bracketSize,
            field.groups?.map((group) => group.qualifiers) ?? null,
          )}
        />
      </>
    );
    const myGroup = myTeam
      ? field.groups?.find((group) =>
          group.standings.some((row) => row.teamId === myTeam.id),
        )
      : undefined;
    const myTable = myGroup?.standings ?? field.standings;
    const myPlace = myTeam ? tablePlace(myTable, myTeam.id) : null;
    if (myTeam && myPlace && !myTeam.withdrawn) {
      const scenario = playoffOutlookShown(matches)
        ? report?.teams.get(myTeam.id)
        : undefined;
      const next = scenario?.nextMatchId
        ? matches.find((m) => m.id === scenario.nextMatchId)
        : undefined;
      const opponentId = next
        ? next.homeTeamId === myTeam.id
          ? next.awayTeamId
          : next.homeTeamId
        : null;
      standing = (
        <MyStanding
          team={myTeam}
          summary={standingSummary({
            ...myPlace,
            groupKey: myGroup?.key ?? null,
            tableSize: myTable.length,
          })}
          scenario={scenario ?? null}
          opponentName={
            opponentId
              ? (snapshot.teams.find((t) => t.id === opponentId)?.name ?? null)
              : null
          }
        />
      );
    }
  } else if (season.status === "PLAYOFFS") {
    const playoff = matches.filter(
      (m) => m.phase === "PLAYOFF" || m.phase === "FINAL",
    );
    const inBracket = new Set(
      playoff.flatMap((m) => [m.homeTeamId, m.awayTeamId]),
    );
    const losers = new Set(
      playoff
        .filter((m) => m.status === "COMPLETED" && m.winnerTeamId && !loserNextRound(m))
        .map((m) =>
          m.winnerTeamId === m.homeTeamId ? m.awayTeamId : m.homeTeamId,
        ),
    );
    const alive = [...inBracket].filter((id) => !losers.has(id)).length;
    meta = (
      <>
        {alive > 0 ? (
          <HeroStat
            value={alive}
            label={alive === 1 ? "team still alive" : "teams still alive"}
            tone="accent"
          />
        ) : null}
        {currentRoundLabel(playoff) ? (
          <Badge tone="accent">{currentRoundLabel(playoff)}</Badge>
        ) : null}
      </>
    );
  }

  // The hero's control slot. A signed-in viewer gets their next-match
  // check-in (it used to be the lowest-contrast strip on the page, below the
  // hero), unless the late standin signup above has taken the slot.
  const nextMatch =
    user && !action ? (
      <Suspense
        fallback={<Skeleton className="h-32 w-full rounded-[var(--radius)]" />}
      >
        <MyNextMatch
          snapshot={snapshot}
          viewer={user}
          viewerHasActiveRegistration={isActiveReg}
          matches={matches}
          championTeamId={championTeamId}
          standin={
            isActiveReg && snapshot.myReg?.type === REGISTRATION_TYPE.STANDIN
          }
        />
      </Suspense>
    ) : null;
  // Someone signed in with no team gets the queue beside the standin games.
  const second =
    standing ??
    (user && action && inhouseTile ? (
      <Suspense fallback={null}>
        <InhouseStrip variant="tile" />
      </Suspense>
    ) : null);

  return { action, meta, aside: nextMatch, second };
}

/**
 * The season's calendar while the regular season runs (season-format.ts), or
 * null before fixtures exist. Withdrawals can shrink the bracket below the
 * format's, so it prints the rounds Start playoffs will build.
 */
function regularSeasonPlan(
  snapshot: SeasonSnapshot,
  matches: Match[],
  bracketSize: number,
) {
  const { season, teams } = snapshot;
  const lastRegularWeek = matches
    .filter((m) => m.phase === "REGULAR")
    .reduce((max, m) => Math.max(max, m.week), 0);
  const resolvedFormat = resolveSeasonFormat(
    season,
    teams,
    lastRegularWeek > 0,
  );
  const planFormat = resolvedFormat && withBracket(resolvedFormat, bracketSize);
  return planFormat && lastRegularWeek > 0 && season.status === "REGULAR_SEASON"
    ? {
        format: planFormat,
        plan: seasonPlan(
          planFormat,
          season.firstMatchNight,
          lastRegularWeek,
          undefined,
          parseBreakDates(season.breakDates),
          Math.max(0, ...matches.filter((m) => m.phase === "TIEBREAKER").map((m) => m.week)),
        ),
      }
    : null;
}

/**
 * The state of the league in one line under the season's progress: who is
 * in, how many are still chasing the places left, and who is out. Until a
 * team is in or out it says how many places there are. When the playoffs
 * start is the season plan's line, further down.
 */
function PlayoffRaceLine({
  rootingHref,
  race,
  places,
}: {
  rootingHref: string | null;
  race: ReturnType<typeof playoffRace>;
  /** `playoffPlacesPhrase`, for a race nothing has decided yet. */
  places: string | null;
}) {
  if (!race && !places && !rootingHref) return null;
  const parts = race ? playoffRaceParts(race) : [];
  return (
    <div className="mt-1 w-full text-sm leading-relaxed">
      <p className="flex flex-wrap items-baseline gap-x-2">
        <Link
          href="/schedule#playoff-analysis"
          className="inline-flex min-h-6 items-center font-semibold text-fg hover:text-info"
        >
          Playoff race
        </Link>
        {/* Keep a short race breakdown together when the heading wraps. */}
        <span className="flex flex-wrap gap-x-2">
          {parts.map((part) => (
            <span
              key={part.key}
              className={cn(
                "whitespace-nowrap",
                part.key === "in"
                  ? "text-success"
                  : part.key === "open"
                    ? "text-accent"
                    : "text-muted",
              )}
            >
              {part.text}
            </span>
          ))}
          {parts.length === 0 && places ? (
            <span className="text-muted">{places}</span>
          ) : null}
        </span>
        {rootingHref && (
          <Link href={rootingHref} className={textLink()}>
            Who should I root for?
          </Link>
        )}
      </p>
    </div>
  );
}

/**
 * Where the viewer's team stands, under their next-match panel: its place
 * and record in words, then what its next series decides. It is the one
 * place Home prints the viewer's Win/Draw/Loss paths; This week's rows carry
 * a single stake line per side, and a "Your team" card used to repeat this
 * in the rail on a bye week only.
 */
function MyStanding({
  team,
  summary,
  scenario,
  opponentName,
}: {
  team: { id: string; name: string };
  /** `standingSummary`. */
  summary: string;
  /** Null until a regular-season series is final (`playoffOutlookShown`). */
  scenario: TeamScenario | null;
  /** The opponent in the series the paths are about. */
  opponentName: string | null;
}) {
  const lines = scenario
    ? playoffPathLines(scenario, scenario.nextMatchId ?? undefined)
    : [];
  // "Any result: Qualify" under "Qualified for playoffs" repeats the status.
  const paths =
    scenario &&
    lines.length === 1 &&
    lines[0].key === "any" &&
    (settledPlayoffStatus(scenario) || scenario.seedsOnly)
      ? []
      : lines;
  return (
    <div className="rounded-[var(--radius)] border border-line bg-surface/80 px-4 py-3 text-sm">
      <p className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-muted">
          Where you stand
        </span>
        <Link
          href={`/teams/${team.id}`}
          className={cn(
            TAP_SAFE,
            "min-w-0 font-semibold hover:text-info [overflow-wrap:anywhere]",
          )}
        >
          {team.name}
        </Link>
      </p>
      <p className="mt-0.5 text-muted">{summary}</p>
      {scenario ? (
        <div
          data-testid="my-standing-stakes"
          className="mt-1.5 text-xs leading-relaxed [overflow-wrap:anywhere]"
        >
          <p className="font-medium text-fg">
            {playoffStatusLine(scenario)}
            {paths.length > 0 && opponentName ? (
              <span className="font-normal text-muted">
                {" "}
                · next series vs {opponentName}
              </span>
            ) : null}
          </p>
          {paths.length > 0 ? (
            <dl className="mt-0.5 flex flex-wrap gap-x-4 gap-y-0.5">
              {paths.map((path) => (
                <div key={path.key} className="flex gap-1.5">
                  <dt className="font-semibold text-accent">{path.label}</dt>
                  <dd className="text-muted">{path.description}</dd>
                </div>
              ))}
            </dl>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

// The calendar, standings and recaps each take a full row, so the loading
// state has the same reading order as the streamed dashboard.
export function SeasonViewSkeleton({
  playoffs = false,
}: {
  playoffs?: boolean;
}) {
  return (
    <div className="space-y-5">
      <div className={cn("grid grid-cols-1 items-start gap-5", !playoffs && "min-[1160px]:grid-cols-[minmax(0,2fr)_minmax(18rem,1fr)]")}>
        <CardSkeleton rows={playoffs ? 3 : 6} />
        <CardSkeleton rows={6} />
      </div>
      <CardSkeleton rows={2} />
    </div>
  );
}

/** The earliest open playoff round; only a live series makes it "underway". */
function currentRoundLabel(playoff: Match[]): string | null {
  const slotted = playoff.filter((m) => m.bracketSlot);
  const first = slotted.filter((m) => slotRound(m.bracketSlot) === 0);
  if (first.length === 0) return null;
  const total = bracketRounds(first.length * 2);
  const open = slotted.filter((m) => m.status !== "COMPLETED");
  if (open.length === 0) return null;
  const round = Math.min(...open.map((m) => slotRound(m.bracketSlot)));
  const live = open.some(
    (m) => slotRound(m.bracketSlot) === round && m.status === "LIVE",
  );
  const name = isDoubleSlot(first[0].bracketSlot) ? doubleRoundName(round) : roundName(round, total);
  return live ? `${name} underway` : name;
}

export async function SeasonView({
  snapshot,
  userId,
  matches,
  streamAction,
  streams,
  gamesOnRecord,
  championTeamId,
  showCheckins,
  rail,
  inhouseTile = true,
  picksOnCard = false,
}: {
  snapshot: SeasonSnapshot;
  userId?: string;
  matches: Match[];
  streamAction?: string;
  streams: readonly MatchStream[];
  gamesOnRecord: number;
  championTeamId: string | null;
  showCheckins: boolean;
  /** Home's own sections that end the second column (League news). */
  rail?: ReactNode;
  /**
   * The Inhouse side-game tile. Off while the queue line leads the page
   * (`inhouseQueueLeadsHome`), so it shows once.
   */
  inhouseTile?: boolean;
  /**
   * The hero's "Waiting on you" card counts this viewer's picks, so the
   * Pick'em tile doesn't count them again.
   */
  picksOnCard?: boolean;
}) {
  const { season, teams } = snapshot;
  const playoffField = projectPlayoffField(teams, matches, season);
  const seasonPlanView = regularSeasonPlan(
    snapshot,
    matches,
    playoffField.bracketSize,
  );
  const standings = playoffField.standings;
  const teamName = new Map(teams.map((t) => [t.id, t.name]));
  const teamLogoUrl = new Map(teams.map((t) => [t.id, t.logoUrl]));
  const playoffRounds = playoffTotalRounds(matches);
  // Every series is judged against the table going into its week (or the
  // frozen seeds): one context for the Week card's chips and the week's upset.
  const upsets = upsetContext(
    teams.map((t) => t.id),
    matches,
    // A group bracket judges seeds by place in the group (A1 v B1 is level).
    teams,
  );
  const weekUpset = biggestUpset(matches, upsets);

  // One scenario report powers the standings clinch marks, the this-week
  // stakes chips, and the your-team one-liner — computed once.
  const report =
    season.status === "REGULAR_SEASON"
      ? seasonScenarioReport(
          playoffField.eligibleStandings,
          matches,
          playoffField.eligibleTeamIds.length,
          playoffField,
        )
      : null;

  const myTeam = userId
    ? teams.find((t) => t.members.some((m) => m.userId === userId))
    : undefined;
  // Each team's playoff outlook waits for the first final regular-season
  // series; before it every team would read "Playoff spot still open".
  const outlookShown = playoffOutlookShown(matches);
  // eslint-disable-next-line react-hooks/purity
  const seasonViewNow = Date.now();

  const playoffMatches = matches.filter(
    (m) => m.phase === "PLAYOFF" || m.phase === "FINAL",
  );
  // Seeds come from the frozen first-round pairings, not live standings —
  // a corrected regular result must not relabel (or blank) bracket seeds.
  const bracketSeeds = seedsFromFirstRound(playoffMatches);
  const bracketSeedNames = bracketSeedLabels(bracketSeeds, teams);
  const bracketRoundsView = buildBracketRounds(
    playoffMatches,
    teamName,
    bracketSeeds,
    (d) => fmtWhen(d) ?? "",
    teamLogoUrl,
    undefined,
    bracketSeedNames,
  );
  const showBracket =
    season.status === "PLAYOFFS" && bracketRoundsView.length > 0;
  // Breaks (season-breaks.ts): the plan's last round says how far ahead a
  // break can still delay something; in the playoffs, the bracket's.
  const seasonBreaks = parseBreakDates(season.breakDates);
  const playoffWeeks = playoffMatches.map((m) => m.week);
  const compact = resolveSeasonFormat(season, teams, true)?.doubleElimination?.compact;
  const lastPlannedRound = seasonPlanView
    ? Math.max(...seasonPlanView.plan.map((step) => step.toWeek))
    : playoffWeeks.length > 0
      ? Math.min(...playoffWeeks) + playoffRounds - 1 - Number(!!compact)
      : 0;

  // Chips on the Week card's finished rows. Judged from matches already here.
  const upsetById = new Map(
    matches.flatMap((m) => {
      const upset = m.status === "COMPLETED" ? seriesUpset(m, upsets) : null;
      return upset ? [[m.id, upset] as const] : [];
    }),
  );

  const slateIds = new Set(
    focusSlate(season.status, matches, seasonViewNow).slate.map((m) => m.id),
  );
  const openPickemIds = matches
    .filter((m) => predictionOpen(m))
    .map((m) => m.id);
  const pickemOpen = openPickemIds.length;
  // ONE viewer query feeds both the side-game hint's count and the This-week
  // pick controls (the slate's locked fixtures ride along so a LIVE card can
  // still say what the viewer called). Per-card lookups would be N queries on
  // the hottest page; signed-out viewers never reach this at all.
  const viewerPickIds = [...new Set([...openPickemIds, ...slateIds])];
  const viewerPicks =
    userId && viewerPickIds.length > 0
      ? await prisma.prediction.findMany({
          where: { userId, matchId: { in: viewerPickIds } },
          select: { matchId: true, pickedTeamId: true },
        })
      : [];
  const myPicks = new Map(viewerPicks.map((p) => [p.matchId, p.pickedTeamId]));
  const picksMade = openPickemIds.filter((id) => myPicks.has(id)).length;
  const fantasyLocked = season.fantasyLockedAt != null || gamesOnRecord > 0;
  const picksMissing = pickemOpen - picksMade;
  // Fantasy gets a tile while picks are open and, after the lock, only for
  // managers who entered: the menus' rule (site-nav.ts). The entry read is
  // request-cached; the layout already made it for the menus.
  const showFantasy = fantasyListed({
    phase: season.status,
    draftStatus: snapshot.draftStatus,
    fantasyLocked,
    fantasyEntered:
      userId && fantasyLocked
        ? await getViewerFantasyEntered(season.id, userId)
        : false,
  });

  // It only offers what is live: Pick'em while a fixture is open for picks,
  // Fantasy by the menus' rule, and Inhouse always (it runs any night). The
  // Leaders and Hero meta tiles are gone: they repeated the menus. The
  // Inhouse tile is the live queue line itself (who is queued, whether a
  // lobby is on); Home used to print a static Inhouse tile AND that strip
  // under it. auto-fit, because the count runs from one to three (none when
  // the queue line leads the page and nothing else is live).
  const sideGames =
    pickemOpen > 0 || showFantasy || inhouseTile ? (
      <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(14rem,100%),1fr))]">
        {pickemOpen > 0 ? (
          <SideGameLink
            href="/pickem"
            icon="🔮"
            title="Pick'em"
            hint={
              userId
                ? picksMissing > 0
                  ? picksOnCard
                    ? "Picks are open"
                    : `${picksMissing} pick${picksMissing === 1 ? "" : "s"} to make`
                  : "All picks in. See the oracle board"
                : `${pickemOpen} ${pickemOpen === 1 ? "match" : "matches"} open to call`
            }
          />
        ) : null}
        {showFantasy ? (
          <SideGameLink
            href="/fantasy"
            icon="🧙"
            title="Fantasy"
            hint={
              fantasyLocked ? "Rosters locked. See the standings" : "Build your five"
            }
          />
        ) : null}
        {inhouseTile ? (
          <Suspense
            fallback={
              <SideGameLink
                href="/inhouse"
                icon="⚔️"
                title="Inhouse"
                hint="Pick-up 5v5s, any night"
              />
            }
          >
            <InhouseStrip variant="tile" />
          </Suspense>
        ) : null}
      </div>
    ) : null;

  // The viewer's own team card, in the playoffs only: where the team stands
  // in the bracket. Mid-season there is none: the hero's "Where you stand"
  // (seasonHero) carries the team's place, record and the stakes of its next
  // series, every week, so the rail has nothing to repeat.
  // Shared with /teams and the team page. No status (no bracket yet, or a
  // title still under review) means no card: the hero's panel covers those.
  const myPlayoffStatus =
    season.status === "PLAYOFFS" && myTeam
      ? (playoffStatuses([myTeam], matches, championTeamId, seasonViewNow).get(
          myTeam.id,
        ) ?? null)
      : null;
  const myPlayoffCard =
    myTeam && myPlayoffStatus ? (
      <PlayoffTeamCard
        team={{ id: myTeam.id, name: myTeam.name, logoUrl: myTeam.logoUrl }}
        status={myPlayoffStatus}
        seed={bracketSeedNames.get(myTeam.id) ?? null}
        teamName={teamName}
      />
    ) : null;
  const regularSeasonTableLink = (
    <Link href="/schedule#standings" className={textLink("text-sm")}>
      Regular-season table <LinkArrow />
    </Link>
  );

  const notices = (
    <>
      {/* The viewer's own last series, for a few days after it (renders
          nothing otherwise, hence the null fallback). */}
      {userId ? (
        <Suspense fallback={null}>
          <MyMatchNightCard
            userId={userId}
            matches={matches}
            teamName={teamName}
          />
        </Suspense>
      ) : null}
      {season.status === "REGULAR_SEASON" ? (
        <TiebreakerNotice
          report={report}
          projection={playoffField}
          teams={teams}
          regularComplete={regularSeasonStatus(matches).allComplete}
          hasTiebreakers={matches.some((m) => m.phase === "TIEBREAKER")}
        />
      ) : null}

      {/* The week before a break: which night is off and when play resumes. */}
      {seasonBreaks.length > 0 ? (
        <BreakNotice
          firstMatchNight={season.firstMatchNight}
          breaks={seasonBreaks}
          kickoffs={matches.flatMap((m) =>
            m.status === "SCHEDULED" && m.scheduledAt ? [m.scheduledAt] : [],
          )}
          lastRound={lastPlannedRound}
          tiebreakerRound={seasonPlanView?.plan.find((step) => step.kind === "TIEBREAKER")?.fromWeek}
          nowMs={seasonViewNow}
        />
      ) : null}

    </>
  );

  // This week's games lead in every phase; in the playoffs that is the round
  // in progress, with its check-ins, and the bracket follows.
  const boardAt = nextNightOpensAt(matches, seasonViewNow);
  const slate = (
    <>
      {/* A page left open turns into the match-night board on time. */}
      {boardAt ? <NightRefresh atMs={boardAt} nowMs={seasonViewNow} /> : null}
      <Suspense fallback={slateIds.size > 0 ? <CardSkeleton rows={3} /> : null}>
        <ThisWeek
          season={season}
          matches={matches}
          streamAction={streamAction}
          streams={streams}
          teams={teams}
          teamName={teamName}
          teamLogoUrl={teamLogoUrl}
          table={season.status === "REGULAR_SEASON" ? standings : undefined}
          report={outlookShown ? report : null}
          showCheckins={showCheckins}
          myPicks={userId ? myPicks : null}
          pickemPlayable={
            season.isActive &&
            postAuctionWorkOpen(season.status, snapshot.draftStatus)
          }
          viewerTeamId={myTeam?.id}
          upsets={upsetById}
        />
      </Suspense>
    </>
  );

  const tableOrBracket = showBracket ? (
    // overflow-hidden on the CARD: Bracket's root is `overflow-x-auto` over
    // a `min-w-max` row, and Chrome propagates that inner width into the
    // page scroll area through the card (CLAUDE.md's SeasonGrid rule). All
    // four <Bracket> call sites were missing it.
    <Card className="overflow-hidden">
      <CardHeader
        headingLevel={2}
        prominent
        title="Playoff bracket"
        action={
          // The regular-season table decides nothing once the bracket is
          // drawn, so Home links it on Schedule instead of printing it.
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {regularSeasonTableLink}
            <Link
              href="/schedule#playoff-bracket"
              className={textLink("text-sm")}
            >
              Full bracket <LinkArrow />
            </Link>
          </div>
        }
      />
      <CardBody className="p-0 pt-4">
        <Bracket rounds={bracketRoundsView} championTeamId={championTeamId} />
      </CardBody>
    </Card>
  ) : season.status === "PLAYOFFS" ? (
    <Card>
      <CardHeader headingLevel={2} prominent title="Playoff bracket" />
      <CardBody>
        <EmptyState
          title="Waiting for the bracket"
          description="The league is in Playoffs, but the first-round fixtures haven't been drawn yet. The regular-season table decides the seeds."
          action={
            <div className="flex flex-wrap justify-center gap-x-4 gap-y-2">
              {regularSeasonTableLink}
              <Link
                href="/schedule#playoff-bracket"
                className={textLink("text-sm")}
              >
                Playoff schedule <LinkArrow />
              </Link>
            </div>
          }
        />
      </CardBody>
    </Card>
  ) : (
    <MiniStandings
      sections={standingsSections(playoffField)}
      teamName={teamName}
      teamLogoUrl={teamLogoUrl}
      withdrawnIds={new Set(teams.filter((t) => t.withdrawn).map((t) => t.id))}
      unresolvedIds={publicDeadHeatTeamIds(playoffField, matches)}
      viewerTeamId={myTeam?.id}
    />
  );

  return (
    <div className="min-w-0 space-y-5 max-lg:[&_:is(#this-week,#standings)]:scroll-mt-32" data-dashboard>
      {notices}
      {season.status === "REGULAR_SEASON" ? (
        // The week and the table answer the same visit, side by side.
        <div className="grid min-w-0 grid-cols-1 items-start gap-5 min-[1160px]:grid-cols-[minmax(0,2fr)_minmax(18rem,1fr)]">
          <div className="min-w-0">{slate}</div>
          {/* The side games end the short column instead of adding a row. */}
          <div className="min-w-0 space-y-5">
            {tableOrBracket}
            {sideGames}
          </div>
        </div>
      ) : (
        <>
          {slate}
          {tableOrBracket}
        </>
      )}
      {myPlayoffCard}
      {season.status === "REGULAR_SEASON" ? null : sideGames}
      {/* The two short cards share a row at one height. The news is taller, so
          it has its own row: beside them it left an empty column. */}
      <div className="grid gap-5 empty:hidden [grid-template-columns:repeat(auto-fit,minmax(min(23rem,100%),1fr))]">
        <SiteResult>
          {weekUpset ? (
            <WeekHighlights
              label={matchRoundLabel(weekUpset.match, playoffRounds)}
              match={weekUpset.match}
              upset={weekUpset.upset}
              teamName={teamName}
              teamLogoUrl={teamLogoUrl}
            />
          ) : null}
          <Suspense fallback={null}>
            <WeeklyHonorsLine
              seasonId={season.id}
              teams={teams}
              teamName={teamName}
              teamLogoUrl={teamLogoUrl}
            />
          </Suspense>
        </SiteResult>
      </div>
      {rail}
    </div>
  );
}

/**
 * The latest weekly honors as one open line: "Week 4 honors · Player of the
 * Week: X (best game 12/2/18 on Tiny) · Team of the Week: Y". Only official
 * honors (the same readiness rows Discord and /leaders use); until a week has
 * them it renders nothing, and /leaders explains a week still in progress or
 * waiting on box scores.
 */
async function WeeklyHonorsLine({
  seasonId,
  teams,
  teamName,
  teamLogoUrl,
}: {
  seasonId: string;
  teams: SeasonSnapshot["teams"];
  teamName: Map<string, string>;
  teamLogoUrl: Map<string, string | null>;
}) {
  const latest = (await getSeasonHonorReadiness(seasonId, undefined, { settle: true })).find(
    (row) => row.state === HONOR_WEEK_STATE.READY && row.games.length > 0,
  );
  if (!latest) return null;
  const teamOf = new Map(
    teams.flatMap((t) => t.members.map((m) => [m.userId, t.id] as const)),
  );
  const honors = weeklyHonors(latest.games, teamOf, latest.unrecordedWins);
  const potw = honors.player
    ? await prisma.user.findUnique({
        where: { id: honors.player.userId },
        select: { id: true, name: true, avatar: true },
      })
    : null;
  if (!potw && !honors.team) return null;
  const best = potw ? honorBestGame(latest.games, potw.id) : null;
  const bestHero = best
    ? (heroById(best.heroId)?.name ?? `Hero #${best.heroId}`)
    : null;

  return (
    <section
      aria-labelledby="home-weekly-honors"
      className="flex min-w-0 flex-col rounded-[var(--radius)] border border-line bg-surface text-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-line-soft px-4 py-3">
        <h2 id="home-weekly-honors" className="text-lg font-semibold">
          Week {latest.week} honors
        </h2>
        {/* The week's whole story (results, honors, the table, what's next). */}
        <span className="flex flex-wrap gap-x-4 gap-y-2">
          <Link
            href={weekWrapPath(seasonId, latest.week)}
            className={textLink("text-sm")}
          >
            Week {latest.week} wrap <LinkArrow />
          </Link>
          <Link href="/leaders#weekly-honors" className={textLink("text-sm")}>
            All honors <LinkArrow />
          </Link>
        </span>
      </div>
      <div className="grid flex-1 items-center gap-x-6 gap-y-4 p-4 [grid-template-columns:repeat(auto-fit,minmax(min(15rem,100%),1fr))]">
        {potw ? (
          <div className="flex min-w-0 items-center gap-3">
            <Avatar name={potw.name} src={potw.avatar} size={48} className="shrink-0 rounded-xl" />
            <div className="min-w-0 [overflow-wrap:anywhere]">
              <p className="text-xs text-accent">Player of the Week</p>
              <PlayerLink userId={potw.id} className="text-base font-semibold">
                {potw.name}
              </PlayerLink>
              {best ? (
                <p className="text-xs text-muted">
                  Best game {best.kills}/{best.deaths}/{best.assists} on {bestHero}
                </p>
              ) : null}
            </div>
          </div>
        ) : null}
        {honors.team ? (
          <div className="flex min-w-0 items-center gap-3">
            <TeamCrest
              name={teamName.get(honors.team.teamId) ?? "?"}
              seed={honors.team.teamId}
              logoUrl={teamLogoUrl.get(honors.team.teamId)}
              size={48}
            />
            <div className="min-w-0 [overflow-wrap:anywhere]">
              <p className="text-xs text-accent">Team of the Week</p>
              <Link
                href={`/teams/${honors.team.teamId}`}
                className={cn(TAP_SAFE, "text-base font-semibold hover:text-info")}
              >
                {teamName.get(honors.team.teamId) ?? "?"}
              </Link>
            </div>
          </div>
        ) : null}
      </div>
    </section>
  );
}

/**
 * The viewer's own team in the playoffs, as one row: its logo and seed, where
 * it stands in the bracket in the words /teams and the team page use
 * ("Semifinal vs X", "Out in the quarterfinal (lost 1–2 to Y)"), and the way
 * to its page. Not regular-season rank and points, which decide nothing any
 * more.
 */
function PlayoffTeamCard({
  team,
  status,
  seed,
  teamName,
}: {
  team: { id: string; name: string; logoUrl?: string | null };
  status: TeamPlayoffStatus;
  /** "3", or "A2" in a group-stage season (`bracketSeedLabels`). */
  seed: string | null;
  teamName: Map<string, string>;
}) {
  return (
    <section
      aria-labelledby="home-your-team"
      className="flex min-w-0 flex-wrap items-center gap-x-6 gap-y-3 rounded-[var(--radius)] border border-line border-l-2 border-l-accent bg-surface px-4 py-3"
    >
      <div className="flex min-w-0 flex-1 basis-60 items-center gap-3">
        <TeamCrest name={team.name} seed={team.id} logoUrl={team.logoUrl} size={44} />
        <div className="min-w-0">
          <h2 id="home-your-team" className="text-xs text-muted">Your team</h2>
          <p className="font-display text-xl font-semibold leading-tight [overflow-wrap:anywhere]">
            {team.name}
          </p>
        </div>
      </div>
      <div className="min-w-0 flex-1 basis-60">
        {seed != null ? (
          <p className="text-xs text-muted">
            Seed {/^\d+$/.test(seed) ? `#${seed}` : seed}
          </p>
        ) : null}
        <PlayoffStatusLine status={status} teamName={teamName} className="text-sm" />
      </div>
      <div className="flex flex-wrap gap-2">
        {status.kind === "playing" ? (
          <Link href={`/matches/${status.matchId}`} className={buttonClasses("accent", "sm")}>
            Match page <LinkArrow />
          </Link>
        ) : null}
        <Link href={`/teams/${team.id}`} className={buttonClasses("secondary", "sm")}>
          Team page <LinkArrow />
        </Link>
      </div>
    </section>
  );
}

function SideGameLink({
  href,
  icon,
  title,
  hint,
}: {
  href: string;
  icon: string;
  title: string;
  hint: string;
}) {
  return (
    <Link
      href={href}
      className="group flex min-w-0 items-center gap-3 rounded-[var(--radius)] border border-line bg-surface/60 px-4 py-3 transition-colors hover:border-muted/60"
    >
      <span aria-hidden className="text-xl">
        {icon}
      </span>
      <span className="min-w-0">
        <span className="block text-sm font-medium group-hover:text-info">
          {title}
        </span>
        <span className="block text-xs text-muted">{hint}</span>
      </span>
    </Link>
  );
}
