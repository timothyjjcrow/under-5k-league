"use client";

import { useEffect, useSyncExternalStore, type ReactNode } from "react";
import Link from "@/components/app-link";
import { LocalTime } from "@/components/local-time";
import { usePlayerWidth } from "@/components/stream-player";
import { useTvPlayer } from "@/components/tv-player";
import { SpoilerToggle, useSpoilers } from "@/components/tv-spoilers";
import { Button, Card, LinkArrow, buttonClasses, textLink } from "@/components/ui";
import type { CastListing } from "@/lib/cast-planning";
import { formatLeagueMatchTime } from "@/lib/match-time";
import { signInHref } from "@/lib/sign-in";
import { tvPath } from "@/lib/tv-discovery";
import type { TvGuide } from "@/lib/tv-guide";
import { playingScreens, screenId, sharedView, type TvStream } from "@/lib/tv-selection";
import { ChannelGuide } from "./channel-guide";
import { Fixtures, Standings } from "./guide";
import { SeriesLinks } from "./series-details";
import type { SeriesContext } from "./series-context";

const resumeKey = "league.tv.previous.v1";
function previous() {
  try { return sessionStorage.getItem(resumeKey); } catch { return null; }
}
function subscribe(onChange: () => void) {
  window.addEventListener("tv-selection", onChange);
  return () => window.removeEventListener("tv-selection", onChange);
}
function remember(stream: TvStream) {
  try {
    sessionStorage.setItem(resumeKey, screenId(stream));
    window.dispatchEvent(new Event("tv-selection"));
  } catch { /* Session storage is optional. */ }
}

const link = textLink("inline-flex min-h-11 items-center gap-1 text-sm");
const quick = buttonClasses("secondary", "sm", "min-h-11");
type Props = {
  streams: TvStream[];
  plans: Record<string, CastListing>;
  context: Record<string, SeriesContext>;
  guide: TvGuide;
  follows: Record<string, ReactNode>;
  following: string[];
  requested?: string;
  match?: string | null;
  view?: string | string[];
  enabled: boolean;
  signedIn: boolean;
  clip: string | null;
  form: ReactNode;
  shareHref?: string;
  matchHref?: string;
};

function OffAir({ id, guide, plans, hidden }: {
  id: string; guide: TvGuide; plans: Props["plans"]; hidden: boolean;
}) {
  const fixture = guide.fixtures.find(f => f.id === id);
  return (
    <Card className="space-y-1 px-4 py-3 text-sm" data-tv-off-air>
      <h2 className="font-semibold" role="status">
        {fixture ? fixture.home.name + " vs " + fixture.away.name + " · " : ""}No live coverage for this series
      </h2>
      {fixture && plans[id] && (
        <Link className={link} href={"/matches/" + id + "#cast-plans"}>Cast or follow →</Link>
      )}
      <SeriesLinks id={id} hidden={hidden} />
    </Card>
  );
}

export function WatchBoard({ streams, context, requested, match, view, enabled, matchHref, shareHref,
  plans, guide, follows, following, signedIn, form, clip }: Props) {
  const { hidden } = useSpoilers();
  const player = useTvPlayer();
  const refresh = player?.refresh;
  useEffect(() => { refresh?.(streams); }, [refresh, streams]);
  const { ref, fits } = usePlayerWidth(2);
  const active = playingScreens(player?.screens ?? [], streams);
  const last = useSyncExternalStore(subscribe, previous, () => null);
  const resume = !active.length && !requested && !view && match === undefined &&
    streams.find(s => screenId(s) === last);
  const liveIds = new Set(streams.flatMap(s => s.match ? [s.match.id] : []));
  const selected = active.flatMap(s => s.stream.match ?? [])
    .filter((m, index, list) => list.findIndex(item => item.id === m.id) === index);
  const previousStream = player?.ended;
  const ended = previousStream && !streams.some(s => screenId(s) === screenId(previousStream))
    ? previousStream : undefined;
  const endedMatch = ended?.match?.id;
  const target = match ?? endedMatch;
  const invite = sharedView(view, streams);
  const unavailable = requested && !streams.some(s => s.login === requested && (match === undefined || s.match?.id === match));
  const showStandings = !hidden && !!guide.groups.length;
  const next = guide.fixtures.find(f => plans[f.id]?.casters.length);
  const clipMatch = clip ? streams.find(s => s.match?.id === clip)?.match : null;
  function watch(stream: TvStream | TvStream[], add = false) {
    if (!fits || !player) return;
    if (!add) remember(Array.isArray(stream) ? stream[0] : stream);
    player.watch(stream, streams, add);
  }

  return (
    <div ref={ref} className="min-w-0 space-y-5 [overflow-wrap:anywhere]">
      {selected.length > 0 && (
        <div className="divide-y divide-line-soft rounded-xl border border-line-soft bg-surface px-4">
          {selected.map(m => (
            <div key={m.id} className="flex flex-wrap items-center justify-between gap-x-4 py-1 text-sm">
              <strong>{m.home} vs {m.away}</strong>
              <SeriesLinks id={m.id} submit hidden={hidden} />
            </div>
          ))}
        </div>
      )}
      {clip && clipMatch && (
        <Card id="tv-clip" className="scroll-mt-28 space-y-3 p-4 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-x-2">
            <h2 className="font-semibold">Submit a clip · {clipMatch.home} vs {clipMatch.away}</h2>
            <Link href={tvPath(clip)} className={link} scroll={false}>Close form</Link>
          </div>
          {form || (signedIn ? <p>Clip submissions open when this series starts.</p> : (
            <Link className={link} href={signInHref(tvPath(clip) + "&clip=1#tv-clip")}>Sign in to submit a clip →</Link>
          ))}
        </Card>
      )}
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <nav aria-label="TV guide" className="flex flex-wrap items-center gap-x-4">
          {!!guide.fixtures.length && <a href="#tv-schedule" className={link}>Schedule ↓</a>}
          <Link href="/watch/archive" className={link}>Archive</Link>
          <Link href="/highlights" className={link}>Highlights</Link>
          <Link href="/watch/casters" className={link}>Casters</Link>
        </nav>
        <div className="flex flex-wrap items-center gap-2">
          <SpoilerToggle />
          {shareHref && <Link className={quick} href={shareHref}>Share my stream</Link>}
          {matchHref && <Link className={buttonClasses("primary", "sm", "min-h-11")} href={matchHref}>Stream a match</Link>}
        </div>
      </div>
      {hidden && <p className="text-sm text-muted">Scores and standings are hidden here. Broadcasts, match pages and clips may show results.</p>}
      {match === null && <p role="status">This series link is invalid. Choose a live game below.</p>}
      {ended && (
        <p role="status" className="text-sm text-muted">
          @{ended.login} is no longer sharing {ended.match ? ended.match.home + " vs " + ended.match.away : "this player stream"}.
          {endedMatch && liveIds.has(endedMatch) && " Pick another angle of this series below."}{" "}
          <button type="button" className={link} onClick={player?.dismissEnded}>Dismiss</button>
        </p>
      )}
      {target && !liveIds.has(target) && <OffAir id={target} guide={guide} plans={plans} hidden={hidden} />}
      {!ended && unavailable && (!match || liveIds.has(match)) && (
        <p role="status" className="text-sm text-muted">
          {match ? "That angle is unavailable. Another stream is covering the same series." : "That channel isn’t listed here right now."}
        </p>
      )}
      {view && !active.length && (
        <Card className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
          <div className="min-w-0">
            <h3 className="font-semibold">Shared multiview</h3>
            {!invite.length ? <p role="status">None of these streams are still available.</p> : (
              <>
                {fits ? <p className="text-muted">{invite.map(s => "@" + s.login).join(" · ")}</p> : (
                  <div className="flex flex-wrap gap-x-4">
                    {invite.map(s => <a key={s.login} href={s.url} target="_blank" rel="noreferrer"
                      className={link}>@{s.login} on Twitch <LinkArrow out /></a>)}
                  </div>
                )}
                {Array.isArray(view) && invite.length < view.length && <p role="status">Some streams are no longer available.</p>}
              </>
            )}
          </div>
          {fits && invite.length > 0 && (
            <Button size="sm" onClick={() => watch(invite)}>
              {invite.length === 1 ? "Watch remaining stream" : "Watch " + invite.length + " streams together"}
            </Button>
          )}
        </Card>
      )}
      {resume && fits && (
        <Button size="sm" variant="secondary" className="min-h-11"
          onClick={() => watch(resume)}>Resume @{resume.login}</Button>
      )}
      {streams.length ? (
        <ChannelGuide {...{ streams, guide, context, hidden, fits, following, follows, watch }}
          match={match === undefined ? endedMatch : match} requested={invite[0]?.login ?? requested}
          playing={active.map(s => s.id)} />
      ) : (
        <Card className="space-y-3 bg-gradient-to-br from-surface-2 to-bg p-5">
          <h2 className="font-display text-2xl font-semibold">No live streams</h2>
          {next ? (
            <div className="space-y-1 text-sm">
              <p className="font-semibold">Next planned broadcast · {next.home.name} vs {next.away.name}</p>
              <p className="text-muted">
                <LocalTime ts={Date.parse(next.scheduledAt)} variant="full"
                  initial={formatLeagueMatchTime(new Date(next.scheduledAt), "full")} />
                {" · "}{plans[next.id].casters.map(c => c.name + (c.backup ? " (backup)" : "")).join(", ")}
              </p>
              <Link href={"/matches/" + next.id + "#cast-plans"} className={link}>Cast or follow →</Link>
            </div>
          ) : (
            <p className="max-w-2xl text-sm text-muted">
              {shareHref ? "League members run the broadcasts. Volunteer for a game or request coverage on the schedule. Playing pubs? Choose Share my stream to show your Dota 2 stream here."
                : "Check the schedule for upcoming games or catch up on recent highlights."}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-3">
            <Link className={quick} href="/schedule">View schedule <LinkArrow /></Link>
            <Link className={link} href="/highlights">Browse highlights →</Link>
          </div>
        </Card>
      )}
      <div className={showStandings ? "grid items-start gap-6 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]" : ""}>
        <Fixtures signedIn={signedIn} enabled={enabled} plans={plans} fixtures={guide.fixtures} liveIds={liveIds} />
        {showStandings && <Standings groups={guide.groups} rootingHref={guide.rootingHref} />}
      </div>
    </div>
  );
}
