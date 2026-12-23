import {
  streamKindLabel, type MatchStream, type MatchStreams, type StreamMatch,
} from "@/lib/match-stream";
import { LEAGUE_CONFIG } from "@/lib/league-config";
import { signInHref } from "@/lib/sign-in";
import { groupBroadcasts, tvAngleRank, tvPath } from "@/lib/tv-discovery";
import { MAX_SCREENS, multiviewPath, screenId } from "@/lib/tv-selection";
import { SpoilerGuard, SpoilerToggle } from "./tv-spoilers";
import { twitchChannelUrl } from "@/lib/twitch";
import { StreamButton } from "./stream-button";
import Link from "./app-link";
import { WatchLink } from "./watch-link";
import { MatchStreamPlayer } from "./stream-player";
import { SectionLink } from "./section-nav";
import { Avatar, Badge, Card, LinkArrow, buttonClasses, textLink } from "./ui";

export function streamPath({ match, login }: MatchStream) {
  return `/matches/${match.id}?stream=${encodeURIComponent(login)}#streams`;
}

function MultiviewLink({ channels }: { channels: MatchStream[] }) {
  if (channels.length < 2) return null;
  const { match } = channels[0];
  const screens = channels.slice(0, MAX_SCREENS).map(channel => ({ id: screenId(channel) }));
  return (
    <WatchLink href={multiviewPath(screens)} className={buttonClasses("secondary", "sm", "min-h-11 sm:min-h-9")}>
      Watch {screens.length === 2 ? "both" : screens.length} angles
      <span className="sr-only"> of {match.home} vs {match.away} on TV</span>
      <LinkArrow />
    </WatchLink>
  );
}

function Score({ match }: { match: StreamMatch }) {
  return (
    <span className="font-semibold [overflow-wrap:anywhere]">
      {match.home}{" "}
      <SpoilerGuard fallback={<span className="font-normal text-muted">vs</span>}>
        <span className="whitespace-nowrap text-accent tabular-nums">
          {match.homeScore} – {match.awayScore}
        </span>
      </SpoilerGuard>{" "}
      {match.away}
      <span className="ml-2 whitespace-nowrap text-xs font-normal text-muted">Bo{match.bestOf}</span>
    </span>
  );
}

function SharingNote({ coverage }: { coverage: MatchStreams }) {
  const { mine, discord } = coverage;
  if (mine?.matchId) {
    const previous = coverage.choices.find(({ id }) => id === mine.matchId);
    return (
      <p className="text-xs leading-relaxed text-muted [overflow-wrap:anywhere]">
        {previous ? `You’ve selected ${previous.home} vs ${previous.away}. ` : null}
        Switching updates your listing without restarting Twitch.
      </p>
    );
  }
  return (
    <p className="text-xs leading-relaxed text-muted [overflow-wrap:anywhere]">
      {mine
        ? `Broadcast Dota 2 on Twitch as @${mine.login} and choose “Stream this match”. `
        : "Connect Twitch in Studio, then share this match. "}
      Once Twitch confirms you’re live, we’ll share your link for this series
      {discord ? " on the site and in Discord’s #live." : " on the site."}
    </p>
  );
}

function ShareStatus({ mine }: { mine: NonNullable<MatchStreams["mine"]> }) {
  return (
    <p role="status" className="text-xs leading-relaxed text-muted [overflow-wrap:anywhere]">
      {mine.state === "live"
        ? mine.shareDota
          ? `Sharing @${mine.login} here. Stopping returns your Dota 2 stream to Player streams on TV.`
          : `Sharing @${mine.login} here. Stopping removes the listing and leaves Twitch running.`
        : mine.state === "category"
          ? `Change @${mine.login}’s Twitch category to Dota 2 to appear here.`
          : `Waiting for Twitch to confirm @${mine.login} is live in Dota 2. Start your broadcast as usual.`}
    </p>
  );
}

/** The streamer can find and stop the current selection even while offline. */
export function MyMatchStream({ coverage }: { coverage: MatchStreams }) {
  const { mine, choices } = coverage;
  const current = choices.find(({ id }) => id === mine?.matchId);
  if (!mine || !current) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0 flex-1 basis-56">
        <Link href={`/matches/${current.id}#streams`} className={textLink("text-sm [overflow-wrap:anywhere]")}>
          {current.home} vs {current.away}
        </Link>
        <ShareStatus mine={mine} />
      </div>
      <StreamButton mine={mine} matchId={current.id} />
    </div>
  );
}

/** Home and Schedule show verified broadcasts. Schedule can also hand off
 * any open series to Studio, including those inside a closed week. */
export function StreamDirectory({
  coverage,
  schedule = false,
  signedIn,
}: {
  coverage: MatchStreams;
  schedule?: boolean;
  signedIn: boolean;
}) {
  const { streams, mine, choices } = coverage;
  // Keep pubs out of the fixture list. Home gives them one compact row
  // after the league broadcasts, with the full directory a click away.
  const players = schedule ? [] : coverage.players;
  const canChoose = signedIn && choices.length > 0;
  if (!streams.length && !players.length && !(schedule && canChoose)) return null;
  return (
    <Card id="streams" className="scroll-mt-24 divide-y divide-line-soft">
      {streams.length || players.length ? (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2">
          <h2 className="flex items-center gap-2 text-sm font-semibold">
            <Badge tone="danger">Live</Badge>
            <Link href="/watch" className={textLink("text-sm")}>
              {LEAGUE_CONFIG.name} TV <LinkArrow />
            </Link>
          </h2>
          {streams.length > 0 && <SpoilerToggle />}
          {!schedule && canChoose && streams.length ? (
            <Link href="/watch/studio" className={textLink("text-sm")}>
              {mine?.matchId ? "Manage my stream" : "Stream a match"} <LinkArrow />
            </Link>
          ) : !schedule && players.length ? (
            <Link href={signedIn ? "/watch/studio" : signInHref("/watch/studio")} className={textLink("my-0 inline-flex min-h-9 items-center gap-1 text-sm")}>
              Share <span className="sr-only sm:not-sr-only">my stream</span><LinkArrow />
            </Link>
          ) : null}
        </div>
      ) : null}
      {groupBroadcasts(streams).map(([lead, ...angles]) => (
        <section key={lead.match.id} data-live-series={lead.match.id}
          className="flex min-w-0 flex-wrap items-center gap-x-4 bg-linear-to-r from-danger/5 to-transparent px-4 py-1">
          <WatchLink href={tvPath(lead.match.id, lead.login)}
            className="group flex min-w-0 flex-1 basis-96 flex-wrap items-center gap-x-4 gap-y-2 rounded-lg py-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
            <div className="min-w-0 flex-1 basis-48 [overflow-wrap:anywhere]">
              <h3 className="text-base"><Score match={lead.match} /></h3>
              <span className="mt-1 flex min-w-0 items-center gap-2 text-sm">
                <span aria-hidden className="shrink-0">
                  <Avatar userId={lead.userId} name={lead.name} src={lead.avatarUrl} size={24} />
                </span>
                <span>{lead.name} <span className="text-muted">· {streamKindLabel(lead.kind)}</span></span>
              </span>
            </div>
            <span className="inline-flex min-h-10 items-center gap-1.5 rounded-lg bg-danger/15 px-3 text-sm font-semibold text-danger-soft group-hover:bg-danger/25">
              <span aria-hidden>▶</span> Watch live
            </span>
          </WatchLink>
          <Link href={streamPath(lead)} className={textLink("my-0 inline-flex min-h-11 items-center gap-1 text-sm")}>
            Match page<span className="sr-only"> for {lead.match.home} vs {lead.match.away}</span><LinkArrow />
          </Link>
          {angles.length > 0 && (
            <div className="flex min-w-0 basis-full flex-wrap items-center gap-x-2 gap-y-1 border-t border-line-soft py-2 text-xs">
              <MultiviewLink channels={[lead, ...angles]} />
              <span className="text-muted">Other angles</span>
              {angles.map(angle => (
                <WatchLink key={angle.login} href={tvPath(angle.match.id, angle.login)}
                  className="inline-flex min-h-11 min-w-0 items-center rounded-lg border border-line bg-surface px-2 font-medium text-info hover:bg-surface-2 [overflow-wrap:anywhere]">
                  {angle.name} · {streamKindLabel(angle.kind)}
                </WatchLink>
              ))}
            </div>
          )}
        </section>
      ))}
      {players.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 px-4 py-1">
          <h3 className="text-xs font-medium text-muted">Player streams · Dota 2</h3>
          {players.slice(0, 3).map(({ login, name, avatarUrl, userId }) => (
            <WatchLink key={login} href={tvPath(null, login)}
              className="group inline-flex min-h-11 min-w-0 max-w-full items-center gap-2 text-sm font-semibold hover:text-info"
              aria-label={`Watch ${name} on TV`}>
              <span aria-hidden className="shrink-0"><Avatar userId={userId} name={name} src={avatarUrl} size={26} /></span>
              <span className="max-w-40 truncate">{name}</span>
              <span className="text-xs text-danger-soft" aria-hidden>▶</span>
            </WatchLink>
          ))}
          {players.length > 3 && (
            <Link href="/watch" className={textLink("inline-flex min-h-11 items-center text-sm")}>
              +{players.length - 3} more <LinkArrow />
            </Link>
          )}
        </div>
      )}
      {schedule && canChoose && (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2">
          <Link href="/watch/studio" className={buttonClasses("secondary", "sm", "min-h-11 sm:min-h-9")}>
            Stream or cast <LinkArrow />
          </Link>
          <div className="flex min-w-0 flex-wrap items-center gap-x-4 text-sm">
            <span className="text-xs text-muted">Open for sharing</span>
            {choices.map(match => (
              <Link key={match.id} data-stream-choice={match.id}
                className={textLink("inline-flex min-h-11 items-center [overflow-wrap:anywhere]")}
                href={"/watch/studio?match=" + encodeURIComponent(match.id)}>
                {match.home} vs {match.away} <LinkArrow />
              </Link>
            ))}
          </div>
        </div>
      )}
    </Card>
  );
}

/** Only the server's verified list can supply a channel. A stale deep link
 * may point to a caster who has switched to a different match. */
export function MatchStreamPanel({
  coverage,
  matchId,
  requested,
  signedIn,
}: {
  coverage: MatchStreams;
  matchId: string;
  requested?: string | null;
  signedIn: boolean;
}) {
  const { mine, choices, streams } = coverage;
  const match = choices.find(({ id }) => id === matchId);
  const preferred = streams.find(({ login }) => login === requested);
  const rank = (stream: MatchStream) => stream === preferred ? 0 : tvAngleRank(stream.kind);
  const channels = streams.filter((s) => s.match.id === matchId).sort((a, b) => rank(a) - rank(b));
  const current = mine?.matchId === matchId;
  if (!match && !channels.length && !requested) return null;
  return (
    <Card id="streams" className="scroll-mt-24 divide-y divide-line-soft">
      {requested && preferred?.match.id !== matchId ? (
        <p role="status" className="px-4 py-3 text-sm text-muted">
          {preferred ? (
            <WatchLink href={tvPath(preferred.match.id, preferred.login)} className={textLink()}>
              {preferred.name} switched to {preferred.match.home} vs {preferred.match.away}. {streamKindLabel(preferred.kind)} · Watch live <LinkArrow />
            </WatchLink>
          ) : "That channel is no longer streaming this match."}
        </p>
      ) : null}
      {channels.length ? (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
            <h2 className="flex flex-wrap items-center gap-2 text-sm font-semibold">
              <Badge tone="danger">Live</Badge>
              <Score match={channels[0].match} />
            </h2>
            <MultiviewLink channels={channels} />
            <SpoilerToggle />
          </div>
          <MatchStreamPlayer
            matchLabel={`${channels[0].match.home} vs ${channels[0].match.away}`}
            channels={channels.map(({ login, name, kind, userId }) => ({
              login, name, userId, url: twitchChannelUrl(login), label: streamKindLabel(kind),
              tvHref: tvPath(matchId, login),
            }))}
          />
        </>
      ) : null}
      {match ? (
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
          {signedIn ? (
            <>
              <div className="min-w-0 flex-1 basis-60">
                <p className="text-sm font-semibold">{current ? "Your Twitch stream" : "Covering this match?"}</p>
                {current && mine ? <ShareStatus mine={mine} /> : <SharingNote coverage={coverage} />}
              </div>
              <div className="flex flex-wrap items-center gap-3">
                {current ? (
                  <SectionLink id="match-overlay" className={textLink("text-sm")}>OBS overlay</SectionLink>
                ) : null}
                {mine && (
                  <Link href={"/watch/studio?match=" + encodeURIComponent(matchId)} className={textLink("text-sm")}>
                    {current ? "Manage in Studio" : "Stream or cast"}
                  </Link>
                )}
                <StreamButton mine={mine} matchId={matchId} plannedKind={match.plannedKind} />
              </div>
            </>
          ) : (
            <Link href={signInHref(`/watch/studio?match=${encodeURIComponent(matchId)}`)} className={textLink("text-sm")}>
              Sign in to stream this match on Twitch <LinkArrow />
            </Link>
          )}
        </div>
      ) : null}
    </Card>
  );
}
