"use client";

import { useEffect, useEffectEvent, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { takeWatchRequest, WATCH_REQUEST } from "@/components/watch-link";
import { ViewerActions } from "@/components/viewer-actions";
import Link from "@/components/app-link";
import { Countdown } from "@/components/countdown";
import { LocalTime } from "@/components/local-time";
import { usePlayerWidth } from "@/components/stream-player";
import { useTvPlayer } from "@/components/tv-player";
import { SiteSpoilerToggle, SpoilerToggle, useSpoilers } from "@/components/tv-spoilers";
import { countTvEvent } from "@/lib/tv-events";
import { Button, Card, LinkArrow, buttonClasses, textLink } from "@/components/ui";
import type { CastListing } from "@/lib/cast-planning";
import { signInHref } from "@/lib/sign-in";
import { tvPath } from "@/lib/tv-discovery";
import type { TvGuide } from "@/lib/tv-guide";
import type { TvReplay } from "@/lib/tv-replay";
import { playingScreens, screenId, selectAngle, sharedView, type TvStream } from "@/lib/tv-selection";
import { ChannelGuide, getAngle } from "./channel-guide";
import { clipsPath, TvNav, upcomingPath } from "./tv-nav";
import { hasPrimary } from "@/lib/tv-plans";
import { Fixtures, Standings } from "./guide";
import { useGuideOrder } from "./guide-order";
import { InvitationDetails } from "./multiview";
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
function remember(selection: string) {
  try {
    sessionStorage.setItem(resumeKey, selection);
    window.dispatchEvent(new Event("tv-selection"));
  } catch { /* Session storage is optional. */ }
}

const link = textLink("inline-flex min-h-11 items-center gap-1 text-sm");
const quick = buttonClasses("secondary", "sm", "min-h-11");

function SpectatorSurvey() {
  const [status, setStatus] = useState<"open" | "pending" | "sent" | "error">("open");
  async function vote(answer: "easy" | "difficult" | "trouble") {
    setStatus("pending");
    setStatus(await countTvEvent(answer) ? "sent" : "error");
  }
  if (status === "sent") return <p role="status" className="text-sm text-muted">Thanks for the feedback.</p>;
  return (
    <details className="text-sm text-muted">
      <summary className="w-fit cursor-pointer py-3 hover:text-fg">How was your viewing experience?</summary>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={status === "pending"} className={quick} onClick={() => vote("easy")}>Easy to find a stream</button>
        <button type="button" disabled={status === "pending"} className={quick} onClick={() => vote("difficult")}>Hard to find a stream</button>
        <button type="button" disabled={status === "pending"} className={quick} onClick={() => vote("trouble")}>Playback problems</button>
        {status === "error" && <span role="status">Couldn’t send your answer. Try again.</span>}
      </div>
    </details>
  );
}

type Props = {
  streams: TvStream[];
  plans: Record<string, CastListing>;
  context: Record<string, SeriesContext>;
  guide: TvGuide;
  replay: TvReplay | null;
  follows: Record<string, ReactNode>;
  following: string[];
  requested?: string;
  match?: string | null;
  view?: string | string[];
  enabled: boolean;
  viewerId?: string;
  clip: string | null;
  form: ReactNode;
};

function OffAir({ id, guide, plans, hidden, viewerId }: {
  id: string; guide: TvGuide; plans: Props["plans"]; hidden: boolean; viewerId?: string;
}) {
  const fixture = guide.fixtures.find(f => f.id === id);
  return (
    <Card className="space-y-1 px-4 py-3 text-sm" data-tv-off-air>
      <h2 className="font-semibold" role="status">
        {fixture ? fixture.home.name + " vs " + fixture.away.name + " · " : ""}No live coverage for this series
      </h2>
      {fixture && plans[id] && (
        <ViewerActions listing={plans[id]} viewerId={viewerId} returnTo={upcomingPath + "&match=" + id + "#tv-plan-" + id} />
      )}
      <SeriesLinks id={id} hidden={hidden} />
    </Card>
  );
}

function subscribeHash(notify: () => void) {
  window.addEventListener("hashchange", notify);
  window.addEventListener("popstate", notify);
  return () => {
    window.removeEventListener("hashchange", notify);
    window.removeEventListener("popstate", notify);
  };
}

export function WatchBoard({ streams, context, requested, match, view, enabled,
  plans, guide, replay, follows, following, viewerId, form, clip }: Props) {
  const params = useSearchParams();
  const hash = useSyncExternalStore(subscribeHash, () => location.hash, () => "");
  const upcoming = params.get("tab") === "upcoming" || params.has("plans") || hash === "#tv-schedule" || hash.startsWith("#tv-plan-");
  function selectTab(showUpcoming: boolean) {
    if (showUpcoming === upcoming) return;
    // Both guides use the same loaded fixtures. Native history keeps back
    // navigation useful without another render or a fresh database read.
    const url = new URL(location.href);
    url.hash = "";
    url.searchParams.delete("plans");
    if (showUpcoming) url.searchParams.set("tab", "upcoming");
    else url.searchParams.delete("tab");
    history.pushState(null, "", url);
  }
  useEffect(() => {
    if (upcoming && hash === "#tv-schedule") document.getElementById("tv-schedule")?.scrollIntoView();
  }, [upcoming, hash]);
  const teamOrder = useGuideOrder(guide);
  const { hidden, sitewide } = useSpoilers();
  const visited = useRef(false);
  useEffect(() => {
    if (!visited.current) void countTvEvent("visit");
    visited.current = true;
  }, []);
  const player = useTvPlayer();
  const refresh = player?.refresh;
  useEffect(() => { refresh?.(streams); }, [refresh, streams]);
  const { ref, fits, measured } = usePlayerWidth();
  const active = playingScreens(player?.screens ?? [], streams);
  const last = useSyncExternalStore(subscribe, previous, () => null);
  // Only verified listing IDs go in this tab's history. The original
  // single-channel value is also a valid one-item list.
  const selection = active.map(s => s.id).join(",");
  useEffect(() => { if (selection) remember(selection); }, [selection]);
  const saved = !active.length && !view && match !== null ? sharedView(last?.split(","), streams) : [];
  const resume = saved.some(s => match ? s.match?.id === match : !requested || s.login === requested) ? saved : [];
  const liveIds = new Set(streams.flatMap(s => s.match ? [s.match.id] : []));
  const selected = active.flatMap(s => s.stream.match ?? [])
    .filter((m, index, list) => list.findIndex(item => item.id === m.id) === index);
  const previousStream = player?.ended;
  const ended = previousStream && !streams.some(s => screenId(s) === screenId(previousStream))
    ? previousStream : undefined;
  const endedMatch = ended?.match?.id;
  const alternate = endedMatch && selectAngle(streams.filter(s =>
    s.match?.id === endedMatch && !active.some(item => item.id === screenId(s))), "auto");
  const target = match ?? endedMatch;
  const invite = sharedView(view, streams);
  const unavailable = requested && !streams.some(s => s.login === requested && (match === undefined || s.match?.id === match));
  const showStandings = !hidden && !!guide.groups.length;
  const next = guide.fixtures.find(f => hasPrimary(plans[f.id]) && !liveIds.has(f.id));
  const clipMatch = clip ? streams.find(s => s.match?.id === clip)?.match : null;
  function watch(stream: TvStream | TvStream[], add = false) {
    if (!fits || !player) return;
    player.watch(stream, streams, add);
  }

  const search = params.toString();
  const openSelection = useEffectEvent(() => {
    if (!measured || !player || upcoming || !takeWatchRequest(search) || !fits) return;
    // Never load a different game or substitute another broadcaster when a
    // listing has ended between the click and the new guide arriving.
    if (view) {
      if (invite.length === params.getAll("view").length && invite.length) watch(invite);
      return;
    }
    if (match === null || (!match && !requested)) return;
    const eligible = streams.filter(s => s.match?.id === match && (!requested || s.login === requested));
    const selected = selectAngle(eligible, getAngle());
    if (selected) watch(selected);
  });
  useEffect(() => {
    openSelection();
    const open = () => openSelection();
    window.addEventListener(WATCH_REQUEST, open);
    return () => window.removeEventListener(WATCH_REQUEST, open);
  }, [measured, search, upcoming, streams]);

  return (
    <div className="min-w-0 space-y-3 [overflow-wrap:anywhere]">
      {/* Match the full-width player, even on a phone just over 400px. */}
      <div ref={ref} aria-hidden className="h-0 [margin-inline:calc(50%-50cqi)] !mb-0" />
      <TvNav current={upcoming ? upcomingPath : "/watch"} select={selectTab}>
        {/* One switch: this page's scores, or the way back while the whole
            site hides them. Hiding them everywhere is offered once the
            scores here are hidden. */}
        {sitewide ? <SiteSpoilerToggle /> : <SpoilerToggle />}
      </TvNav>
      {selected.length > 0 && !upcoming && (
        <div className="divide-y divide-line-soft rounded-xl border border-line-soft bg-surface px-4">
          {selected.map(m => (
            <div key={m.id} className="flex flex-wrap items-center justify-between gap-x-4 py-1 text-sm">
              <strong>{m.home} vs {m.away}</strong>
              <SeriesLinks id={m.id} submit hidden={hidden} />
            </div>
          ))}
        </div>
      )}
      {clip && clipMatch && !upcoming && (
        <Card id="tv-clip" className="scroll-mt-28 space-y-3 p-4 text-sm">
          <div className="flex flex-wrap items-center justify-between gap-x-2">
            <h2 className="font-semibold">Submit a clip · {clipMatch.home} vs {clipMatch.away}</h2>
            <Link href={tvPath(clip)} className={link} scroll={false}>Close form</Link>
          </div>
          {form || (viewerId ? <p>Clip submissions open when this series starts.</p> : (
            <Link className={link} href={signInHref(tvPath(clip) + "&clip=1#tv-clip")}>Sign in to submit a clip →</Link>
          ))}
        </Card>
      )}
      {hidden && (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-sm text-muted">
          <p className="min-w-0 flex-1 basis-64">{sitewide ? "League results are hidden across the site. Broadcasts, chat and clips may show results."
            : "Scores and standings are hidden here. Broadcasts, match pages and clips may show results."}</p>
          {!sitewide && <SiteSpoilerToggle />}
        </div>
      )}
      {upcoming ? (
        <Fixtures viewerId={viewerId} enabled={enabled} plans={plans} fixtures={guide.fixtures} liveIds={liveIds} teamOrder={teamOrder} />
      ) : <>
      {match === null && <p role="status">This series link is invalid. Choose a live game below.</p>}
      {ended && (
        <p role="status" className="text-sm text-muted">
          @{ended.login} is no longer sharing {ended.match ? ended.match.home + " vs " + ended.match.away : "this player stream"}.
          {alternate && (fits
            ? <button type="button" className={link + " mx-2"} onClick={() => watch(alternate, active.length > 0)}>
                Continue with @{alternate.login}
              </button>
            : <a href={alternate.url} target="_blank" rel="noreferrer" className={link + " mx-2"}>
                Continue on Twitch <LinkArrow out />
              </a>)}{" "}
          <button type="button" className={link} onClick={player?.dismissEnded}>Dismiss</button>
        </p>
      )}
      {target && !liveIds.has(target) && <OffAir id={target} guide={guide} plans={plans} hidden={hidden} viewerId={viewerId} />}
      {!ended && unavailable && (!match || liveIds.has(match)) && (
        <p role="status" className="text-sm text-muted">
          {match ? "That angle is unavailable. Another stream is covering the same series." : "That channel isn’t listed here right now."}
        </p>
      )}
      {view && (!active.length || invite.some(s => !active.some(item => item.id === screenId(s)))) && (
        <Card className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
          <div className="min-w-0">
            <h3 className="font-semibold">Shared multiview</h3>
            {!invite.length ? <p role="status">None of these streams are still available.</p> : (
              <>
                <InvitationDetails streams={invite} guide={guide} fits={fits} />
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
      {resume.length > 0 && (fits ? (
        <Button size="sm" variant="secondary" className="min-h-11"
          title={resume.map(s => "@" + s.login).join(" + ")} onClick={() => watch(resume)}>
          {resume.length === 1 ? "Resume @" + resume[0].login : "Resume multiview · " + resume.length + " streams"}
        </Button>
      ) : (
        <Card data-tv-handoff className="px-4 py-3 text-sm">
          <h3 className="font-semibold">Last watched</h3>
          <p className="text-muted">Your last selection is still live on Twitch.</p>
          <div className="flex flex-wrap gap-x-4">
            {resume.map(s => <a key={screenId(s)} href={s.url} className={link} target="_blank" rel="noreferrer">
              @{s.login} <LinkArrow out />
            </a>)}
          </div>
        </Card>
      ))}
      {streams.length ? (
        <ChannelGuide key={[match, requested].join("/")} {...{ streams, guide, teamOrder, context, hidden, fits, following, follows, watch }}
          match={match === undefined ? endedMatch : match} requested={invite[0]?.login ?? requested}
          playing={active.map(s => s.id)} />
      ) : (
        <>
        {/* Off air, TV opens on what to watch: the next planned stream, else
            the latest replay. */}
        <Card data-tv-next className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 px-4 py-4 sm:px-5">
          <div className="min-w-0 flex-1 basis-72 space-y-1">
          <p role="status" className="text-xs text-muted">No live streams right now</p>
          {next ? (
            <div className="space-y-1 text-sm">
              <p className="font-medium text-accent">Next planned broadcast</p>
              <h2 className="font-display text-xl font-semibold">{next.home.name} vs {next.away.name}</h2>
              <p className="text-muted">
                <LocalTime ts={Date.parse(next.scheduledAt)} variant="full"
                  initial={next.scheduledLabel} />
                <Countdown targetMs={Date.parse(next.scheduledAt)} eventLabel="Kickoff" passesAtTarget passedLabel="Kickoff time passed" />
                {" · "}{plans[next.id].casters.map(c => c.name + (c.backup ? " (backup)" : "")).join(", ")}
              </p>
              {target !== next.id && <ViewerActions listing={plans[next.id]} viewerId={viewerId}
                returnTo={upcomingPath + "&match=" + next.id + "#tv-plan-" + next.id} />}
            </div>
          ) : replay ? (
            <div className="space-y-1 text-sm">
              <p className="font-medium text-accent">Latest replay</p>
              <h2 className="font-display text-xl font-semibold">{replay.title}</h2>
              <p className="text-muted">Cast by {replay.caster}</p>
            </div>
          ) : (
            <>
              <h2 className="font-display text-xl font-semibold">Nothing planned yet</h2>
              <p className="max-w-2xl text-sm text-muted">
                {guide.fixtures.length > 0
                  ? "Pick a game below to ask for a stream, or catch up on past games."
                  : "Games appear here once they are on the schedule. Past games and clips stay open."}
              </p>
            </>
          )}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {replay && <Link className={next ? quick : buttonClasses("accent", "sm", "min-h-11")} href={replay.path}>
              {next ? <>Latest replay · {replay.title} <LinkArrow /></> : <>Watch the replay <LinkArrow /></>}
            </Link>}
            <Link className={link} href={clipsPath}>Browse clips →</Link>
          </div>
        </Card>
        {/* Nobody is live, so the page is about what plays next. */}
        {guide.fixtures.length > 0 && (
          <Fixtures viewerId={viewerId} enabled={enabled} plans={plans} fixtures={guide.fixtures} liveIds={liveIds} teamOrder={teamOrder} />
        )}
        </>
      )}
      </>}
      {showStandings && <details className="border-t border-line-soft">
        <summary className="w-fit cursor-pointer py-3 text-sm font-semibold">League standings</summary>
        <Standings groups={guide.groups} rootingHref={guide.rootingHref} />
      </details>}
      <SpectatorSurvey />
    </div>
  );
}
