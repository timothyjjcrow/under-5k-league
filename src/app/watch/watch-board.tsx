"use client";

import { useRef, useState, useSyncExternalStore } from "react";
import Link from "@/components/app-link";
import { CopyPostLink } from "@/components/copy-post-link";
import { TwitchFrame, usePlayerWidth } from "@/components/stream-player";
import { Avatar, Badge, Button, buttonClasses, Card, LinkArrow, PlayerLink, SectionTitle, TeamCrest, textLink } from "@/components/ui";
import type { CastListing } from "@/lib/cast-planning";
import type { StreamMatch } from "@/lib/match-stream";
import type { TvFixture, TvGuide } from "@/lib/tv-guide";
import { channelGroups, MAX_SCREENS, playingScreens, screenId, tune, type Screen, type TvStream } from "@/lib/tv-selection";
import { Fixtures, Standings } from "./guide";

const HIDE = "league.tv.hideScores";
function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  return () => window.removeEventListener("storage", onChange);
}
function scoresHidden() {
  try { return localStorage.getItem(HIDE) === "1"; } catch { return false; }
}
function useSpoilers() {
  // Withhold the initial score until this browser's preference is known.
  const saved = useSyncExternalStore(subscribe, scoresHidden, () => true);
  const [override, setOverride] = useState<boolean | null>(null);
  const hidden = override ?? saved;
  function toggle() {
    try {
      localStorage.setItem(HIDE, hidden ? "0" : "1");
      window.dispatchEvent(new Event("storage"));
    } catch { setOverride(!hidden); }
  }
  return { hidden, toggle };
}

function Versus({ match, hidden }: { match: StreamMatch; hidden: boolean }) {
  return hidden ? <span className="text-muted">vs</span> : (
    <span data-tv-score className="whitespace-nowrap font-bold tabular-nums text-accent">{match.homeScore} – {match.awayScore}</span>
  );
}

function TwitchLink({ stream, compact }: { stream: TvStream; compact: boolean }) {
  return (
    <a href={stream.url} target="_blank" rel="noreferrer" aria-label={`Open @${stream.login} on Twitch`}
      className={compact ? textLink("inline-flex min-h-10 items-center gap-1 text-sm") : buttonClasses("primary", "sm")}>
      {compact ? "Twitch" : "Watch on Twitch"} <LinkArrow out />
    </a>
  );
}

function Spotlight({ stream, fixture, hidden, fits, watch }: {
  stream: TvStream; fixture?: TvFixture; hidden: boolean; fits: boolean; watch: () => void;
}) {
  const { match } = stream;
  return (
    <Card className="flex min-h-72 flex-col items-center justify-center gap-6 overflow-hidden bg-gradient-to-br from-surface-2 via-bg to-surface p-4 text-center sm:p-8">
      <div className="flex items-center gap-2 text-xs text-muted">
        <Badge tone="danger">Live</Badge>
        {match ? <>{fixture && `${fixture.round} · `}Best of {match.bestOf}</> : "Player stream · Dota 2"}
      </div>
      {match ? (
        <div className="grid w-full grid-cols-[1fr_auto_1fr] items-center gap-3 font-display text-xl font-bold sm:text-3xl">
          <div className="flex min-w-0 flex-col items-center gap-3 [overflow-wrap:anywhere]">
            <TeamCrest name={match.home} seed={fixture?.home.id ?? match.home} logoUrl={fixture?.home.logoUrl} size={78} />
            {match.home}
          </div>
          <Versus match={match} hidden={hidden} />
          <div className="flex min-w-0 flex-col items-center gap-3 [overflow-wrap:anywhere]">
            <TeamCrest name={match.away} seed={fixture?.away.id ?? match.away} logoUrl={fixture?.away.logoUrl} size={78} />
            {match.away}
          </div>
        </div>
      ) : (
        <div className="flex w-full flex-col items-center gap-4">
          <span aria-hidden className="inline-flex rounded-full border border-danger/50 p-1 ring-4 ring-danger/10">
            <Avatar name={stream.name} src={stream.avatarUrl} size={80} className="text-2xl" />
          </span>
          <PlayerLink userId={stream.userId} className="max-w-full font-display text-2xl font-bold [overflow-wrap:anywhere] sm:text-3xl">
            {stream.name}
          </PlayerLink>
        </div>
      )}
      <div className="max-w-full space-y-2">
        <p className="text-sm text-muted [overflow-wrap:anywhere]">{match ? `${stream.name} · ${stream.label}` : `@${stream.login}`}</p>
        {fits ? (
          <Button variant="danger" onClick={watch}>▶ Watch live</Button>
        ) : (
          <a className={buttonClasses("danger")} target="_blank" rel="noreferrer" href={stream.url}>Watch on Twitch <LinkArrow out /></a>
        )}
      </div>
    </Card>
  );
}

export function WatchBoard({ streams, guide, requested, matchHref, shareHref, plans, follows }: {
  follows?: Record<string, React.ReactNode>;
  plans: Record<string, CastListing>;
  streams: TvStream[]; guide: TvGuide; requested?: string; matchHref?: string; shareHref?: string;
}) {
  const { hidden, toggle } = useSpoilers();
  const [screens, setScreens] = useState<Screen[]>([]);
  // Each screen has a one-pixel border on both sides.
  const { ref, fits } = usePlayerWidth(2);
  const stage = useRef<HTMLDivElement>(null);
  const active = playingScreens(screens, streams);
  if (active.length !== screens.length) {
    setScreens(active.map(({ id, src }) => ({ id, src })));
  }
  const groups = channelGroups(streams, requested);
  const first = groups[0]?.[0];
  const liveIds = new Set(streams.flatMap((s) => s.match ? [s.match.id] : []));
  const multi = active.length > 1;
  const showStandings = !hidden && !!guide.groups.length;
  function watch(stream: TvStream, add = false) {
    if (!fits) return;
    const host = window.location.hostname;
    setScreens((previous) => tune(previous, stream, host, add));
    if (stage.current && stage.current.getBoundingClientRect().top < 0) {
      stage.current.scrollIntoView({ block: "start" });
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-1 flex-wrap items-center justify-between gap-2">
          <SectionTitle aside={first ? `${streams.length} channel${streams.length === 1 ? "" : "s"}` : undefined}>
            {first ? "Now live" : "No live streams"}
          </SectionTitle>
          <Button variant="secondary" size="sm" aria-pressed={hidden} onClick={toggle}>
            {hidden ? "Show scores" : "Hide scores"}
          </Button>
        </div>
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          {shareHref && <Link className={buttonClasses(matchHref ? "secondary" : "primary", "sm")} href={shareHref}>Share my stream</Link>}
          {matchHref && <Link className={buttonClasses("primary", "sm")} href={matchHref}>Stream a match</Link>}
        </div>
      </div>
      {hidden && <p className="text-sm text-muted">Scores and standings are hidden here. The broadcast may still show results.</p>}
      {requested && !streams.some((s) => s.login === requested) && (
        <p role="status" className="text-sm text-muted">That channel isn’t listed here right now.</p>
      )}
      <div ref={stage} className="scroll-mt-24">
        <div ref={ref} className="min-w-0">
          {first ? (
            <div className={multi ? "space-y-5" : "grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]"}>
              <div className="min-w-0 space-y-4">
                {fits && active.length ? (
                  <div className={multi ? "grid gap-4 lg:grid-cols-2" : ""}>
                    {active.map(({ id, stream, src }) => (
                      <Card key={id} className="min-w-0 overflow-hidden">
                        <div className="relative aspect-video min-h-[300px] w-full bg-black">
                          <TwitchFrame src={src} title={stream.match
                            ? `Twitch stream by ${stream.name} · ${stream.match.home} vs ${stream.match.away}`
                            : `Dota 2 player stream by ${stream.name}`} />
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-sm">
                          <div className="min-w-0 [overflow-wrap:anywhere]">
                            <p className="font-semibold">{stream.match
                              ? <>{stream.match.home} <Versus match={stream.match} hidden={hidden} /> {stream.match.away}</>
                              : <PlayerLink userId={stream.userId}>{stream.name}</PlayerLink>}</p>
                            <p className="text-muted">@{stream.login} · {stream.label}</p>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <CopyPostLink path={`/watch?channel=${encodeURIComponent(stream.login)}`} title={stream.name} />
                            <Button variant="secondary" size="sm" aria-label={`Remove @${stream.login}`}
                              onClick={() => setScreens(screens.filter((s) => s.id !== id))}>Close</Button>
                          </div>
                        </div>
                      </Card>
                    ))}
                  </div>
                ) : (
                  <Spotlight stream={first} fixture={guide.fixtures.find((f) => f.id === first.match?.id)}
                    fits={fits} hidden={hidden} watch={() => watch(first)} />
                )}
                {fits && active.length > 0 && streams.length > 1 && (
                  <p className="text-sm text-muted">
                    {multi ? `Multiview · ${active.length} of ${MAX_SCREENS} screens. Extra streams start muted. Use each player’s volume control.` :
                      "Choose Add to watch up to four streams together."}
                  </p>
                )}
              </div>
              <section className="min-w-0 space-y-3" aria-label="Live channels">
                <div className={multi ? "grid items-start gap-3 md:grid-cols-2 xl:grid-cols-3" : "space-y-3"}>
                  {groups.map((members) => {
                    const { match } = members[0];
                    return (
                      <Card key={match ? "match/" + match.id : "players"} className="divide-y divide-line-soft overflow-hidden">
                        <h3 className="bg-surface-2 px-4 text-sm font-semibold">
                          {match ? (
                            <Link className="flex min-h-11 items-center justify-between gap-2 py-2 hover:text-accent [overflow-wrap:anywhere]"
                              href={`/matches/${match.id}#streams`}>
                              <span>{match.home} <Versus match={match} hidden={hidden} /> {match.away}</span>
                              <span className="shrink-0 text-xs text-muted">Bo{match.bestOf} <LinkArrow /></span>
                            </Link>
                          ) : (
                            <span className="flex min-h-11 items-center">Player streams</span>
                          )}
                        </h3>
                        {members.map((stream) => {
                          const playing = active.some((s) => s.id === screenId(stream));
                          return (
                            <div key={stream.login} data-tv-channel={stream.login}
                              className={`space-y-1 px-4 py-2 ${playing && fits ? "bg-accent/5" : ""}`}>
                              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                                {stream.match ? (
                                  <span className="min-w-0 font-semibold [overflow-wrap:anywhere]">{stream.name}</span>
                                ) : (
                                  <PlayerLink userId={stream.userId} className="my-0 inline-flex max-w-full items-center gap-2 py-0 font-semibold">
                                    <span aria-hidden className="shrink-0"><Avatar name={stream.name} src={stream.avatarUrl} size={26} /></span>
                                    <span className="min-w-0 [overflow-wrap:anywhere]">{stream.name}</span>
                                  </PlayerLink>
                                )}
                                <Badge>{stream.label}</Badge>
                              </div>
                              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                                <span className="text-xs text-muted [overflow-wrap:anywhere]">@{stream.login}</span>
                                <div className="flex flex-wrap items-center gap-2">
                                  <TwitchLink stream={stream} compact={fits} />
                                  {follows && Object.hasOwn(follows, stream.login) && follows[stream.login]}
                                  {fits && playing && !multi && <span className="text-xs font-semibold text-accent">Watching</span>}
                                  {fits && (!playing || multi) && (
                                    <Button size="sm" variant="secondary" aria-label={`Watch @${stream.login}`} onClick={() => watch(stream)}>
                                      {playing ? "Solo" : "Watch"}
                                    </Button>
                                  )}
                                  {fits && !playing && active.length > 0 && active.length < MAX_SCREENS && (
                                    <Button variant="accent" size="sm" aria-label={`Add @${stream.login} to multiview`} onClick={() => watch(stream, true)}>+ Add</Button>
                                  )}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </Card>
                    );
                  })}
                </div>
              </section>
            </div>
          ) : (
            <Card className="space-y-3 px-5 py-6">
              <p className="text-sm">
                {shareHref ? (
                  <>
                    Streaming pubs? Choose <strong>Share my stream</strong>, connect Twitch and select <strong>Show on TV</strong>.
                    {" "}Casting a league match? Select it on the schedule from one hour before kickoff.
                  </>
                ) : "Check the schedule for upcoming matches."}
              </p>
              <div className="flex flex-wrap gap-x-5 text-sm">
                <Link className={textLink("inline-flex min-h-11 items-center")} href="/schedule">View schedule <LinkArrow /></Link>
              </div>
            </Card>
          )}
        </div>
      </div>
      <div className={showStandings ? "grid items-start gap-6 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]" : ""}>
        <Fixtures plans={plans} fixtures={guide.fixtures.filter((f) => !liveIds.has(f.id))} />
        {showStandings && <Standings groups={guide.groups} rootingHref={guide.rootingHref} />}
      </div>
    </div>
  );
}
