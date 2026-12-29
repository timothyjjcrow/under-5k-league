"use client";

// One list of the record book (player records, or match records). Each row
// is the record; its toggle opens the marks that came next, so the book shows
// how close the chasers are. The server maps every mark to plain display
// values (records/page.tsx); this component only opens and closes rows.

import { SiteResult } from "@/components/tv-spoilers";
import { useId, useState } from "react";
import { useSearchParams } from "next/navigation";
import Link from "@/components/app-link";
import { Avatar, PlayerLink, textLink } from "@/components/ui";
import { HeroIcon } from "@/components/hero-icon";
import type { Hero } from "@/lib/heroes";
import { cn } from "@/lib/utils";

export type RecordListMark = {
  /** The mark with its unit: "14", "674 GPM", "54m 49s". */
  value: string;
  matchId: string;
  gameId?: string;
  /** A player record's holder; `id` is null once their profile is gone. */
  player?: {
    id: string | null;
    name: string;
    avatar: string | null;
    isViewer: boolean;
    hero: Hero | null;
    heroHref: string | null;
    heroName: string;
  };
  /** A match record's fixture and final kill score. */
  game?: { home: string; away: string } | { home: null; away: null };
  score?: string;
  /** The mark's season, named only in the all-time book. */
  season: string | null;
};

export type RecordListRow = {
  key: string;
  title: string;
  emoji: string;
  /** Best first: the record, then the marks behind it. */
  marks: RecordListMark[];
};

// One grid for the record and the marks under it. Phone: title and value on
// the first line, who and the match link on the second, the toggle beside
// both. sm and up: one line, with the title track wide enough for the longest
// titles ("Most tower damage", "Most kills in defeat") beside their emoji.
const ROW =
  "grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 sm:grid-cols-[11rem_6rem_minmax(0,1fr)_auto] md:grid-cols-[13rem_7rem_minmax(0,1fr)_auto]";
// The toggle sits beside the grid, not in it, so the four cells place
// themselves the same way on a record and on the marks under it.
const LINE = "flex items-center gap-x-1 pl-4 pr-1.5";
const TOGGLE_SLOT = "h-11 w-11 shrink-0";
const WHO = "flex min-w-0 items-center gap-2 text-sm";
// justify-self-end: on a phone every row is its own grid, so the auto track
// is as wide as that row's value ("674 GPM") and a left-aligned link sat at a
// different x on every row.
const MATCH_LINK = textLink("shrink-0 justify-self-end text-xs font-semibold");

const ORDINAL = ["1st", "2nd", "3rd", "4th", "5th", "6th", "7th", "8th"];

function matchHref(mark: RecordListMark) {
  return `/matches/${mark.matchId}${mark.gameId ? `#game-${mark.gameId}` : ""}`;
}

/** Find a player's marks without opening every category. Each result keeps
 * its original place and match, including repeated appearances on one list. */
export function PlayerRecords({ rows }: { rows: RecordListRow[] }) {
  const params = useSearchParams();
  type Holder = { id: string; name: string; viewer: boolean; firsts: number };
  const holders = new Map<string, Holder>();
  const marks = rows.flatMap(row => row.marks.map((mark, place) => ({ row, place, mark })));
  for (const { mark: { player }, place } of marks) {
    if (!player?.id) continue;
    const holder = holders.get(player.id) ?? {
      id: player.id, name: player.name, viewer: player.isViewer, firsts: 0,
    };
    if (place === 0) holder.firsts += 1;
    holders.set(player.id, holder);
  }
  const players = [...holders.values()].sort((a, b) =>
    Number(b.viewer) - Number(a.viewer) || a.name.localeCompare(b.name),
  );
  const leaders = players.filter(p => p.firsts > 1).sort((a, b) => b.firsts - a.firsts);
  const selected = holders.get(params.get("player") ?? "");
  function choose(id: string) {
    const url = new URL(location.href);
    if (id) url.searchParams.set("player", id);
    else url.searchParams.delete("player");
    history.replaceState(null, "", url);
  }
  const results = selected ? marks.filter(entry => entry.mark.player?.id === selected.id) : [];
  const counts = (p: Holder) => `${p.firsts} ${p.firsts === 1 ? "record" : "records"}`;
  return (
    <>
      {players.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2 border-b border-line bg-gradient-to-r from-accent/[0.07] to-surface-2/75 px-3 py-2.5">
          <label className="flex min-w-0 flex-wrap items-center gap-2 text-sm font-medium max-sm:w-full">
            Top five by player
            <select value={selected?.id ?? ""} onChange={e => choose(e.target.value)}
              className="h-11 min-w-0 flex-1 rounded-lg border border-line bg-surface px-2 text-base sm:h-10 sm:w-52 sm:flex-none sm:text-sm">
              <option value="">All players</option>
              {players.map(p => (
                <option key={p.id} value={p.id}>{p.viewer ? "You · " : ""}{p.name}</option>
              ))}
            </select>
          </label>
          {selected ? (
            <>
              <span role="status" className="text-xs text-muted">{counts(selected)} · {results.length} top-five {results.length === 1 ? "finish" : "finishes"}</span>
              <button type="button" className={textLink("ml-auto min-h-10 text-sm")} onClick={() => choose("")}>Clear</button>
            </>
          ) : leaders.map(p => (
            <button key={p.id} type="button" onClick={() => choose(p.id)}
              className="flex min-h-10 min-w-0 items-center gap-2 rounded-lg border border-line bg-surface px-2 text-xs font-medium hover:border-accent">
              <span className="truncate">{p.name}</span>
              <span className="shrink-0 text-accent">{counts(p)}</span>
            </button>
          ))}
        </div>
      ) : null}
      {selected ? (
        <ul className="divide-y divide-line-soft">
          {results.map(({ row, place, mark }) => (
            <li key={`${row.key}-${place}`} className={cn(ROW, "px-4 py-3")}>
              <span className="min-w-0 text-sm font-medium">
                <span className={cn("mr-1.5 font-bold", place ? "text-muted" : "text-accent")}>{ORDINAL[place]}</span>
                {row.title}
                {mark.season ? <span className="block text-xs text-muted">{mark.season}</span> : null}
              </span>
              <span className="text-right font-display text-lg font-semibold sm:text-left">{mark.value}</span>
              <MarkWho mark={mark} />
              <Link href={matchHref(mark)} className={MATCH_LINK}>Match →</Link>
            </li>
          ))}
        </ul>
      ) : <RecordList rows={rows} />}
    </>
  );
}

export function RecordList({ rows }: { rows: RecordListRow[] }) {
  const [openKey, setOpenKey] = useState<string | null>(null);
  const listId = useId();
  return (
    <ul className="divide-y divide-line-soft">
      {rows.map((row) => {
        const [record, ...chasers] = row.marks;
        const open = openKey === row.key;
        const panelId = `${listId}-${row.key}`;
        return (
          <li key={row.key}>
            <div className={cn(LINE, "py-1.5 sm:py-0.5")}>
              <div className={ROW}>
                <span className="min-w-0">
                  <span className="block text-sm font-semibold">
                    <span aria-hidden="true">{row.emoji} </span>
                    {row.title}
                  </span>
                  {record.season ? (
                    <span className="block truncate text-xs text-muted">{record.season}</span>
                  ) : null}
                </span>
                <span className="text-right font-display text-lg font-bold tabular-nums text-accent sm:text-left">
                  {record.value}
                </span>
                <MarkWho mark={record} />
                <Link href={matchHref(record)} className={MATCH_LINK}>
                  Match →
                </Link>
              </div>
              {chasers.length > 0 ? (
                <button
                  type="button"
                  aria-expanded={open}
                  aria-controls={panelId}
                  aria-label={`${open ? "Hide" : "Show"} the next best: ${row.title}`}
                  onClick={() => setOpenKey(open ? null : row.key)}
                  className={cn(
                    TOGGLE_SLOT,
                    "grid place-items-center rounded-lg text-muted hover:bg-surface-2/70 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60",
                  )}
                >
                  <svg
                    aria-hidden
                    viewBox="0 0 16 16"
                    fill="none"
                    className={cn(
                      "h-4 w-4 transition-transform motion-reduce:transition-none",
                      open && "rotate-180",
                    )}
                  >
                    <path
                      d="m4 6 4 4 4-4"
                      stroke="currentColor"
                      strokeWidth="1.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </svg>
                </button>
              ) : (
                <span className={TOGGLE_SLOT} />
              )}
            </div>
            {open ? (
              <ol
                id={panelId}
                aria-label={`Next best: ${row.title}`}
                className="border-t border-line-soft bg-surface-2/30 py-1"
              >
                {chasers.map((mark, index) => (
                  <li key={`${mark.matchId}-${index}`} className={cn(LINE, "py-2 sm:py-1.5")}>
                    <div className={ROW}>
                      <span className="min-w-0 pl-6 text-xs font-medium uppercase tracking-wide text-muted">
                        {ORDINAL[index + 1] ?? `${index + 2}th`}
                        {mark.season ? (
                          <span className="block truncate font-normal normal-case tracking-normal">{mark.season}</span>
                        ) : null}
                      </span>
                      <span className="text-right text-sm font-semibold tabular-nums sm:text-left">
                        {mark.value}
                      </span>
                      <MarkWho mark={mark} />
                      <Link href={matchHref(mark)} className={MATCH_LINK}>
                        Match →
                      </Link>
                    </div>
                    <span className="w-11 shrink-0" />
                  </li>
                ))}
              </ol>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

function MarkWho({ mark }: { mark: RecordListMark }) {
  const { player, game } = mark;
  if (player) {
    return (
      <span className={WHO}>
        <Avatar name={player.name} src={player.avatar} size={24} className="shrink-0 max-[380px]:hidden" />
        {player.id ? (
          <PlayerLink userId={player.id} className="truncate font-medium">
            {player.name}
          </PlayerLink>
        ) : (
          <span className="truncate font-medium text-muted">{player.name}</span>
        )}
        {player.isViewer ? (
          <span className="shrink-0 rounded bg-info/15 px-1.5 py-0.5 text-xs font-semibold uppercase tracking-wide text-info-soft">
            You
          </span>
        ) : null}
        {player.hero && player.heroHref ? (
          <Link
            href={player.heroHref}
            className={textLink("flex min-w-6 shrink-0 items-center gap-1.5 text-muted hover:text-info")}
            title={player.heroName}
          >
            <span aria-hidden="true" className="flex">
              <HeroIcon hero={player.hero} size={24} />
            </span>
            <span className="sr-only lg:not-sr-only">{player.heroName}</span>
          </Link>
        ) : (
          <span className="text-xs text-muted">{player.heroName}</span>
        )}
      </span>
    );
  }
  return (
    <span className={cn(WHO, "text-muted")}>
      {/* The matchup is which game this was, so a phone wraps long names
          instead of cutting them; from sm each team truncates on its own.
          The kill score follows the names, wherever they end. */}
      {game?.home != null ? (
        <span className="flex min-w-0 flex-wrap gap-x-1 text-fg [overflow-wrap:anywhere]">
          <span className="min-w-0 max-w-full sm:truncate">{game.home}</span>
          <span className="min-w-0 max-w-full sm:truncate">
            <span className="text-muted">vs</span> {game.away}
          </span>
          <SiteResult>
            {mark.score ? <span className="shrink-0 tabular-nums text-muted">({mark.score})</span> : null}
          </SiteResult>
        </span>
      ) : (
        <span className="min-w-0 truncate text-fg">
          League match <SiteResult>{mark.score ? <span className="tabular-nums text-muted">({mark.score})</span> : null}</SiteResult>
        </span>
      )}
    </span>
  );
}
