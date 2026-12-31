"use client";

import { Fragment, useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import Link from "@/components/app-link";
import { META_WIN_RATE_MIN_PICKS } from "@/lib/hero-meta";
import { heroPagePath, inhouseHeroPath, HEROES, searchHeroes, type Hero } from "@/lib/heroes";
import { HeroSearch } from "@/components/hero-search";
import { StatsBar, StatsSelect, StatsToggle } from "@/components/stats-bar";
import { buttonClasses, HeroIcon, PlayerLink, textLink } from "@/components/ui";

export type HeroMetaTableRow = {
  hero: Hero;
  /** The hero's page: its games and builds (heroPagePath). */
  href: string;
  picks: number;
  pickRate: number;
  kda: number;
  averages: number[];
  players: number;
  wins: number;
  losses: number;
  /** Whole-number percent of picks that won. */
  winRate: number;
  /** The league player with the most games on this hero. `userId` is null
   *  for a player whose profile is gone. */
  topPlayer: { userId: string | null; name: string; games: number } | null;
};

type SortKey = "picks" | "winRate" | "name" | "kda";
const SORT_LABELS: Record<SortKey, string> = { picks: "Picks", winRate: "Win %", name: "Name", kda: "KDA" };

function compare(sort: SortKey, reverse: boolean, a: HeroMetaTableRow, b: HeroMetaTableRow) {
  const byName = a.hero.name.localeCompare(b.hero.name);
  const direction = reverse ? -1 : 1;
  if (sort === "name") return direction * byName;
  if (sort === "kda") {
    return direction * (b[sort] - a[sort]) || b.picks - a.picks || byName;
  }
  if (sort === "winRate") {
    // Heroes with too few picks to place go last: a 1-0 hero is "100%" and
    // would head the table. Then exact wins/picks, then the bigger sample.
    return (
      Number(placesByWinRate(b)) - Number(placesByWinRate(a)) ||
      direction * (b.wins * a.picks - a.wins * b.picks) ||
      b.picks - a.picks ||
      byName
    );
  }
  return direction * (b.picks - a.picks) || b.winRate - a.winRate || byName;
}

/** Enough picks for its win rate to mean something in a ranking. */
function placesByWinRate(row: HeroMetaTableRow) {
  return row.picks >= META_WIN_RATE_MIN_PICKS;
}

function gamesLabel(games: number) {
  return `${games} ${games === 1 ? "game" : "games"}`;
}

function SortHeader({
  sortKey,
  label,
  align,
  sort,
  reverse,
  onSort,
}: {
  sortKey: SortKey;
  label: string;
  align: "left" | "right";
  sort: SortKey;
  reverse: boolean;
  onSort: (key: SortKey) => void;
}) {
  const active = sort === sortKey;
  const ascending = (sortKey === "name") !== reverse;
  return (
    <th
      scope="col"
      aria-sort={
        active ? (ascending ? "ascending" : "descending") : undefined
      }
      className={`py-1.5 font-medium ${align === "right" ? "px-1 text-right @2xl:px-2" : "pl-2 pr-1 text-left @2xl:pl-4 @2xl:pr-2"}`}
    >
      <button
        type="button"
        onClick={() => onSort(sortKey)}
        className={`-mx-1 inline-flex min-h-8 items-center gap-1 rounded px-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${active ? "text-fg" : "hover:text-fg"}`}
      >
        {label}
        <span aria-hidden="true" className="w-2.5 text-center">
          {active ? (ascending ? "↑" : "↓") : ""}
        </span>
      </button>
    </th>
  );
}

/**
 * A thin bar beside a figure, from @2xl (a phone's columns have no room).
 * Decorative: the figure beside it is the value.
 */
function CellBar({ percent, tone }: { percent: number; tone: string }) {
  return (
    <span
      aria-hidden="true"
      className="hidden h-1.5 w-full max-w-20 shrink overflow-hidden rounded-full bg-surface-3/65 @2xl:block"
    >
      <span
        className={`block h-full rounded-full ${tone}`}
        style={{ width: `${Math.max(0, Math.min(100, percent))}%` }}
      />
    </span>
  );
}

/** Heroes shown before "Show all": a season picks about a hundred. */
const TOP_HEROES = 20;

/**
 * The picked heroes in one table, sortable by picks, win % or name: the first
 * twenty in that order, then the rest behind one button (`all=1` in the URL,
 * so Back returns to the same list). The search box narrows every picked hero
 * as they type and links a match nobody has picked.
 */
export function HeroMetaTable({ rows, seasonId, season, inhouse = false }: {
  rows: HeroMetaTableRow[];
  /** The page's season picker: the last choice on the line above the table. */
  season?: ReactNode;
  /** An archived season's id, kept on the pages the search opens. */
  seasonId?: string;
  /** The inhouse table: all time, and its links stay on that side. */
  inhouse?: boolean;
}) {
  const [query, setQuery] = useState("");
  const params = useSearchParams();
  const performance = params.get("view") === "performance";
  const allowed: SortKey[] = performance ? ["picks", "name", "kda"] : ["picks", "name", "winRate"];
  const sort = allowed.find(key => params.get("sort") === key) ?? "picks";
  const reverse = params.get("reverse") === "1";
  const typed = query.trim();
  const found = typed ? searchHeroes(typed, HEROES.length) : [];
  const foundIds = new Set(found.map((hero) => hero.id));
  const picked = new Set(rows.map((row) => row.hero.id));
  const unpicked = found.filter((hero) => !picked.has(hero.id));
  const matching = [...rows]
    .filter((row) => !typed || foundIds.has(row.hero.id))
    .sort((a, b) => compare(sort, reverse, a, b));
  const showAll = params.get("all") === "1";
  const foldable = !typed && rows.length > TOP_HEROES;
  const sorted = foldable && !showAll ? matching.slice(0, TOP_HEROES) : matching;
  function toggleAll() {
    const url = new URL(location.href);
    if (showAll) url.searchParams.delete("all");
    else url.searchParams.set("all", "1");
    history.replaceState(null, "", url);
  }
  function update(view: boolean, key: SortKey, inverted: boolean) {
    const url = new URL(location.href);
    if (view) url.searchParams.set("view", "performance");
    else url.searchParams.delete("view");
    if (key === "picks") url.searchParams.delete("sort");
    else url.searchParams.set("sort", key);
    if (inverted) url.searchParams.set("reverse", "1");
    else url.searchParams.delete("reverse");
    history.replaceState(null, "", url);
  }
  const onSort = (key: SortKey) => update(performance, key, sort === key && !reverse);
  const sorting = { sort, reverse, onSort };
  const maxPicks = Math.max(1, ...rows.map((row) => row.picks));

  return (
    <div className="space-y-3">
      <StatsBar>
        <StatsToggle
          label="Hero statistics"
          options={[{ key: "results", label: "Results" }, { key: "performance", label: "Performance" }] as const}
          value={performance ? "performance" : "results"}
          onChange={(key) => update(key === "performance", "picks", false)}
        />
        <StatsSelect
          label="Rank by"
          value={sort}
          onChange={(key) => update(performance, key as SortKey, false)}
          options={allowed.map((key) => ({ value: key, label: SORT_LABELS[key] }))}
        />
        {season}
      </StatsBar>
    <div id="hero-statistics" data-page-jump="Hero statistics" className="@container scroll-mt-20 rounded-[var(--radius)] border border-line bg-surface">
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
        <HeroSearch seasonId={seasonId} inhouse={inhouse} onFilter={setQuery} className="w-full sm:w-64" />
        <p className="text-xs text-muted" role="status">
          {typed ? `${matching.length} of ${rows.length} picked heroes match.` : performance ? "KDA combines all picks. Kills, deaths and assists are per game." : `Win rate rankings require ${META_WIN_RATE_MIN_PICKS}+ picks.`}
        </p>
      </div>
      <table className="w-full table-fixed text-sm">
        <caption className="sr-only">
          Hero {performance ? "performance" : "results"} {inhouse ? "in inhouse games" : "this season"}. Choose a column heading to sort, then again to reverse.
        </caption>
        {/* Widths live on the cols (see StandingsTable): the phone keeps
            hero, picks and win %, with the record and top player folded
            into those cells. A display:none cell drops out of its row and
            the cells after it slide one <col> left. The win-rate divider
            still spans five tracks. Reserve one pixel per unused track:
            WebKit treats zero as auto and steals width from hero names. */}
        <colgroup>
          <col />
          <col className="w-[60px] @2xl:w-24 @5xl:w-36" />
          <col className="w-[72px] @2xl:w-16 @5xl:w-20" />
          <col className="w-px @2xl:w-24 @5xl:w-36" />
          <col className="w-px @2xl:w-[32%] @5xl:w-[30%]" />
        </colgroup>
        <thead className="sticky top-16 z-10 border-y border-line bg-surface-2 text-xs text-muted">
          <tr>
            <SortHeader sortKey="name" label="Hero" align="left" {...sorting} />
            <SortHeader sortKey="picks" label="Picks" align="right" {...sorting} />
            <th scope="col" className="hidden px-2 py-1.5 text-right font-medium @2xl:table-cell">
              {performance ? "Pick %" : "W–L"}
            </th>
            <SortHeader sortKey={performance ? "kda" : "winRate"} label={performance ? "KDA" : "Win %"} align="right" {...sorting} />
            <th scope="col" className="hidden px-4 py-1.5 text-left font-medium @2xl:table-cell">
              {performance ? "Kills / Deaths / Assists" : "Most played by"}
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line-soft">
          {sorted.map((row, index) => (
            <Fragment key={row.hero.id}>
            <tr>
              <th scope="row" className="py-1.5 pl-2 pr-1 text-left font-normal @2xl:pl-4 @2xl:pr-2">
                <div className="flex min-w-0 items-center gap-1.5 @2xl:gap-2.5">
                  <span aria-hidden="true" className="flex shrink-0 @max-3xs:hidden">
                    <HeroIcon hero={row.hero} size={26} className="rounded" />
                  </span>
                  <div className="min-w-0">
                    <p className="font-medium text-fg [overflow-wrap:anywhere]">
                      <Link href={row.href} prefetch={false} className={textLink()}>
                        {row.hero.name}
                      </Link>
                    </p>
                    {performance ? (
                      <p className="text-xs tabular-nums text-muted @2xl:hidden">{row.averages.join(" / ")}</p>
                    ) : row.topPlayer ? (
                      <p className="text-xs text-muted [overflow-wrap:anywhere] @2xl:hidden">
                        Top: {row.topPlayer.name}{" "}
                        <span className="whitespace-nowrap">({row.topPlayer.games}<span className="sr-only"> {row.topPlayer.games === 1 ? "game" : "games"}</span>)</span>
                      </p>
                    ) : null}
                  </div>
                </div>
              </th>
              <td className="px-2 py-1.5 text-right tabular-nums">
                <span className="flex items-center justify-end gap-2.5">
                  <CellBar
                    percent={(row.picks / maxPicks) * 100}
                    tone="bg-accent/70"
                  />
                  {/* A fixed width, so every bar starts in one column
                      whatever the number's digits. */}
                  <span className="@2xl:w-7">{row.picks}</span>
                </span>
              </td>
              <td className="hidden px-2 py-1.5 text-right tabular-nums text-muted @2xl:table-cell">
                {performance ? `${row.pickRate}%` : `${row.wins}–${row.losses}`}
              </td>
              <td className="px-2 py-1.5 text-right tabular-nums">
                {performance ? (
                  <span className="font-semibold text-info">
                    {row.kda.toFixed(1)}
                    <span className="block text-xs font-normal text-muted @2xl:hidden">{row.pickRate}% pick</span>
                  </span>
                ) : <span className="flex items-center justify-end gap-2.5">
                  <CellBar
                    percent={row.winRate}
                    tone={row.winRate >= 50 ? "bg-success/70" : "bg-danger/60"}
                  />
                  <span className="@2xl:w-10">
                    {row.winRate}%
                    <span className="block text-xs text-muted @2xl:hidden">
                      {`${row.wins}–${row.losses}`}
                    </span>
                  </span>
                </span>}
              </td>
              <td className="hidden px-4 py-1.5 @2xl:table-cell">
                {performance ? (
                  <span className="flex flex-wrap items-center gap-x-3 tabular-nums">
                    <span>{row.averages.join(" / ")}</span>
                    <span className="text-xs text-muted">{row.players} linked {row.players === 1 ? "player" : "players"}</span>
                  </span>
                ) : row.topPlayer ? (
                  <span className="flex min-w-0 items-center gap-1.5">
                    {row.topPlayer.userId ? (
                      <PlayerLink userId={row.topPlayer.userId} className="truncate font-medium">
                        {row.topPlayer.name}
                      </PlayerLink>
                    ) : (
                      <span className="truncate font-medium text-muted">{row.topPlayer.name}</span>
                    )}
                    <span className="shrink-0 text-xs text-muted">· {gamesLabel(row.topPlayer.games)}</span>
                  </span>
                ) : (
                  <span className="text-xs text-muted">No linked player</span>
                )}
              </td>
            </tr>
            {/* Sorted by win %, the heroes with too few picks to place
                follow this line. It comes after the row in the source: the
                colgroup guard reads the first <tr> for the cell layout. */}
            {sort === "winRate" &&
            placesByWinRate(row) &&
            index + 1 < sorted.length &&
            !placesByWinRate(sorted[index + 1]) ? (
              <tr className="bg-surface-2/40">
                <td colSpan={5} className="px-4 py-1.5 text-xs font-medium text-muted">
                  {`Fewer than ${META_WIN_RATE_MIN_PICKS} picks: too few games to place by win rate`}
                </td>
              </tr>
            ) : null}
            </Fragment>
          ))}
        </tbody>
      </table>
      {typed && (unpicked.length > 0 || matching.length === 0) ? (
        <p className="border-t border-line-soft px-4 py-3 text-sm leading-8 text-muted">
          {unpicked.length === 0
            ? `No hero matches “${typed}”.`
            : <>Not picked yet: {unpicked.slice(0, 8).map((hero, index) => (
              <Fragment key={hero.id}>
                {index ? ", " : ""}
                <Link href={inhouse ? inhouseHeroPath(hero) : heroPagePath(hero, seasonId)} className={textLink("whitespace-nowrap")}>{hero.name}</Link>
              </Fragment>
            ))}</>}
        </p>
      ) : null}
      {foldable ? (
        <div className="flex justify-center border-t border-line-soft p-2">
          <button type="button" onClick={toggleAll} aria-expanded={showAll}
            className={buttonClasses("secondary", "sm", "min-h-10")}>
            {showAll ? `Show the first ${TOP_HEROES}` : `Show all ${rows.length} heroes`}
          </button>
        </div>
      ) : null}
    </div>
    </div>
  );
}
