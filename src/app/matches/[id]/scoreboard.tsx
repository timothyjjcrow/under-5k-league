import { Landscape } from "@/components/landscape/landscape";
import styles from "./scoreboard.module.css";
import Link from "@/components/app-link";
import {
  matchWatchWindow,
  streamEmbed,
  streamPlayerWindow,
} from "@/lib/broadcast";
import { prisma } from "@/lib/prisma";
import { getLeagueStream } from "@/lib/queries";
import { cn } from "@/lib/utils";
import { formatLeagueMatchTime } from "@/lib/match-time";
import { matchResultsOpen } from "@/lib/league-lifecycle";
import {
  lobbyHostShown,
  matchLobbyHosts,
  type LobbyHostCaptain,
} from "@/lib/match-hosting";
import { gameDuration, matchCalendar } from "./match-summary";
import { seriesStalled } from "@/lib/schedule";
import { calledItCount, pickemControlFor } from "@/lib/pickem";
import type { ChampionPresentation } from "@/lib/champion-presentation";
import { teamHueVar } from "@/lib/team-hues";
import { teamTint } from "@/lib/team-tint";
import {
  captainCardHref,
  captainCardsOpen,
  captainJumps,
} from "@/lib/match-captain-jumps";
import { KickoffCountdown } from "@/components/kickoff-countdown";
import { LocalTime } from "@/components/local-time";
import { PickemTray } from "@/components/pickem-pick-form";
import { StreamPlayer } from "@/components/stream-player";
import { WatchLink } from "@/components/watch-link";
import {
  Badge,
  Card,
  CardBody,
  LinkArrow,
  PlayerLink,
  TeamCrest,
  buttonClasses,
  textLink,
} from "@/components/ui";
import {
  loadDraftStatus,
  type MatchPageGame,
  type MatchPageMatch,
  type MatchViewer,
} from "./load";

/**
 * The page's visible title: both teams, the series score (or VS), the
 * round and state badges, the kickoff, a finished match's pick'em verdict,
 * the captain's jumps to their cards, and a chip per played game.
 */
export async function MatchScoreboard({
  match,
  games,
  viewer,
  roundLabel,
  championPresentation,
  resultPending,
  showCaptainTools,
  renderedAt,
}: {
  match: MatchPageMatch;
  games: MatchPageGame[];
  viewer: MatchViewer;
  /** matchRoundLabel of this fixture ("Week 3", "Semifinal"). */
  roundLabel: string;
  championPresentation: ChampionPresentation;
  /** Kickoff has passed and the series isn't complete. */
  resultPending: boolean;
  showCaptainTools: boolean;
  /** The page's request time, for the captain shortcuts' "match night". */
  renderedAt: number;
}) {
  // A finished match tells a signed-in picker how their pick'em call went,
  // so nobody has to go back to /pickem to find out.
  const pickemCalls =
    viewer && match.status === "COMPLETED"
      ? await prisma.prediction.findMany({
          where: { matchId: match.id },
          select: { matchId: true, userId: true, pickedTeamId: true },
        })
      : [];
  const myCall = pickemCalls.find((call) => call.userId === viewer?.id);
  const pickVerdict = myCall
    ? pickemControlFor(match, {
        signedIn: true,
        canPlay: false,
        pickedTeamId: myCall.pickedTeamId,
      })
    : null;
  // A captain's jumps to their cards, each gated like the card it lands on.
  // The draft status is the request-cached read those cards share.
  const captainLinks = showCaptainTools
    ? captainJumps({
        resultsOpen: matchResultsOpen(match.season.status, match.phase),
        seriesStarted: match.status === "LIVE" || games.length > 0,
        kickoffMs: match.scheduledAt?.getTime() ?? null,
        nowMs: renderedAt,
        ...captainCardsOpen(match, await loadDraftStatus(match)),
      })
    : [];
  const hasSeriesScore =
    match.status === "COMPLETED" ||
    match.status === "LIVE" ||
    games.length > 0 ||
    match.homeScore + match.awayScore > 0;
  // Everyone gets the ticking clock before kickoff, not only the two teams'
  // players (their check-in banner has its own chip). An archived season's
  // unplayed fixture never ticks.
  const kickoffAt =
    match.scheduledAt &&
    match.season.isActive &&
    !hasSeriesScore &&
    !resultPending
      ? match.scheduledAt.getTime()
      : null;
  const calendar =
    kickoffAt == null
      ? null
      : matchCalendar(
          match,
          roundLabel,
          match.homeTeam.name,
          match.awayTeam.name,
          match.season.name,
        );
  // The league stream on a playoff or final match still to be played:
  // where it will be streamed, then "Live now" and a player (broadcast.ts).
  const watch = matchWatchWindow(match, match.season.isActive);
  // The player outlives the link: it stays mounted once the series is
  // decided, so someone watching keeps the post-game (streamPlayerWindow).
  const playerWatch = streamPlayerWindow(match, match.season.isActive);
  const stream = playerWatch ? await getLeagueStream() : null;
  const embed = stream ? streamEmbed(stream) : null;
  // Who makes the Dota lobby, for everyone: players, standins and admins
  // need it as much as the two captains, whose How to host line sits at the
  // bottom of the page in Captain tools.
  const lobbyHosts = lobbyHostShown(match)
    ? matchLobbyHosts(match, viewer?.id ?? null)
    : null;

  return (
    <Card id="series-score" className="relative scroll-mt-24 rounded-t-none border-t-0">
      <CardBody className="p-0">
        <div
          className={cn(
            styles.stage,
            "landscape-band relative isolate overflow-hidden bg-surface",
          )}
        >
          <Landscape place="match" />
          {/* Each half washed faintly in its team's colour, clearing before the
            score in the middle. */}
          <div
            aria-hidden
            className="pointer-events-none absolute inset-y-0 left-0 w-1/2"
            {...teamTint(match.homeTeamId, "to right")}
          />
          <div
            aria-hidden
            className="pointer-events-none absolute inset-y-0 right-0 w-1/2"
            {...teamTint(match.awayTeamId, "to left")}
          />
          {/* Each side glows with its team's own color identity (home left, away right). */}
          <div
            aria-hidden
            className="pointer-events-none absolute -left-10 top-0 h-40 w-40 -translate-y-1/3 rounded-full blur-3xl"
            data-team-hue={match.homeTeamId}
            style={{
              backgroundColor: `hsl(${teamHueVar(match.homeTeamId)} 70% 50% / 0.24)`,
            }}
          />
          <div
            aria-hidden
            className="pointer-events-none absolute -right-10 bottom-0 h-40 w-40 translate-y-1/3 rounded-full blur-3xl"
            data-team-hue={match.awayTeamId}
            style={{
              backgroundColor: `hsl(${teamHueVar(match.awayTeamId)} 70% 50% / 0.24)`,
            }}
          />
          {/* The page's h1 names the fixture, like its tab title and link
              preview, so someone moving by headings knows which match this
              is. On screen the team names right below say the same. */}
          <h1 className="sr-only">
            {match.homeTeam.name} vs {match.awayTeam.name}
          </h1>
          <div className={styles.badges}>
            <Badge>{roundLabel}</Badge>
            <Badge>Bo{match.bestOf}</Badge>
            {match.status === "COMPLETED" ? (
              <>
                <Badge tone="success">Series complete</Badge>
                {match.phase === "FINAL" &&
                match.id === championPresentation.authoritativeFinalId &&
                match.winnerTeamId === championPresentation.championTeamId ? (
                  <Badge tone="accent">🏆 League champion crowned</Badge>
                ) : null}
                {!match.winnerTeamId ? <Badge tone="accent">Draw</Badge> : null}
                {match.forfeit ? (
                  <Badge
                    tone="accent"
                    title="This score includes an admin ruling (forfeit / default); its recorded score counts in the standings and game-diff tiebreak."
                  >
                    forfeit
                  </Badge>
                ) : null}
              </>
            ) : seriesStalled(match, renderedAt) ? (
              // Stopped partway, its kickoff past the result window: not live.
              <Badge tone="accent">Unfinished</Badge>
            ) : match.status === "LIVE" || games.length > 0 ? (
              <Badge tone="danger">LIVE</Badge>
            ) : resultPending ? (
              <Badge tone="accent">Awaiting result</Badge>
            ) : (
              <Badge tone="info">
                {match.scheduledAt ? "Upcoming" : "Time TBD"}
              </Badge>
            )}
          </div>
          <div className={styles.duel}>
            <TeamSide
              name={match.homeTeam.name}
              teamId={match.homeTeamId}
              logoUrl={match.homeTeam.logoUrl}
              win={match.winnerTeamId === match.homeTeamId}
            />
            <div
              className={cn(
                styles.center,
                "col-start-2 row-start-1 text-center",
                hasSeriesScore && styles.plate,
              )}
            >
              <div
                role="img"
                aria-label={
                  hasSeriesScore
                    ? `${match.homeTeam.name} ${match.homeScore}, ${match.awayTeam.name} ${match.awayScore}`
                    : "Series score not recorded"
                }
                className="flex items-center justify-center gap-2 font-display text-4xl font-bold tabular-nums tracking-tight sm:gap-4 sm:text-7xl"
              >
                {hasSeriesScore ? (
                  <>
                    <span
                      className={
                        match.winnerTeamId === match.homeTeamId
                          ? "text-accent"
                          : "text-fg"
                      }
                    >
                      {match.homeScore}
                    </span>
                    <span
                      aria-hidden
                      className="text-xl font-normal text-muted/75 sm:text-3xl"
                    >
                      –
                    </span>
                    <span
                      className={
                        match.winnerTeamId === match.awayTeamId
                          ? "text-accent"
                          : "text-fg"
                      }
                    >
                      {match.awayScore}
                    </span>
                  </>
                ) : (
                  <span className={styles.versus}>VS</span>
                )}
              </div>
              {hasSeriesScore && (
                <span className="mt-2 block text-xs font-medium uppercase tracking-[0.2em] text-muted">
                  series
                </span>
              )}
            </div>
            <TeamSide
              name={match.awayTeam.name}
              teamId={match.awayTeamId}
              logoUrl={match.awayTeam.logoUrl}
              win={match.winnerTeamId === match.awayTeamId}
            />
            {kickoffAt != null ? (
              <KickoffCountdown
                className={cn(
                  styles.clock,
                  "col-span-full sm:col-span-1 sm:col-start-2 sm:row-start-2",
                )}
                targetMs={kickoffAt}
                tone={match.phase === "FINAL" ? "final" : "default"}
                nowText={
                  match.phase === "FINAL"
                    ? "The grand final is on"
                    : "It's kickoff time"
                }
              />
            ) : null}
          </div>
        </div>
        <div className="relative flex flex-wrap items-center justify-center gap-x-4 gap-y-3 border-t border-line/60 px-3 py-4 text-center text-sm text-muted sm:px-6">
          <div className={lobbyHosts ? styles.details : undefined}>
            <div className={styles.when}>
              {match.scheduledAt ? (
                <LocalTime
                  ts={match.scheduledAt.getTime()}
                  className="font-medium text-fg"
                  variant="full"
                  initial={formatLeagueMatchTime(match.scheduledAt, "full")}
                />
              ) : (
                <span>Kickoff time TBD</span>
              )}
              {calendar ? (
                <a
                  href={calendar}
                  download="match.ics"
                  className={textLink(
                    "inline-flex min-h-9 items-center gap-1 text-sm",
                  )}
                  title="Download this kickoff as a one-time calendar event"
                >
                  <svg
                    aria-hidden
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    fill="none"
                    strokeWidth="1.75"
                    strokeLinecap="round"
                  >
                    <rect x="3" y="5" width="18" height="16" rx="3" />
                    <path d="M7 3v4m10-4v4M3 10h18m-9 3v5m-2.5-2.5h5" />
                  </svg>
                  Save match (.ics)
                </a>
              ) : null}
            </div>
            {lobbyHosts ? <LobbyHostLine {...lobbyHosts} /> : null}
          </div>
          {watch && stream ? <WatchLink stream={stream} watch={watch} /> : null}
          {pickVerdict ? (
            <PickemTray
              control={pickVerdict}
              matchId={match.id}
              roundLabel={roundLabel}
              home={{
                id: match.homeTeamId,
                name: match.homeTeam.name,
                logoUrl: match.homeTeam.logoUrl,
              }}
              away={{
                id: match.awayTeamId,
                name: match.awayTeam.name,
                logoUrl: match.awayTeam.logoUrl,
              }}
              locksAt={null}
              called={calledItCount(pickemCalls, match)}
            />
          ) : null}
          {captainLinks.length > 0 ? (
            // The captain's cards sit below the preview and every box
            // score, so the scoreboard says what the page can do: find a
            // standin, change the time, set up and report (captainJumps
            // orders them by the clock). Anything already waiting on the
            // captain gets its own line under the scoreboard.
            <nav
              aria-label="Captain shortcuts"
              className={cn(
                styles.shortcuts,
                "flex basis-full flex-wrap items-center justify-center gap-2",
              )}
            >
              {captainLinks.map((jump) => {
                const href = captainCardHref(match.id, jump.anchor, true);
                return href.startsWith("#") ? (
                  <a
                    key={jump.anchor}
                    href={href}
                    className={buttonClasses(jump.variant, "sm")}
                  >
                    {jump.label} <span aria-hidden>↓</span>
                  </a>
                ) : (
                  // Standins: every standin control is on the Standins page.
                  <Link
                    key={jump.anchor}
                    href={href}
                    className={buttonClasses(jump.variant, "sm")}
                  >
                    {jump.label} <LinkArrow />
                  </Link>
                );
              })}
            </nav>
          ) : null}
        </div>
      </CardBody>
      {playerWatch && stream && embed ? (
        <StreamPlayer
          embed={embed}
          platform={stream.platform}
          watch={playerWatch}
          matchLabel={`${match.homeTeam.name} vs ${match.awayTeam.name}`}
          className="border-t border-line"
        />
      ) : null}
      {games.length > 0 ? (
        <nav
          id="game-index"
          aria-label="Game box scores"
          className="relative flex scroll-mt-24 flex-wrap justify-center gap-2 border-t border-line bg-bg/30 px-3 py-3"
        >
          {games.map((game, index) => {
            const duration = gameDuration(game.durationSecs);
            const winner =
              game.winnerTeamId === match.homeTeamId
                ? match.homeTeam
                : game.winnerTeamId === match.awayTeamId
                  ? match.awayTeam
                  : null;
            return (
              <a
                key={game.id}
                href={`#game-${game.id}`}
                className="flex min-h-12 w-full min-w-0 items-center gap-2 rounded-lg border border-line bg-surface/80 px-2 py-2 text-sm transition-colors hover:border-muted hover:bg-surface-2 sm:w-auto sm:max-w-full sm:px-4"
              >
                <span className="shrink-0 font-semibold">Game {index + 1}</span>
                {winner ? (
                  <>
                    <TeamCrest
                      name={winner.name}
                      seed={winner.id}
                      logoUrl={winner.logoUrl}
                      size={20}
                    />
                    <span className="min-w-0 text-muted [overflow-wrap:anywhere]">
                      {winner.name} won
                    </span>
                  </>
                ) : (
                  <span className="text-muted">Box score</span>
                )}
                {duration ? (
                  <span className="ml-auto shrink-0 text-xs tabular-nums text-muted">
                    <span className="sr-only">Duration </span>
                    {duration}
                  </span>
                ) : null}
                <span aria-hidden className="shrink-0 text-info">
                  ↓
                </span>
              </a>
            );
          })}
        </nav>
      ) : null}
    </Card>
  );
}

/** The crest and the name each occupy a shared row across the two teams.
 * A long name never pulls the score away from the centre of the crests. */
function TeamSide({
  name,
  teamId,
  logoUrl,
  win,
}: {
  name: string;
  teamId: string;
  logoUrl: string | null;
  win: boolean;
}) {
  return (
    <Link
      href={`/teams/${teamId}`}
      className={cn(
        styles.team,
        "group relative min-w-0 rounded-xl text-center text-white",
      )}
    >
      <div
        className={cn(
          "w-full max-w-32 self-center sm:max-w-40 lg:max-w-52",
          styles.crest,
          win && styles.winner,
        )}
      >
        <TeamCrest
          name={name}
          seed={teamId}
          logoUrl={logoUrl}
          size={192}
          imageFit="cover"
          fluid
          className="aspect-square w-full rounded-xl"
        />
      </div>
      <span
        className={cn(
          styles.name,
          "font-display font-semibold group-hover:underline group-focus-visible:underline",
        )}
      >
        {name}
        {win && <span className={styles.victory}>Series winner</span>}
      </span>
    </Link>
  );
}

/**
 * "Lobby host: <home captain> (<team> captain) · Backup: <away captain>
 * (<team> captain)", aligned with the teams above. Each name links
 * to the captain's profile; the viewer's own name reads "you".
 */
function LobbyHostLine({
  host,
  backup,
}: {
  host: LobbyHostCaptain;
  backup: LobbyHostCaptain;
}) {
  return (
    <p data-lobby-host className={styles.hosts}>
      <span>
        <b>Lobby host:</b> <LobbyCaptain captain={host} />
      </span>
      <span className="sr-only">{" · "}</span>
      <span>
        <b>Backup:</b> <LobbyCaptain captain={backup} />
      </span>
    </p>
  );
}

function LobbyCaptain({ captain }: { captain: LobbyHostCaptain }) {
  return (
    <>
      {captain.isViewer ? (
        <b className="text-fg">you</b>
      ) : (
        <PlayerLink userId={captain.id} className="font-medium text-fg">
          {captain.name}
        </PlayerLink>
      )}{" "}
      <span className="block text-xs">({captain.teamName} captain)</span>
    </>
  );
}
