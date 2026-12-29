"use client";

import { useId, useMemo, useRef, useState } from "react";
import Link from "@/components/app-link";
import { Avatar, Card, CardHeader, LinkArrow, buttonClasses } from "@/components/ui";
import { rivalPath, type RivalIdentity, type RivalPeer, type RivalSide } from "@/lib/rivalries";
import { cn, normalizeRosterName } from "@/lib/utils";

const filters = [
  ["all", "Everyone", "Most games", "Everyone who shared a game."],
  ["with", "Teammates", "Most games together", "Players on the same side."],
  ["against", "Opponents", "Most games against", "Players on the other side."],
  ["both", "Both sides", "Most shared games", "Teammates who have also been opponents."],
  ["chemistry", "Best chemistry", "Highest win rate", "At least 3 games together."],
  ["toughest", "Toughest rivals", "Lowest win rate", "At least 3 games against each other."],
  ["playoffs", "Playoff rematches", "Most playoff series", "Opponents in 2 or more playoff series. Records include all games against them."],
] as const;
type Filter = (typeof filters)[number][0];
const pageSize = 12;

function included(peer: RivalPeer, filter: Filter) {
  switch (filter) {
    case "all": return peer.with.games + peer.against.games > 0;
    case "with": return peer.with.games > 0;
    case "against": return peer.against.games > 0;
    case "both": return peer.with.games > 0 && peer.against.games > 0;
    case "chemistry": return peer.with.games >= 3;
    case "toughest": return peer.against.games >= 3;
    case "playoffs": return peer.against.playoffSeries >= 2;
  }
}

// Compare the observed fractions before display rounding. Larger samples win ties.
function winRateOrder(a: RivalSide, b: RivalSide) {
  return b.wins * a.games - a.wins * b.games;
}

function compare(a: RivalPeer, b: RivalPeer, filter: Filter) {
  switch (filter) {
    case "with": return b.with.games - a.with.games;
    case "against": return b.against.games - a.against.games;
    case "chemistry": return winRateOrder(a.with, b.with) || b.with.games - a.with.games;
    case "toughest": return winRateOrder(b.against, a.against) || b.against.games - a.against.games;
    case "playoffs": return b.against.playoffSeries - a.against.playoffSeries ||
      b.against.playoffs - a.against.playoffs;
    default: return b.with.games + b.against.games - a.with.games - a.against.games;
  }
}

const byName = new Intl.Collator("en", { numeric: true, sensitivity: "base" });

/** Search before taking the visible page. A stand-in can be on either side
 * of the same fixture, so each record keeps its own denominator. */
export function directoryResults(peers: readonly RivalPeer[], filter: Filter, query: string, alphabetical = false) {
  const words = normalizeRosterName(query).split(" ").filter(Boolean);
  return peers.filter(peer => {
    if (!included(peer, filter)) return false;
    if (!words.length) return true;
    const name = normalizeRosterName(peer.name);
    return words.every(word => name.includes(word));
  }).sort((a, b) => (!alphabetical && compare(a, b, filter)) ||
    byName.compare(a.name, b.name) || a.id.localeCompare(b.id, "en"));
}

function RecordLine({ side, together = false }: { side: RivalSide; together?: boolean }) {
  if (!side.games) return null;
  return (
    <span className="flex flex-wrap items-baseline gap-x-2 text-xs tabular-nums">
      <span className={cn("w-12 font-medium", together ? "text-info-soft" : "text-accent")}>
        {together ? "With" : "Against"}
      </span>
      <span className="font-semibold">{side.wins}W {side.games - side.wins}L</span>
      <span className="text-muted">{side.games} {side.games === 1 ? "game" : "games"}</span>
      <span className="ml-auto font-medium">{Math.round(side.wins * 100 / side.games)}%</span>
    </span>
  );
}

type Props = {
  peers: RivalPeer[];
  player: RivalIdentity;
  seasonId: string | null;
  selected: string | null;
};

export function RivalDirectory({ peers, player, seasonId, selected }: Props) {
  // Reset local filters for a new scope, but keep them while opening different pairs.
  return <Directory key={JSON.stringify([player.id, seasonId])} peers={peers}
    player={player} seasonId={seasonId} selected={selected} />;
}

function Directory({ peers, player, seasonId, selected }: Props) {
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [alphabetical, setAlphabetical] = useState(false);
  const [limit, setLimit] = useState(pageSize);
  const listId = useId();
  const search = useRef<HTMLInputElement>(null);
  const results = useMemo(() => directoryResults(peers, filter, query, alphabetical),
    [peers, filter, query, alphabetical]);
  const active = filters.find(f => f[0] === filter)!;
  // A group nobody is in yet is a button to an empty list.
  const offered = filters.filter(([value]) => value === "all" || value === filter || peers.some(peer => included(peer, value)));
  const shown = results.slice(0, limit);
  const side = filter === "with" || filter === "chemistry" ? "with"
    : filter === "against" || filter === "toughest" || filter === "playoffs" ? "against" : undefined;

  function choose(next: Filter) {
    setFilter(next);
    setAlphabetical(false);
    setLimit(pageSize);
  }
  function reset() {
    choose("all");
    setQuery("");
    search.current?.focus();
  }

  return (
    <Card id="directory" data-rival-directory="" className="min-w-0 scroll-mt-28">
      <CardHeader title="Find a player" headingLevel={2}
        subtitle={peers.length ? "Game records from " + player.name + "’s side. Select a player to see every meeting."
          : "No other league players were identified in these games."} />
      {peers.length > 0 && <>
        <div className="space-y-3 px-3 py-3 sm:px-4">
          <div className="flex flex-wrap gap-2">
            <input ref={search} type="search" data-rival-search="" aria-controls={listId}
              aria-label="Search teammates and opponents" placeholder="Search players"
              className="min-h-11 min-w-0 flex-1 basis-48 rounded-lg border border-line bg-surface-2 px-3 text-base sm:text-sm"
              value={query} onChange={event => { setQuery(event.target.value); setLimit(pageSize); }} />
            <select aria-label="Sort players" aria-controls={listId} data-rival-sort=""
              className="min-h-11 min-w-0 max-w-full rounded-lg border border-line bg-surface-2 px-2 text-base max-[500px]:grow sm:text-sm"
              value={alphabetical ? "name" : "rank"}
              onChange={event => { setAlphabetical(event.target.value === "name"); setLimit(pageSize); }}>
              <option value="rank">{active[2]}</option>
              <option value="name">Name A–Z</option>
            </select>
          </div>
          <div role="group" aria-label="Player relationships" className="flex flex-wrap gap-1.5">
            {offered.map(([value, label]) => (
              <button type="button" key={value} data-rival-filter={value} aria-pressed={value === filter}
                aria-controls={listId} onClick={() => choose(value)}
                className="min-h-11 rounded-lg border border-line bg-surface-2 px-2.5 text-sm font-medium text-muted hover:text-fg aria-pressed:border-accent/60 aria-pressed:bg-accent/10 aria-pressed:text-accent sm:min-h-9">
                {label}
              </button>
            ))}
          </div>
          <p role="status" className="text-sm text-muted">
            <span className="font-medium text-fg tabular-nums">{shown.length} of {results.length}</span> · {active[3]}
          </p>
        </div>
        <ul id={listId} className="grid gap-2 px-3 pb-3 sm:px-4 sm:pb-4 md:grid-cols-2">
          {shown.map(peer => (
            <li key={peer.id} className="min-w-0">
              <Link href={rivalPath(player.id, seasonId, peer.id, peer.with.games && peer.against.games ? side : undefined) + "#meetings"}
                data-rival-peer={peer.id}
                aria-current={peer.id === selected ? "true" : undefined}
                className="flex h-full items-center gap-2 rounded-lg border border-line-soft bg-surface-2/50 px-2.5 py-2 hover:border-accent/60 aria-current:border-accent aria-current:bg-accent/5 sm:gap-3 sm:px-3">
                <span aria-hidden className="shrink-0"><Avatar name={peer.name} src={peer.avatar} size={32} /></span>
                <span className="min-w-0 flex-1 space-y-1">
                  <span className="flex flex-wrap items-center justify-between gap-x-2">
                    <strong className="min-w-0 text-sm font-semibold [overflow-wrap:anywhere]">{peer.name}</strong>
                    {peer.against.playoffSeries >= 2 && filter !== "with" && filter !== "chemistry" && (
                      <span className="text-xs text-muted">{peer.against.playoffSeries} playoff series</span>
                    )}
                  </span>
                  {(filter === "all" || filter === "both" || filter === "with" || filter === "chemistry") &&
                    <RecordLine side={peer.with} together />}
                  {filter !== "with" && filter !== "chemistry" && <RecordLine side={peer.against} />}
                </span>
                <LinkArrow />
              </Link>
            </li>
          ))}
        </ul>
        {!results.length && (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line-soft px-4 py-3 text-sm">
            <span>{query.trim() ? "No matching names in this group." : "No players meet this filter yet."}</span>
            <button type="button" className={buttonClasses("secondary", "sm", "min-h-11")} onClick={reset}>
              Reset filters
            </button>
          </div>
        )}
        {limit < results.length && (
          <button type="button" data-rival-more="" aria-controls={listId}
            className="min-h-11 w-full border-t border-line-soft px-4 py-2 text-sm font-medium text-info hover:underline"
            onClick={event => {
              setLimit(limit + pageSize);
              if (!event.detail) requestAnimationFrame(() => {
                document.getElementById(listId)?.children[limit]?.querySelector("a")?.focus();
              });
            }}>
            Show {Math.min(pageSize, results.length - limit)} more
          </button>
        )}
      </>}
    </Card>
  );
}
