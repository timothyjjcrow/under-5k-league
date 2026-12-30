"use client";

import { useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ShareScenario } from "@/components/share-scenario";
import Link from "@/components/app-link";
import { Avatar, Card, CardHeader, FormStrip, HeroIcon, LinkArrow, buttonClasses, textLink } from "@/components/ui";
import { careerProfilePath } from "@/lib/career-links";
import { heroById } from "@/lib/heroes";
import {
  comparePath, rivalPath,
  type RivalDetail, type RivalHero, type RivalIdentity, type RivalMeeting, type RivalRelation as Side, type RivalSide,
} from "@/lib/rivalries";
import { cn } from "@/lib/utils";

type Props = { player: RivalIdentity; detail: RivalDetail; seasonId: string | null; initialSide?: Side };
type Filter = { side?: Side; hero?: number; playoffs?: boolean };

const preview = 6;
const labels = { with: "As teammates", against: "As opponents" };
const games = (n: number) => n + (n === 1 ? " game" : " games");
const record = (wins: number, total: number) => wins + "W " + (total - wins) + "L";
const heroName = (id: number) => heroById(id)?.name ?? "Hero " + id;

/** Side selection is local to the browser. Share the current side even
 * after switching between teammates and opponents on a mixed pair. */
export function RivalShare({ playerId, seasonId, peerId, caption }: {
  playerId: string; seasonId: string | null; peerId: string; caption: string;
}) {
  const side = useSearchParams()?.get("side");
  const path = rivalPath(playerId, seasonId, peerId, side === "with" || side === "against" ? side : undefined);
  return <ShareScenario key={path} caption={caption} path={path} label="Copy player history" />;
}

function Hero({ id, kda }: { id: number; kda?: string }) {
  const hero = heroById(id);
  return (
    <span className="flex min-w-0 items-center gap-2">
      {hero && <span aria-hidden><HeroIcon hero={hero} size={24} /></span>}
      <span className="min-w-0">
        {heroName(id)}
        {kda && <span className="block text-xs tabular-nums text-muted">{kda} K/D/A</span>}
      </span>
    </span>
  );
}

function Profile({ user, seasonId }: { user: RivalIdentity; seasonId: string | null }) {
  return (
    <Link href={careerProfilePath(user.id, seasonId)}
      className="flex min-h-11 min-w-0 flex-col items-center gap-1 rounded-lg px-1 text-center font-display text-lg font-semibold leading-tight hover:text-info sm:flex-row sm:justify-center sm:gap-3">
      <span aria-hidden><Avatar name={user.name} src={user.avatar} size={40} /></span>
      <span className="min-w-0">{user.name}</span>
    </Link>
  );
}

function SideSummary({ side, summary, heroes, peerName, filter, choose }: {
  side: Side;
  summary: RivalSide;
  heroes: RivalHero[];
  peerName: string;
  filter: Filter;
  choose: (filter: Filter) => void;
}) {
  const { wins, games: total, series, seasons, playoffs, playoffSeries } = summary;
  if (!total) return null;
  const ratio = 100 * wins / total;
  function pick({ heroId, wins, games: count }: RivalHero) {
    const current = filter.side === side && filter.hero === heroId;
    return (
      <button key={heroId} type="button" data-rival-hero={heroId} aria-pressed={current}
        aria-label={labels[side] + " · " + peerName + " on " + heroName(heroId) + " · " + record(wins, count)}
        onClick={() => choose(current ? { playoffs: filter.playoffs } : { side, hero: heroId, playoffs: filter.playoffs })}
        className="flex min-h-11 w-full items-center justify-between gap-2 rounded-lg border border-transparent px-2 py-1 text-left text-sm hover:bg-surface-2 aria-pressed:border-accent/50 aria-pressed:bg-accent/10">
        <Hero id={heroId} />
        <span className="shrink-0 text-xs tabular-nums text-muted">{record(wins, count)}</span>
      </button>
    );
  }
  return (
    <section data-rival-side={side} className="min-w-0 rounded-xl border border-line-soft bg-bg/35 p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h3 className="font-semibold">{labels[side]}</h3>
        <p className="text-sm tabular-nums">
          <strong className="font-display text-lg">{record(wins, total)}</strong>
          <span className="ml-2 text-muted">{Math.round(ratio)}%</span>
        </p>
      </div>
      <div aria-hidden className="my-2 h-1.5 overflow-hidden rounded-full bg-danger/50">
        <div className="h-full bg-success" style={{ width: ratio + "%" }} />
      </div>
      <p className="text-xs text-muted">
        {games(total)} · {series} series · {seasons}{seasons === 1 ? " season" : " seasons"}
      </p>
      {playoffs > 0 && <p className="mt-1 text-xs font-medium text-accent">
        {playoffSeries} playoff series · {games(playoffs)}
      </p>}
      {!!heroes.length && (
        <div role="group" aria-label={labels[side] + " · Filter by " + peerName + "’s hero"}
          className="mt-3 border-t border-line-soft pt-2">
          <p className="mb-1 text-xs text-muted">{peerName}’s picks · Select to filter</p>
          {heroes.slice(0, 3).map(pick)}
          {heroes.length > 3 && (
            <details>
              <summary className="min-h-11 cursor-pointer py-3 text-sm text-info">
                {heroes.length - 3} more {heroes.length === 4 ? "hero" : "heroes"}
              </summary>
              {heroes.slice(3).map(pick)}
            </details>
          )}
        </div>
      )}
    </section>
  );
}

function Game({ game, player, peer }: { game: RivalMeeting; player: string; peer: string }) {
  const context = [game.season, game.stage].join(" · ");
  const relation = game.together ? "with" : "vs";
  const result = game.won ? "Win" : "Loss";
  return (
    <li>
      <Link data-rival-game={game.gameId}
        href={"/matches/" + encodeURIComponent(game.matchId) + "#game-" + encodeURIComponent(game.gameId)}
        aria-label={[context, player + " on " + heroName(game.mine) + " " + game.mineKda + " K/D/A",
          relation + " " + peer + " on " + heroName(game.theirs) + " " + game.theirsKda + " K/D/A",
          result, "Box score"].join(" · ")}
        className="flex items-center gap-2 rounded-lg px-1 py-3 hover:bg-surface-2 sm:px-2">
        <span className="min-w-0 flex-1 space-y-1.5">
          <span className="block text-xs text-muted">{context}</span>
          <span className="grid gap-0.5 text-sm sm:grid-cols-[minmax(0,1fr)_2rem_minmax(0,1fr)] sm:items-center">
            <Hero id={game.mine} kda={game.mineKda} />
            <span className="pl-8 text-xs text-muted sm:pl-0 sm:text-center">{relation}</span>
            <Hero id={game.theirs} kda={game.theirsKda} />
          </span>
        </span>
        <span className={cn("text-sm font-semibold", game.won ? "text-success" : "text-danger-soft")}>{result}</span>
        <span className="text-info"><LinkArrow /></span>
      </Link>
    </li>
  );
}

/** Switching the player, peer or season must clear a previous pick or playoff filter. */
export function RivalMeetings(props: Props) {
  const { player, detail, seasonId } = props;
  if (!detail.meetings.length) return null;
  return <Comparison key={rivalPath(player.id, seasonId, detail.peer.id, props.initialSide)} {...props} />;
}

function Comparison({ player, detail, seasonId, initialSide }: Props) {
  const { peer, meetings, alliedHeroes, enemyHeroes } = detail;
  const both = !!(peer.with.games && peer.against.games);
  const [filter, setFilter] = useState<Filter>({ side: both ? initialSide : undefined });
  const [limit, setLimit] = useState(preview);
  const history = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLOListElement>(null);
  function choose(next: Filter) {
    setFilter(next);
    setLimit(preview);
    if (both && filter.side !== next.side) {
      const url = new URL(window.location.href);
      if (next.side) url.searchParams.set("side", next.side);
      else url.searchParams.delete("side");
      window.history.replaceState(null, "", url);
    }
  }
  function choosePick(next: Filter) {
    choose(next);
    // On phones, the results can sit several screens below the hero picks.
    if (next.hero != null && window.matchMedia("(max-width: 1023px)").matches) {
      requestAnimationFrame(() => {
        history.current?.focus({ preventScroll: true });
        history.current?.scrollIntoView({ block: "start" });
      });
    }
  }
  const visible = meetings.filter(g =>
    (!filter.side || (g.together ? "with" : "against") === filter.side) &&
    (filter.hero == null || g.theirs === filter.hero) && (!filter.playoffs || g.playoffs));
  const wins = visible.filter(g => g.won).length;
  const filtered = !!(filter.side || filter.playoffs);
  const hasPlayoffs = meetings.some(g => g.playoffs);
  const form = visible.slice(0, 5).map(g => g.won ? "W" as const : "L" as const);
  const toggle = buttonClasses("secondary", "sm", "min-h-11 sm:min-h-9 aria-pressed:border-accent/60 aria-pressed:text-accent");
  return (
    <section id="meetings" data-rival-detail={peer.id} aria-label="Shared games" tabIndex={-1}
      className="min-w-0 scroll-mt-28 [overflow-wrap:anywhere]">
      <Card>
        <CardHeader headingLevel={2} title="Shared games" subtitle={"Wins and losses from " + player.name + "’s side"}
          action={<div className="flex min-w-0 flex-wrap gap-x-4 text-sm">
            <a href="#rival-games" className={textLink("inline-flex min-h-11 items-center lg:hidden")}>
              {filter.side ? labels[filter.side] : "Game history"} ↓
            </a>
            <Link data-rival-swap href={rivalPath(peer.id, seasonId, player.id, both ? filter.side : undefined) + "#meetings"}
              className={textLink("inline-flex min-h-11 items-center")}>Swap perspective</Link>
            <Link data-rival-compare href={comparePath(player.id, peer.id)}
              className={textLink("inline-flex min-h-11 items-center gap-1")}>Compare careers <LinkArrow /></Link>
          </div>} />
        <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 bg-linear-to-br from-accent/10 to-info/5 px-2 py-4 sm:px-4">
          <Profile user={player} seasonId={seasonId} />
          <div className="text-center text-xs text-muted">
            <strong className="block font-display text-2xl text-fg">{meetings.length}</strong>
            {meetings.length === 1 ? "game" : "games"}
          </div>
          <Profile user={peer} seasonId={seasonId} />
        </div>
        <div className="grid min-w-0 items-start gap-4 p-3 sm:p-4 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.6fr)]">
          <div className={cn("grid min-w-0 gap-3", both && "sm:grid-cols-2 lg:grid-cols-1")}>
            <SideSummary side="against" summary={peer.against} heroes={enemyHeroes} filter={filter} choose={choosePick} peerName={peer.name} />
            <SideSummary side="with" summary={peer.with} heroes={alliedHeroes} filter={filter} choose={choosePick} peerName={peer.name} />
          </div>
          <div id="rival-games" ref={history} tabIndex={-1} role="region" aria-label="Game history" className="min-w-0 scroll-mt-28 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-semibold">Game history</h3>
              <FormStrip form={form} size={5} />
            </div>
            {(both || hasPlayoffs || filtered) && <div role="group" aria-label="Filter shared games" className="flex flex-wrap gap-1.5">
              {both && (["against", "with"] as const).map(side => (
                <button key={side} type="button" data-rival-game-filter={side} className={toggle} aria-pressed={filter.side === side}
                  onClick={() => choose({ side: filter.side === side ? undefined : side, playoffs: filter.playoffs })}>
                  {labels[side]}
                </button>
              ))}
              {hasPlayoffs && (
                <button type="button" data-rival-playoffs aria-pressed={!!filter.playoffs}
                  onClick={() => choose({ ...filter, playoffs: !filter.playoffs })} className={toggle}>Playoffs only</button>
              )}
              {filtered && (
                <button type="button" data-rival-reset onClick={() => choose({})}
                  className={buttonClasses("ghost", "sm", "min-h-11 text-info sm:min-h-9")}>Clear filters</button>
              )}
            </div>}
            <div aria-live="polite" aria-atomic className="text-sm text-muted">
              {filter.hero != null && <p className="font-medium text-fg">{peer.name} on {heroName(filter.hero)}</p>}
              {visible.length ? (
                <p>{games(visible.length)} · {record(wins, visible.length)} · Newest first</p>
              ) : <p>No games match this combination. Clear filters to see all shared games.</p>}
            </div>
            <ol ref={list} className="divide-y divide-line-soft">
              {visible.slice(0, limit).map(game => <Game key={game.gameId} game={game} player={player.name} peer={peer.name} />)}
            </ol>
            {visible.length > limit && (
              <button type="button" className={buttonClasses("secondary", "md", "mx-auto flex w-fit")}
                onClick={event => {
                  setLimit(limit + preview);
                  if (!event.detail) requestAnimationFrame(() => list.current?.children[limit]?.querySelector("a")?.focus());
                }}>
                Show {Math.min(preview, visible.length - limit)} more {visible.length - limit === 1 ? "game" : "games"}
              </button>
            )}
          </div>
        </div>
      </Card>
    </section>
  );
}
