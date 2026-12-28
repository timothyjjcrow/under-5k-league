"use client";

import { useState, useSyncExternalStore, type ReactNode } from "react";
import { Avatar, Badge, Button, Card, LinkArrow, PlayerLink, TeamCrest, buttonClasses, textLink } from "@/components/ui";
import Link from "@/components/app-link";
import { CopyPostLink } from "@/components/copy-post-link";
import { FavoriteChannel, useFavoriteChannels } from "@/components/favorite-channel";
import { usePlayerPins } from "@/components/team-pins";
import { tvPath } from "@/lib/tv-discovery";
import type { TvGuide } from "@/lib/tv-guide";
import {
  MAX_SCREENS, liveGuide, matchesChannel, screenId, selectAngle, type Angle, type TvStream,
} from "@/lib/tv-selection";
import type { SeriesContext } from "./series-context";
import { SeriesDetails } from "./series-details";
import { TeamOrder, type GuideOrder } from "./guide-order";
import { PairedViews, seriesPresets } from "./multiview";

const preference = "league.tv.angle";
export function getAngle(): Angle {
  try {
    const stored = localStorage.getItem(preference);
    if (stored === "commentary" || stored === "pov" || stored === "spectator") return stored;
  } catch { /* Browsing without storage */ }
  return "auto";
}
function subscribe(onChange: () => void) {
  window.addEventListener("storage", onChange);
  return () => window.removeEventListener("storage", onChange);
}

type Props = {
  streams: TvStream[];
  guide: TvGuide;
  teamOrder: GuideOrder;
  context: Record<string, SeriesContext>;
  requested?: string;
  match?: string | null;
  fits: boolean;
  hidden: boolean;
  follows: Record<string, ReactNode>;
  following: string[];
  playing: string[];
  watch: (selected: TvStream | TvStream[], add?: boolean) => void;
};

const compact = "min-h-11 sm:min-h-9";
const jump = textLink("inline-flex min-h-11 items-center gap-1 text-sm");
const field = "min-h-11 min-w-0 max-w-full rounded-lg border border-line bg-surface-2 px-3 text-base sm:text-sm";

function Channel({ stream, preferred, fits, playing, watch, follows, following }: Pick<Props,
  "fits" | "playing" | "watch" | "follows" | "following"> & { stream: TvStream; preferred: boolean }) {
  const { login, userId, name, label, avatarUrl } = stream;
  const active = fits && playing.includes(screenId(stream));
  const solo = active && playing.length === 1;
  const identity = (
    <>
      <span aria-hidden="true" className="shrink-0"><Avatar name={name} src={avatarUrl ?? null} size={32} /></span>
      <span className="min-w-0 [overflow-wrap:anywhere]">
        <span className="block font-semibold">{name}</span>
        <span className="block text-xs font-normal text-muted">@{login}</span>
      </span>
    </>
  );
  return (
    <div id={"tv-channel-" + login} tabIndex={-1} data-tv-channel={login}
      className={"flex scroll-mt-28 flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 py-2 target:bg-accent/10 sm:px-4 " +
      (active ? "bg-accent/5" : "")}>
      <div className="flex min-w-0 flex-1 basis-56 flex-wrap items-center gap-2 text-sm">
        {userId && stream.match ? (
          <Link href={"/watch/casters/" + encodeURIComponent(userId)}
            className="inline-flex min-h-11 min-w-0 items-center gap-2 hover:text-accent">
            {identity}
          </Link>
        ) : userId ? (
          <PlayerLink userId={userId} className="my-0 inline-flex min-h-11 max-w-full items-center gap-2 py-0">
            {identity}
          </PlayerLink>
        ) : <span className="inline-flex min-h-11 min-w-0 items-center gap-2">{identity}</span>}
        <Badge tone={preferred ? "accent" : undefined}>{label}</Badge>
        {following.includes(login) && <span className="text-xs text-accent">★ Following</span>}
      </div>
      <div className="flex min-w-0 max-w-full flex-wrap items-center gap-x-3 gap-y-1">
        {userId && <FavoriteChannel login={login} userId={userId} />}
        <a href={stream.url} target="_blank" rel="noreferrer" aria-label={"Open @" + login + " on Twitch"}
          className={fits ? jump : buttonClasses("danger", "sm", compact)}>
          {fits ? "Twitch" : "Watch on Twitch"} <LinkArrow out />
        </a>
        {Object.hasOwn(follows, login) && follows[login]}
        {solo && <span className="text-sm font-semibold text-accent">Watching</span>}
        {fits && !solo && (
          <Button size="sm" variant={preferred && !playing.length ? "danger" : "secondary"} className={compact}
            aria-label={active ? "Watch @" + login + " alone" : "Watch @" + login} onClick={() => watch(stream)}>
            {active ? "Solo" : "Watch"}
          </Button>
        )}
        {fits && !active && playing.length > 0 && playing.length < MAX_SCREENS && (
          <Button variant="accent" size="sm" className={compact} aria-label={"Add @" + login + " to multiview"}
            onClick={() => watch(stream, true)}>+ Add</Button>
        )}
      </div>
    </div>
  );
}

export function ChannelGuide(props: Props) {
  const { streams, context, guide, teamOrder, requested, match: target, hidden, fits, following, watch, playing } = props;
  const saved = useSyncExternalStore<Angle>(subscribe, getAngle, () => "auto");
  const [temporary, override] = useState<Angle | null>(null);
  const angle = temporary ?? saved;
  const [query, search] = useState("");
  const [filter, choose] = useState("all");
  const favorites = useFavoriteChannels();
  const { pinned: playersPinned } = usePlayerPins(guide.seasonId ?? "");
  const savedPeople = new Set([...favorites, ...playersPinned]);
  const favorite = (stream: TvStream) => (!!stream.userId && savedPeople.has(stream.userId)) ||
    (!!stream.match && teamOrder.matches.has(stream.match.id));
  const matches = streams.filter(s => s.match);
  const players = streams.filter(s => !s.match);
  const series = new Set(matches.map(s => s.match!.id));
  const tabs = [
    { value: "all", label: "All live", rows: streams },
    { value: "match", label: "League", rows: matches },
    { value: "pubs", label: "Player streams", rows: players },
    { value: "favorites", label: "Favorites", rows: streams.filter(favorite) },
    { value: "following", label: "Following", rows: streams.filter(s => following.includes(s.login)) },
  ].filter(tab => tab.value === "all" || (tab.rows.length && tab.rows.length !== streams.length));
  const current = tabs.find(t => t.value === filter) ?? tabs[0];
  const visible = current.rows.filter(s => matchesChannel(s, query));
  // Sort before liveGuide so an explicit series or channel still wins.
  const priority = (s: TvStream) => teamOrder.enabled && s.match && teamOrder.matches.has(s.match.id) ? 0 :
    (s.userId && savedPeople.has(s.userId)) || following.includes(s.login) ? 1 : 2;
  visible.sort((a, b) => priority(a) - priority(b));
  const followed = visible.filter(s => following.includes(s.login));
  const { groups, spotlight } = liveGuide(visible, target, requested, angle);
  // Start with one preferred perspective per game or a player stream.
  // Each series card already offers all angles of the same game.
  const choices = groups.flatMap(group => group[0].match
    ? [selectAngle(group, angle, spotlight && group.includes(spotlight) ? requested : undefined) ?? group[0]]
    : group);
  const pair = choices.slice(0, 2);
  return (
    <section aria-label="Live channels" id="tv-live" className="min-w-0 scroll-mt-24 space-y-3">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <h2 className="flex items-center gap-2.5 font-display text-2xl font-semibold">
          <span aria-hidden className="size-2.5 rounded-full bg-danger ring-4 ring-danger/15" />
          Now live
        </h2>
        <p className="mr-auto flex flex-wrap items-center gap-x-2 text-sm text-muted">
          {!!matches.length && <span>{series.size} series · {matches.length} {matches.length === 1 ? "angle" : "angles"}</span>}
          {!!players.length && <span>{matches.length > 0 && "· "}{players.length} player {players.length === 1 ? "stream" : "streams"}</span>}
        </p>
        {fits && !playing.length && pair.length === 2 && (
          <Button variant="accent" size="sm" className={compact}
            title={pair.map(s => "@" + s.login).join(" + ")} onClick={() => watch(pair)}>
            <svg width="18" height="18" viewBox="0 0 20 20" aria-hidden fill="none" stroke="currentColor" strokeWidth="1.6">
              <rect x="1" y="3" width="18" height="14" rx="2" /><path d="M10 3v14" />
            </svg>
            {pair.every(s => s.match) ? "Watch two series" : "Watch two streams"}
          </Button>
        )}
        {playing.length > 0 && <a href="#tv-stage" className={jump}>Back to player ↑</a>}
      </div>
      {!fits && <p className="hidden text-sm text-muted max-[399px]:block">
        Rotate your phone to watch here or open a channel on Twitch.
      </p>}
      {(streams.length > 1 || query) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {tabs.length > 1 && (
            <div role="group" aria-label="Filter live channels" className="flex flex-wrap gap-1.5">
              {tabs.map(tab => (
                <Button key={tab.value} className={compact} variant={current === tab ? "selected" : "secondary"} size="sm"
                  aria-pressed={current === tab} onClick={() => choose(tab.value)}>{tab.label}</Button>
              ))}
            </div>
          )}
          <input type="search" aria-label="Search live channels" value={query} placeholder="Team, player or caster"
            className={field + " flex-1 basis-48 sm:max-w-72"} onChange={e => search(e.target.value)} />
          {series.size > 1 && <TeamOrder order={teamOrder} />}
          {matches.length > series.size && (
            <label className="inline-flex max-w-full flex-wrap items-center gap-x-2 text-sm text-muted">
              Preferred angle
              <select className={field + " text-fg"} aria-label="Preferred angle" value={angle} onChange={e => {
                const next = e.target.value as Angle;
                try {
                  localStorage.setItem(preference, next);
                  window.dispatchEvent(new Event("storage"));
                  override(null);
                } catch { override(next); }
              }}>
                <option value="auto">Auto</option>
                <option value="commentary">Commentary</option>
                <option value="spectator">Spectator</option>
                <option value="pov">Player POV</option>
              </select>
            </label>
          )}
        </div>
      )}
      {followed.length > 0 && current.value === "all" && (
        <nav aria-label="Followed broadcasters" className="flex flex-wrap items-center gap-x-4 rounded-xl border border-line-soft bg-surface px-3 text-sm">
          <strong className="inline-flex min-h-11 items-center">Followed broadcasters</strong>
          {followed.map(stream => (
            <a key={stream.login} className={jump} href={"#tv-channel-" + stream.login}>@{stream.login} ↓</a>
          ))}
        </nav>
      )}
      {!groups.length && (
        <p role="status" className="text-sm text-muted">
          No channels match.{" "}
          <button type="button" className={jump} onClick={() => { choose("all"); search(""); }}>Clear filters</button>
        </p>
      )}
      <div className={groups.length > 1 ? "grid min-w-0 items-start gap-4 xl:grid-cols-2" : "min-w-0"}>
        {groups.map(members => {
          const { match } = members[0];
          const fixture = guide.fixtures.find(f => f.id === match?.id);
          const choice = selectAngle(members, angle, target === undefined || target === match?.id ? requested : undefined);
          const focus = !!spotlight && members.includes(spotlight);
          const count = Math.min(members.length, MAX_SCREENS);
          const active = members.some(s => playing.includes(screenId(s)));
          const order = match && choice ? [choice, ...members.filter(m => m !== choice)] : members;
          const presets = match ? seriesPresets(order, context[match.id]) : [];
          return (
            <Card key={match ? "match/" + match.id : "players"} data-tv-series={match?.id}
              className={"min-w-0 divide-y divide-line-soft overflow-hidden " + (focus && target ? "border-accent/60" : "")}>
              {match ? (
                <div className="space-y-3 bg-[linear-gradient(115deg,rgba(38,155,142,0.16),transparent_45%,rgba(213,101,60,0.14))] p-3 sm:px-4">
                  <div className="flex flex-wrap items-center justify-between gap-x-3 text-xs text-muted">
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge tone="danger">Live</Badge>
                      {teamOrder.matches.has(match.id) && <span className="text-accent">★ Pinned</span>}
                      {fixture && <span>{fixture.round} · </span>}Best of {match.bestOf} · {members.length} {members.length === 1 ? "stream" : "streams"}
                    </div>
                    <CopyPostLink path={tvPath(match.id)} title={match.home + " vs " + match.away} />
                  </div>
                  <h3>
                    <Link href={"/matches/" + match.id + "#streams"}
                      className="grid min-w-0 grid-cols-[1fr_auto_1fr] items-center gap-2 text-center font-display text-xl font-semibold hover:text-accent">
                      <span className="flex min-w-0 flex-col items-center gap-2 [overflow-wrap:anywhere]">
                        <TeamCrest name={match.home} seed={fixture?.home.id ?? match.home} logoUrl={fixture?.home.logoUrl} size={60} />
                        {match.home}
                      </span>
                      {hidden ? <span className="text-sm text-muted">vs</span> : (
                        <span data-tv-score className="whitespace-nowrap text-2xl tabular-nums text-accent">{match.homeScore} – {match.awayScore}</span>
                      )}
                      <span className="flex min-w-0 flex-col items-center gap-2 [overflow-wrap:anywhere]">
                        <TeamCrest name={match.away} seed={fixture?.away.id ?? match.away} logoUrl={fixture?.away.logoUrl} size={60} />
                        {match.away}
                      </span>
                    </Link>
                  </h3>
                  {fits && !active && members.length > 1 && choice && (
                    <div className="flex flex-wrap justify-center gap-2">
                      <Button size="sm" className={compact + " min-w-0 max-w-full truncate"} variant="danger"
                        onClick={() => watch(choice)}>▶ Watch {choice.label}</Button>
                      <Button size="sm" className={compact} variant="secondary"
                        onClick={() => watch(order.slice(0, count))}>{count === 2 ? "Watch both" : "Watch " + count + " angles"}</Button>
                    </div>
                  )}
                  <PairedViews presets={presets} watch={watch} fits={fits && (active || count > 2)} playing={playing} />
                </div>
              ) : (
                <div className="space-y-1 bg-surface-2 px-4 py-3">
                  <h3 className="font-display text-xl font-semibold">Player streams</h3>
                  <p className="text-xs text-muted">League members playing Dota 2 outside a league broadcast.</p>
                </div>
              )}
              {order.map(stream => (
                <Channel key={screenId(stream)} stream={stream} preferred={stream === choice}
                  fits={fits} playing={playing} watch={watch} follows={props.follows} following={following} />
              ))}
              {match && fixture && context[match.id] && (
                <div className="p-3">
                  <SeriesDetails fixture={fixture} guide={guide} context={context[match.id]} hidden={hidden} />
                </div>
              )}
            </Card>
          );
        })}
      </div>
    </section>
  );
}
