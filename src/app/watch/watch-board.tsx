"use client";

import { useRef, useState, useSyncExternalStore } from "react";
import Link from "@/components/app-link";
import { CopyPostLink } from "@/components/copy-post-link";
import { TwitchFrame, usePlayerWidth } from "@/components/stream-player";
import { Badge, Button, buttonClasses, Card, LinkArrow, SectionTitle, TeamCrest, textLink } from "@/components/ui";
import type { CastListing } from "@/lib/cast-planning";
import type { StreamMatch } from "@/lib/match-stream";
import type { TvFixture, TvGuide } from "@/lib/tv-guide";
import {
  channelGroups, MAX_SCREENS, multiviewPath, playingScreens, replaceScreen, screenId, sharedView, tune,
  type Screen, type TvStream,
} from "@/lib/tv-selection";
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
        {fixture?.round} · Best of {match.bestOf}
      </div>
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
      <div className="space-y-2">
        <p className="text-sm text-muted [overflow-wrap:anywhere]">{stream.name} · {stream.label}</p>
        {fits ? (
          <Button variant="danger" onClick={watch}>▶ Watch live</Button>
        ) : (
          <a className={buttonClasses("danger")} target="_blank" rel="noreferrer" href={stream.url}>Watch on Twitch <LinkArrow out /></a>
        )}
      </div>
    </Card>
  );
}

export function WatchBoard({ streams, guide, requested, view, enabled, shareHref, plans, follows, signedIn }: {
  signedIn: boolean;
  follows?: Record<string, React.ReactNode>;
  view?: string | string[];
  plans: Record<string, CastListing>;
  streams: TvStream[]; guide: TvGuide; requested?: string; enabled: boolean; shareHref?: string;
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
  const shared = sharedView(view, streams);
  const groups = channelGroups(streams, shared[0]?.login ?? requested);
  const first = groups[0]?.[0];
  const liveIds = new Set(streams.map((s) => s.match.id));
  const multi = active.length > 1;
  const available = multi ? streams.filter(s => !active.some(screen => screen.id === screenId(s))) : [];
  const shareView = multi ? multiviewPath(active) : null;
  const showStandings = !hidden && !!guide.groups.length;
  function watch(stream: TvStream | TvStream[], add = false) {
    if (!fits) return;
    const host = window.location.hostname;
    setScreens((previous) => Array.isArray(stream)
      ? stream.reduce<Screen[]>((screens, s) => tune(screens, s, host, true), [])
      : tune(previous, stream, host, add));
    if (stage.current && stage.current.getBoundingClientRect().top < 0) {
      stage.current.scrollIntoView({ block: "start" });
    }
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <SectionTitle aside={first ? `${streams.length} channel${streams.length === 1 ? "" : "s"}` : undefined}>
          {first ? "Now live" : "No live streams"}
        </SectionTitle>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" size="sm" aria-pressed={hidden} onClick={toggle}>
            {hidden ? "Show scores" : "Hide scores"}
          </Button>
          {shareHref && <Link className={buttonClasses("primary", "sm")} href={shareHref}>Stream a match</Link>}
        </div>
      </div>
      {hidden && <p className="text-sm text-muted">Scores and standings are hidden here. The broadcast may still show results.</p>}
      {requested && !streams.some((s) => s.login === requested) && (
        <p role="status" className="text-sm text-muted">That channel isn’t covering a match right now.</p>
      )}
      <div ref={stage} className="scroll-mt-24">
        {view && (!fits || !active.length) && (
          <Card className="mb-4 flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
            <div className="min-w-0 [overflow-wrap:anywhere]">
              <h3 className="font-semibold">Shared multiview</h3>
              {!shared.length ? <p role="status">None of the shared streams are still covering those matches.</p> : (
                <>
                  {fits ? <p className="text-muted">{shared.map((s) => "@" + s.login).join(" · ")}</p> : (
                    <div className="flex flex-wrap gap-x-4">
                      {shared.map((s) => <a key={s.login} href={s.url} target="_blank" rel="noreferrer"
                        className={textLink("inline-flex min-h-11 items-center gap-1")}>@{s.login} on Twitch <LinkArrow out /></a>)}
                    </div>
                  )}
                  {Array.isArray(view) && shared.length < view.length && <p role="status">Some streams are no longer available.</p>}
                </>
              )}
            </div>
            {fits && shared.length > 0 && (
              <Button size="sm" onClick={() => watch(shared)}>
                {shared.length === 1 ? "Watch remaining stream" : `Watch ${shared.length} streams together`}
              </Button>
            )}
          </Card>
        )}
        <div ref={ref} className="min-w-0">
          {first ? (
            <div className={multi ? "space-y-5" : "grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]"}>
              <div className="min-w-0 space-y-4">
                {fits && active.length ? (
                  <div className={multi ? "grid gap-4 lg:grid-cols-2" : ""}>
                    {active.map(({ id, stream, src }) => (
                      <Card key={id} className="min-w-0 overflow-hidden">
                        <div className="relative aspect-video min-h-[300px] w-full bg-black">
                          <TwitchFrame src={src} title={`Twitch stream by ${stream.name} · ${stream.match.home} vs ${stream.match.away}`} />
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-sm">
                          <div className="min-w-0 [overflow-wrap:anywhere]">
                            <p className="font-semibold">{stream.match.home} <Versus match={stream.match} hidden={hidden} /> {stream.match.away}</p>
                            <p className="text-muted">@{stream.login} · {stream.label}</p>
                          </div>
                          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
                            {available.length > 0 && (
                              <select aria-label={`Replace @${stream.login}`} value=""
                                className="h-11 w-44 max-w-full rounded-lg border border-line bg-surface-2 px-2 text-base sm:text-sm"
                                onChange={event => {
                                  const next = available.find(s => screenId(s) === event.target.value);
                                  if (next) setScreens(current => replaceScreen(current, id, next, window.location.hostname));
                                }}>
                                <option disabled value="">Change channel</option>
                                {available.map(s => (
                                  <option key={screenId(s)} value={screenId(s)}>
                                    @{s.login} · {s.label} · {s.match.home} vs {s.match.away}
                                  </option>
                                ))}
                              </select>
                            )}
                            <CopyPostLink path={`/watch?channel=${encodeURIComponent(stream.login)}`} title={stream.name} />
                            <Button variant="secondary" size="sm" aria-label={`Remove @${stream.login}`}
                              onClick={() => setScreens(screens.filter((s) => s.id !== id))}>Close</Button>
                          </div>
                        </div>
                      </Card>
                    ))}
                  </div>
                ) : (
                  <Spotlight stream={first} fixture={guide.fixtures.find((f) => f.id === first.match.id)}
                    fits={fits} hidden={hidden} watch={() => watch(first)} />
                )}
                {fits && active.length > 0 && streams.length > 1 && (
                  <div className="flex flex-wrap items-center justify-between gap-x-4 text-sm">
                    <p className="text-muted">
                      {multi ? `Multiview · ${active.length} of ${MAX_SCREENS} screens. Added and replacement streams start muted. Use each player’s volume control.` :
                        "Choose Add to watch up to four streams together."}
                    </p>
                    {shareView && (
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="shrink-0 font-semibold">Share multiview</span>
                        <CopyPostLink key={shareView} path={shareView} title="Multiview" />
                      </div>
                    )}
                  </div>
                )}
              </div>
              <section className="min-w-0 space-y-3" aria-label="Live channels">
                <div className={multi ? "grid items-start gap-3 md:grid-cols-2 xl:grid-cols-3" : "space-y-3"}>
                  {groups.map((members) => {
                    const { match } = members[0];
                    return (
                      <Card key={match.id} className="divide-y divide-line-soft overflow-hidden">
                        <h3 className="bg-surface-2 px-4">
                          <Link className="flex min-h-11 items-center justify-between gap-2 py-2 text-sm font-semibold hover:text-accent [overflow-wrap:anywhere]"
                            href={`/matches/${match.id}#streams`}>
                            <span>{match.home} <Versus match={match} hidden={hidden} /> {match.away}</span>
                            <span className="shrink-0 text-xs text-muted">Bo{match.bestOf} <LinkArrow /></span>
                          </Link>
                        </h3>
                        {members.map((stream) => {
                          const playing = active.some((s) => s.id === screenId(stream));
                          return (
                            <div key={stream.login} data-tv-channel={stream.login}
                              className={`space-y-1 px-4 py-2 ${playing && fits ? "bg-accent/5" : ""}`}>
                              <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                                <span className="min-w-0 font-semibold [overflow-wrap:anywhere]">{stream.name}</span>
                                <Badge>{stream.label}</Badge>
                              </div>
                              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
                                <span className="text-xs text-muted [overflow-wrap:anywhere]">@{stream.login}</span>
                                <div className="flex flex-wrap items-center gap-2">
                                  <TwitchLink stream={stream} compact={fits} />
                                  {follows && Object.hasOwn(follows, stream.login) && follows[stream.login]}
                                  {fits && playing && !multi && <span className="text-xs font-semibold text-accent">Watching</span>}
                                  {fits && (!playing || multi) && (
                                    <Button size="sm" variant="secondary" aria-label={multi ? `Watch @${stream.login} alone` : `Watch @${stream.login}`}
                                      onClick={() => watch(stream)}>
                                      {multi ? "Watch alone" : "Watch"}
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
                {enabled ? "Live channels appear here automatically. To share your own, select a series on the schedule from one hour before kickoff and broadcast Dota 2 on Twitch." : "Check the schedule for upcoming matches."}
              </p>
              <div className="flex flex-wrap gap-x-5 text-sm">
                <Link className={textLink("inline-flex min-h-11 items-center")} href="/schedule">View schedule <LinkArrow /></Link>
                {enabled && <Link className={textLink("inline-flex min-h-11 items-center")} href="/me#profile-streaming">Twitch and live alerts <LinkArrow /></Link>}
              </div>
            </Card>
          )}
        </div>
      </div>
      <div className={showStandings ? "grid items-start gap-6 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]" : ""}>
        <Fixtures signedIn={signedIn} enabled={enabled} plans={plans} fixtures={guide.fixtures} liveIds={liveIds} />
        {showStandings && <Standings groups={guide.groups} rootingHref={guide.rootingHref} />}
      </div>
    </div>
  );
}
