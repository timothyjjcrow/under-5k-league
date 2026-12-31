"use client";

import { EloLine, LadderDetail } from "./ladder-detail";
import { ladderProgress } from "./ladder-progress";
import { useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Star } from "@/components/follow-star";
import { useFollows } from "@/components/follows";
import { pushToast } from "@/components/toaster";
import { useInteractive } from "@/components/use-interactive";
import { Avatar, FormStrip, PlayerLink, buttonClasses } from "@/components/ui";
import type { InhouseMonthRecord, InhouseRecord } from "@/lib/inhouse-stats";
import { cn } from "@/lib/utils";
import styles from "./ladder.module.css";

const PER_PAGE = 10;
const number = new Intl.NumberFormat("en-US");
const podium = [
  "border-amber-300/40 from-amber-400/15 text-amber-300",
  "border-slate-300/40 from-slate-300/15 text-slate-200",
  "border-orange-400/40 from-orange-400/15 text-orange-300",
];
type RecordRow = InhouseRecord | InhouseMonthRecord;
const orders = ["rank", "wins", "winRate", "games", "name"] as const;
type Order = typeof orders[number];

function searchName(value: string) {
  return value.normalize("NFKC").trim().toLowerCase();
}

function Change({ value, dim }: { value: number | null; dim?: boolean }) {
  if (value == null)
    return (
      <span className="text-muted" aria-label="Not recorded">
        —
      </span>
    );
  return (
    <span
      className={cn(
        "font-semibold tabular-nums",
        dim || !value
          ? "text-muted"
          : value > 0
            ? "text-success"
            : "text-danger-soft",
      )}
    >
      {value > 0 ? "+" : ""}
      {value}
    </span>
  );
}

function Leader({
  row,
  index,
  duel,
}: {
  row: RecordRow;
  index: number;
  duel: boolean;
}) {
  return (
    <li
      className={cn(
        styles.medal,
        "relative min-w-0 overflow-hidden rounded-xl border",
        podium[index],
      )}
    >
      <PlayerLink
        userId={row.userId}
        className="relative flex h-full w-full flex-col items-center gap-1 px-1 py-2 text-center hover:text-inherit hover:no-underline focus-visible:-outline-offset-2 md:flex-row md:gap-2 md:px-2 md:text-left lg:gap-4 lg:px-4"
      >
        <span className="relative grid h-15 w-17 shrink-0 place-items-center pb-2">
          <svg aria-hidden viewBox="0 0 68 60" className="absolute inset-0 size-full" fill="currentColor">
            {[0, 1].map(side => (
              <g key={side} transform={side ? "translate(68 0) scale(-1 1)" : undefined}>
                <path d="M10 22Q10 13 17 7Q17 16 10 22M8 29Q2 24 4 15Q10 20 8 29M10 37Q3 35 1 26Q9 30 10 37M16 44Q6 44 4 37Q12 38 16 44M24 49Q14 53 9 46Q17 45 24 49"/>
                <path d="M11 16Q2 42 31 50" fill="none" stroke="currentColor" />
              </g>
            ))}
            <path d="M34 0 38 4 34 8 30 4Z" />
            <path d="M17 43H51L47 56 34 60 21 56Z" stroke="var(--color-bg)" />
          </svg>
          <span aria-hidden className="rounded-full ring-2 ring-current">
            <Avatar name={row.name} src={row.avatar} size={36} className="font-display text-base text-fg" />
          </span>
          <span className="absolute bottom-0.5 font-display text-sm font-bold leading-4 text-bg">#{index + 1}</span>
        </span>
        <span className="min-w-0 max-w-full md:flex-1">
          <span
            className="block truncate text-sm font-semibold text-fg md:text-base"
            title={row.name}
          >
            {row.name}
          </span>
          <span className="block text-xs tabular-nums text-muted">
            {row.wins}W {row.losses}L<span className="max-[359px]:hidden md:max-lg:hidden"> · {Math.round(row.winRate * 100)}%</span>
          </span>
        </span>
        <span className="shrink-0 font-display text-lg font-semibold leading-tight tabular-nums lg:text-2xl">
          {"rating" in row
            ? duel
              ? number.format(row.rating)
              : row.rating
            : row.wins}
          <span className="ml-1 font-sans text-xs font-medium md:max-lg:ml-0 md:max-lg:block md:max-lg:text-right">
            {"rating" in row ? "Elo" : row.wins === 1 ? "win" : "wins"}
          </span>
          <span className="block font-sans text-xs font-normal text-muted min-[360px]:hidden md:block md:text-right lg:hidden">{Math.round(row.winRate * 100)}%</span>
        </span>
      </PlayerLink>
    </li>
  );
}

/** The server supplies ranked players first in official order. Keep those
 * positions even when provisional players move up in a custom sort. */
export function LadderTable({
  rows,
  rankedCount,
  meId,
  mode,
  past,
}: {
  rows: RecordRow[];
  rankedCount: number;
  meId: string | null;
  mode: "all" | "month" | "duel";
  /** A finished month's board. */
  past?: { key: string; label: string };
}) {
  const [detail, setDetail] = useState<string | null>(null);
  const interactive = useInteractive();
  const [value, setValue] = useState("");
  const { followed, toggle, ready, signedIn } = useFollows("players");
  const [onlySaved, setOnlySaved] = useState(false);
  const saved = new Set(followed);
  const savedCount = rows.filter(row => saved.has(row.userId)).length;
  // Game history links back by account, so a newly played game or a
  // changed rank can't land someone on the wrong leaderboard page.
  const params = useSearchParams();
  const playerKey = mode === "duel" ? "duelist" : "rankPlayer";
  const prefix = mode === "duel" ? "duel" : "rank";
  const returning = params.get(playerKey);
  const filtering = onlySaved && savedCount > 0 && !returning;
  const sort = params.get(prefix + "Sort");
  const order = returning ? "rank" : orders.find(o => o === sort) ?? "rank";
  const pageParam = params.get(prefix + "Page");
  const all = !returning && pageParam === "all";
  const [searchPage, setSearchPage] = useState(0);
  const page = returning
    ? Math.floor(Math.max(0, rows.findIndex(row => row.userId === returning)) / PER_PAGE)
    : value || filtering ? searchPage : pageParam && /^\d+$/.test(pageParam) ? Number(pageParam) - 1 : 0;
  const returnButton = useRef<HTMLButtonElement>(null);
  const boardId = mode === "duel" ? "inhouse-1v1" : "inhouse-ladder";
  useEffect(() => {
    const hash = "#" + boardId + "-row";
    if (!returning || location.hash !== hash) return;
    // The live room can replace its placeholder after the ladder has
    // hydrated. Keep the selected row visible through that layout change,
    // but never pull the reader back once they start navigating.
    const events = ["pointerdown", "touchstart", "wheel", "keydown", "hashchange"];
    let observer: ResizeObserver | undefined;
    function stop() {
      observer?.disconnect();
      cancelAnimationFrame(frame);
      for (const event of events) window.removeEventListener(event, stop, true);
    }
    const frame = requestAnimationFrame(() => {
      if (location.hash !== hash) return;
      const button = returnButton.current;
      if (!button) {
        document.getElementById(boardId)?.scrollIntoView({ block: "start", behavior: "instant" });
        return;
      }
      const reveal = () => button.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
      button.focus({ preventScroll: true });
      reveal();
      observer = new ResizeObserver(() => {
        if (location.hash !== hash || !button.isConnected) return stop();
        const { top, bottom } = button.getBoundingClientRect();
        if (top < 170 || bottom > window.innerHeight - 80) reveal();
      });
      for (const id of ["live-room", "main"]) {
        const section = document.getElementById(id);
        if (section) observer.observe(section);
      }
    });
    for (const event of events) {
      window.addEventListener(event, stop, { capture: true, passive: true });
    }
    return stop;
  }, [boardId, returning]);
  const controls = useRef<HTMLDivElement>(null);
  const myRow = useRef<HTMLTableRowElement>(null);
  const month = mode === "month";
  const duel = mode === "duel";
  const label = month
    ? past ? `the ${past.label} ladder` : "this month’s ladder"
    : duel
      ? "the 1v1 ladder"
      : "the all-time ladder";
  const query = searchName(value);
  const rankSearch = /^#\d+$/.test(query) ? Number(query.slice(1)) : null;
  const ordered = rows.map((row, i) => ({
    row,
    rank: i < rankedCount ? i + 1 : null,
  }));
  if (order !== "rank") {
    ordered.sort(({ row: a }, { row: b }) =>
      order === "name"
        ? a.name.localeCompare(b.name, "en")
        : b[order] - a[order],
    );
  }
  const selected = detail && ordered.find(entry => entry.row.userId === detail);
  const mine = ordered.findIndex(({ row }) => row.userId === meId);
  const scope = filtering ? ordered.filter(({ row }) => saved.has(row.userId)) : ordered;
  const matches = query
    ? scope.filter(({ row, rank }) => searchName(row.name).includes(query) || (rankSearch !== null && rank === rankSearch))
    : scope;
  const pages = Math.ceil(matches.length / PER_PAGE);
  const current = all ? 0 : Math.max(0, Math.min(pages - 1, page));
  const start = current * PER_PAGE;
  const visible = all ? matches : matches.slice(start, start + PER_PAGE);

  // Remember each board independently without adding history entries for
  // every change. Partial names stay local. A shared row always follows its
  // player, even when the official rankings change.
  function show(next: number, sort: Order = order, expanded = all, search = value, savedOnly = filtering) {
    const url = new URL(location.href);
    const params = url.searchParams;
    params.delete(playerKey);
    if (sort === "rank") params.delete(prefix + "Sort");
    else params.set(prefix + "Sort", sort);
    setOnlySaved(savedOnly);
    setSearchPage(search || savedOnly ? next : 0);
    if (expanded) params.set(prefix + "Page", "all");
    else if (!next || search || savedOnly) params.delete(prefix + "Page");
    else params.set(prefix + "Page", String(next + 1));
    url.hash = boardId;
    if (url.href !== location.href) window.history.replaceState(null, "", url);
  }

  function goTo(
    next: number,
    target: { current: HTMLElement | null } = controls,
    expanded = all,
  ) {
    if (target === myRow) show(next, order, expanded, "", false);
    else show(next, order, expanded);
    requestAnimationFrame(() => {
      target.current?.focus({ preventScroll: true });
      target.current?.scrollIntoView({
        block: target === controls ? "start" : "center",
      });
    });
  }

  function save(row: RecordRow) {
    const on = saved.has(row.userId);
    if (toggle(row.userId, row.name) === on) return;
    if (on && filtering && savedCount === 1) show(0, order, all, value, false);
    if (!on && !followed.length) {
      pushToast("info", signedIn ? `Following ${row.name}.` : `Following ${row.name} on this device.`);
    }
  }

  function locate(userId: string) {
    setDetail(null);
    setValue("");
    setOnlySaved(false);
    const url = new URL(location.href);
    url.searchParams.delete(prefix + "Sort");
    url.searchParams.delete(prefix + "Page");
    url.searchParams.set(playerKey, userId);
    url.hash = boardId + "-row";
    window.history.replaceState(null, "", url);
  }

  return (
    <>
      {rankedCount > 0 ? (
        <ol
          aria-label="Ladder leaders"
          className="grid auto-cols-fr grid-flow-col gap-1.5 border-b border-line-soft p-2 sm:gap-3 sm:px-4 sm:py-3"
        >
          {rows.slice(0, Math.min(3, rankedCount)).map((row, i) => (
            <Leader key={row.userId} row={row} index={i} duel={duel} />
          ))}
        </ol>
      ) : null}
      <div ref={controls} tabIndex={-1} className="@container scroll-mt-32 outline-none">
        {rows.length >= 6 || savedCount > 0 || value || order !== "rank" ? (
          <div className="flex flex-wrap items-center gap-2 border-b border-line-soft p-3 sm:px-4">
            <input
              type="search"
              aria-label={`Find a player in ${label}`}
              placeholder="Name or #rank"
              disabled={!interactive}
              value={value}
              maxLength={80}
              onChange={(event) => {
                setValue(event.target.value);
                show(0, order, all, event.target.value);
              }}
              className="h-11 min-w-0 max-w-sm flex-1 basis-36 rounded-lg border border-line bg-surface-2 px-3 text-base text-fg placeholder:text-muted sm:text-sm"
            />
            {value ? (
              <button
                type="button"
                className={buttonClasses("secondary", "sm", "min-h-11")}
                onClick={() => {
                  setValue("");
                  show(0, order, all, "");
                }}
              >
                Clear
              </button>
            ) : null}
            <select
              aria-label={`Sort ${label} by`}
              disabled={!interactive}
              value={order}
              onChange={(event) => {
                show(0, event.target.value as Order);
              }}
              className="h-11 max-w-full rounded-lg border border-line bg-surface-2 px-2 text-sm"
            >
              <option value="rank">Rank</option>
              <option value="winRate">Win rate</option>
              <option value="wins">Wins</option>
              <option value="games">Games</option>
              <option value="name">Name</option>
            </select>
            {savedCount > 0 && (
              <button
                type="button"
                aria-pressed={filtering}
                aria-label={`Show players you follow on ${label}`}
                title="Players you follow on this ladder"
                className={buttonClasses(filtering ? "accent" : "secondary", "sm", "min-h-11")}
                onClick={() => {
                  setValue("");
                  show(0, order, all, "", !filtering);
                }}
              >
                <Star filled={filtering} />
                Following ({savedCount})
              </button>
            )}
            {mine >= 0 ? (
              <button
                type="button"
                className={buttonClasses("secondary", "sm", "min-h-11")}
                onClick={() => {
                  setValue("");
                  goTo(Math.floor(mine / PER_PAGE), myRow);
                }}
              >
                Find me
              </button>
            ) : null}
            <span
              role="status"
              className="ml-auto text-xs tabular-nums text-muted"
            >
              {matches.length
                ? matches.length === 1 ? "1 player" : `${start + 1}–${start + visible.length} of ${matches.length} players`
                : filtering ? "Nobody you follow matches" : "No matching players"}
            </span>
          </div>
        ) : null}
        {matches.length ? (
          <table className="w-full table-fixed text-sm tabular-nums">
            <caption className="sr-only">
              {label}. A dash means unranked. Recent form runs newest first.
            </caption>
            {/* A zero-width column still takes a share of the flexible name
                column in WebKit. Hide each track with its header and cells.
                Add stats as the table itself gains room, so larger text can
                use the compact layout even on a tablet. */}
            <colgroup>
              <col className="w-[32px] @xl:w-10 @4xl:w-14" />
              <col />
              <col className="w-[56px] @xl:w-20 @4xl:w-28" />
              <col className="hidden @xl:table-column @xl:w-16 @4xl:w-20" />
              <col className="w-[44px] @xl:w-18 @4xl:w-24" />
              <col className="hidden @xl:table-column @xl:w-18 @4xl:w-24 @6xl:w-32" />
              <col className="hidden @2xl:table-column @2xl:w-12 @4xl:w-16" />
              {!month ? <col className="hidden @2xl:table-column @2xl:w-30 @4xl:w-36 @6xl:w-40" /> : null}
              {!month ? <col className="hidden @4xl:table-column @4xl:w-16 @6xl:w-24" /> : null}
              {!month ? <col className="hidden @6xl:table-column @6xl:w-24" /> : null}
              <col className="w-[44px] @xl:w-11 @4xl:w-14" />
            </colgroup>
            {/* The 64px site header plus the 44px phone tabs or 54px title. */}
            <thead className="sticky top-[calc(108px+var(--inhouse-clock,0px))] z-[1] border-b border-line bg-surface-2 text-xs text-muted md:top-[calc(118px+var(--inhouse-clock,0px))] [&_th]:py-2.5 [&_th]:font-medium">
              <tr>
                <th scope="col">
                  <span aria-label="Rank">#</span>
                </th>
                <th scope="col" className="text-left">
                  Player
                </th>
                <th scope="col">
                  {month ? (
                    <span aria-label={`Elo change ${past ? "in " + past.label : "this month"}`}>Elo ±</span>
                  ) : duel ? (
                    "Rating"
                  ) : (
                    "Elo"
                  )}
                </th>
                <th scope="col" className="hidden @xl:table-cell">
                  <span aria-label="Wins and losses">W – L</span>
                </th>
                <th scope="col">
                  <span className="@xl:hidden">Info</span>
                  <span className="hidden @xl:inline">{month ? "Details" : "Elo trend"}</span>
                </th>
                <th scope="col" className="hidden @xl:table-cell">
                  Win rate
                </th>
                <th scope="col" className="hidden @2xl:table-cell">
                  Games
                </th>
                {!month ? (
                  <th scope="col" className="hidden @2xl:table-cell">
                    Last 5
                  </th>
                ) : null}
                {!month ? (
                  <th scope="col" className="hidden @4xl:table-cell">
                    Streak
                  </th>
                ) : null}
                {!month ? (
                  <th scope="col" className="hidden @6xl:table-cell">
                    Peak Elo
                  </th>
                ) : null}
                <th scope="col">Follow</th>
              </tr>
            </thead>
            <tbody>
              {visible.map(({ row: r, rank }) => {
                const me = r.userId === meId;
                const pct = Math.round(r.winRate * 100);
                return (
                  <tr
                    key={r.userId}
                    id={r.userId === returning ? boardId + "-row" : undefined}
                    ref={me ? myRow : null}
                    tabIndex={me ? -1 : undefined}
                    className={cn(
                      "scroll-mt-32 border-b border-line-soft text-center last:border-0 hover:bg-surface-3/55",
                      me ? "bg-accent/10" : "even:bg-surface-2/25",
                      r.userId === returning && "outline-2 -outline-offset-2 outline-info",
                    )}
                  >
                    <td className="text-xs font-medium text-muted">
                      {rank == null ? (
                        <span aria-label="Unranked" title="Unranked">
                          —
                        </span>
                      ) : rank <= 3 ? (
                        <span
                          className={cn(
                            "inline-grid size-[24px] place-items-center rounded-md border bg-linear-to-br",
                            podium[rank - 1],
                          )}
                          aria-label={`Rank ${rank}`}
                        >
                          {rank}
                        </span>
                      ) : (
                        rank
                      )}
                    </td>
                    <th scope="row" className="py-1.5 text-left font-medium">
                      <PlayerLink
                        userId={r.userId}
                        className="my-0 flex min-h-11 w-full items-center gap-2 py-0 pr-1"
                      >
                        <span
                          aria-hidden
                          className="hidden shrink-0 @sm:block"
                        >
                          <Avatar name={r.name} src={r.avatar} size={30} />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="[overflow-wrap:anywhere]">{r.name}</span>
                          {me ? (
                            <span className="ml-1 text-xs text-accent">
                              You
                            </span>
                          ) : null}
                          <span className="flex flex-wrap gap-x-1.5 text-xs font-normal text-muted tabular-nums @2xl:hidden">
                            <span className="whitespace-nowrap @xl:hidden">
                              <span className="text-success">{r.wins}W</span> {r.losses}L
                            </span>
                            <span className="@xl:hidden">{pct}%</span>
                            <span className="whitespace-nowrap @max-xs:sr-only">
                              {r.games} {r.games === 1 ? "game" : "games"}
                            </span>
                          </span>
                        </span>
                      </PlayerLink>
                    </th>
                    <td className="font-semibold">
                      {"rating" in r ? (
                        <>
                          <span
                            className={rank ? "" : "text-muted"}
                            title={`Peak Elo ${r.peak}`}
                          >
                            {duel ? number.format(r.rating) : r.rating}
                          </span>
                          {r.lastChange !== 0 ? (
                            <span
                              className="block text-xs @xl:ml-1 @xl:inline"
                              title="Elo change in last game"
                            >
                              <Change value={r.lastChange} />
                            </span>
                          ) : null}
                        </>
                      ) : (
                        <Change value={r.eloNet} dim={rank == null} />
                      )}
                    </td>
                    <td className="hidden whitespace-nowrap text-muted @xl:table-cell">
                      <span className="text-success">{r.wins}</span> –{" "}
                      {r.losses}
                    </td>
                    <td>
                      <button
                        type="button"
                        aria-haspopup="dialog"
                        aria-label={`Ladder details for ${r.name}`}
                        ref={r.userId === returning ? returnButton : null}
                        title={`View ${r.name}’s performance and games`}
                        onClick={() => setDetail(r.userId)}
                        className="inline-flex min-h-11 w-full items-center justify-center gap-0.5 rounded-lg px-0.5 text-xs text-info transition-colors hover:bg-surface-3 @xl:gap-1 @xl:px-2"
                      >
                        {"recentElo" in r && r.recentElo ? <EloLine points={r.recentElo} /> : <span>View</span>}
                        <span aria-hidden className="text-base @max-xs:hidden">›</span>
                      </button>
                    </td>
                    <td className="hidden px-3 @xl:table-cell">
                      {pct}%
                      <div className="mt-1 h-1 overflow-hidden rounded-full bg-line">
                        <div
                          className="h-full rounded-full bg-success/80"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </td>
                    <td className="hidden text-muted @2xl:table-cell">
                      {r.games}
                    </td>
                    {"form" in r ? (
                      <>
                        <td className="hidden align-middle @2xl:table-cell">
                          <FormStrip
                            form={r.form}
                            size={5}
                            className="align-middle"
                          />
                        </td>
                        <td
                          className={cn(
                            "hidden font-medium @4xl:table-cell",
                            r.streak > 0 ? "text-success" : "text-danger-soft",
                          )}
                        >
                          {r.streak
                            ? `${r.streak > 0 ? "W" : "L"}${Math.abs(r.streak)}`
                            : "—"}
                        </td>
                        <td className="hidden text-muted @6xl:table-cell">
                          {duel ? number.format(r.peak) : r.peak}
                        </td>
                      </>
                    ) : null}
                    <td>
                      <button
                        type="button"
                        aria-label={`Follow ${r.name}`}
                        title={`${saved.has(r.userId) ? "Unfollow" : "Follow"} ${r.name}`}
                        aria-pressed={saved.has(r.userId)}
                        disabled={!ready}
                        onClick={() => save(r)}
                        className={cn(
                          "inline-flex h-11 w-full max-w-11 items-center justify-center rounded-lg hover:bg-surface-3 hover:text-accent focus-visible:-outline-offset-2",
                          saved.has(r.userId) ? "text-accent" : "text-muted",
                        )}
                      >
                        <Star filled={saved.has(r.userId)} />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : null}
      </div>
      {selected && (
        <LadderDetail
          row={selected.row}
          rank={selected.rank}
          duel={duel}
          viewer={meId}
          past={past}
          progress={past ? "Final standings" : ladderProgress(selected.row, selected.rank, rows, rankedCount)}
          locate={query || filtering || order !== "rank" ? () => locate(selected.row.userId) : undefined}
          dismiss={() => setDetail(null)}
        />
      )}
      {pages > 1 ? (
        <div className="flex flex-wrap items-center justify-center gap-1 border-t border-line px-2 py-3 text-sm sm:justify-end sm:gap-2 sm:px-4">
          <button
            type="button"
            className={cn("min-h-11 px-1 text-info hover:underline sm:px-2", !all && "mr-auto")}
            onClick={() => goTo(0, controls, !all)}
          >
            {all ? "Show 10 per page" : `Show all ${matches.length}`}
          </button>
          {!all ? (
            <div className="flex items-center gap-1 sm:gap-2">
              <button
                type="button"
                disabled={!current}
                className={buttonClasses("secondary", "sm", "min-h-11 min-w-11")}
                onClick={() => goTo(current - 1)}
              >
                <span className="max-sm:sr-only">Previous</span>
                <svg aria-hidden className="size-4 sm:hidden" viewBox="0 0 16 16" fill="none">
                  <path d="m10 3-5 5 5 5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
              <select
                aria-label={`Page of ${label}`}
                disabled={!interactive}
                value={current}
                onChange={(e) => goTo(Number(e.target.value))}
                className="h-11 rounded-lg border border-line bg-surface-2 px-1 sm:px-2"
              >
                {Array.from({ length: pages }, (_, i) => (
                  <option key={i} value={i}>
                    {i + 1} of {pages}
                  </option>
                ))}
              </select>
              <button
                type="button"
                disabled={current + 1 >= pages}
                className={buttonClasses("secondary", "sm", "min-h-11 min-w-11")}
                onClick={() => goTo(current + 1)}
              >
                <span className="max-sm:sr-only">Next</span>
                <svg aria-hidden className="size-4 sm:hidden" viewBox="0 0 16 16" fill="none">
                  <path d="m6 3 5 5-5 5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </>
  );
}
