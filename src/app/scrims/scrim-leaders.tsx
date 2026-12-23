"use client";

import { useRef, useState } from "react";
import { buttonClasses, KDA, PlayerLink } from "@/components/ui";

export type ScrimLeader = {
  userId: string | null;
  name: string;
  games: number;
  wins: number;
  kills: number;
  deaths: number;
  assists: number;
};

const METRICS = {
  contributions: "Kills + assists",
  wins: "Wins",
  games: "Games played",
  kills: "Kills",
  assists: "Assists",
} as const;
type Metric = keyof typeof METRICS;
const PAGE_SIZE = 10;

function score(player: ScrimLeader, metric: Metric) {
  return metric === "contributions" ? player.kills + player.assists : player[metric];
}

/** The server provides the original kills + assists order, also used to
 * break ties on the other columns. Searching preserves a player's rank. */
export function ScrimLeaders({ rows }: { rows: ScrimLeader[] }) {
  const [metric, setMetric] = useState<Metric>("contributions");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(0);
  const results = useRef<HTMLDivElement>(null);
  const term = search.trim().toLowerCase();
  const peak = Math.max(1, ...rows.map(row => score(row, metric)));
  const matches = [...rows]
    .sort((a, b) => score(b, metric) - score(a, metric))
    .map((player, index) => ({ player, rank: index + 1 }))
    .filter(({ player }) => !term || player.name.toLowerCase().includes(term));
  const lastPage = Math.max(0, Math.ceil(matches.length / PAGE_SIZE) - 1);
  const current = Math.min(page, lastPage);
  const first = current * PAGE_SIZE;
  const showing = matches.slice(first, first + PAGE_SIZE);
  const input = "min-h-11 min-w-0 w-full rounded-lg border border-line bg-surface-2 px-2 text-base text-fg sm:text-sm";
  const button = buttonClasses("secondary", "sm", "min-h-10 px-2");
  function turnTo(value: number) {
    setPage(value);
    results.current?.focus({ preventScroll: true });
    results.current?.scrollIntoView({ block: "nearest" });
  }
  return (
    <>
      <label className="block text-xs font-medium text-muted">
        Rank by
        <select
          value={metric}
          className={`${input} mt-1`}
          onChange={(event) => {
            setMetric(event.target.value as Metric);
            setPage(0);
          }}
        >
          {Object.entries(METRICS).map(([key, label]) => (
            <option key={key} value={key}>{label}</option>
          ))}
        </select>
      </label>
      <input
        type="search"
        value={search}
        aria-label="Find a scrim player"
        placeholder="Find a player…"
        className={input}
        onChange={(event) => {
          setSearch(event.target.value);
          setPage(0);
        }}
      />
      <div ref={results} tabIndex={-1} className="flex scroll-mt-24 items-center justify-between gap-2 pt-2 text-xs text-muted lg:scroll-mt-32">
        <span role="status">
          {matches.length ? `${first + 1}–${first + showing.length} of ${matches.length}` : "No players found"}
        </span>
        <span title="Kills / deaths / assists">K / D / A</span>
      </div>
      <ol aria-label="Scrim player rankings" className="divide-y divide-line-soft">
        {showing.map(({ player, rank }) => (
          <li key={rank} className="flex items-center gap-2 py-3 text-sm">
            <span className="text-xs tabular-nums text-muted">#{rank}</span>
            <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
              {player.userId ? (
                <PlayerLink userId={player.userId}>{player.name}</PlayerLink>
              ) : (
                <span className="font-medium">{player.name}</span>
              )}
              <p className="mt-0.5 text-xs text-muted">
                {player.wins} {player.wins === 1 ? "win" : "wins"} · {player.games} {player.games === 1 ? "game" : "games"}
              </p>
            </div>
            <div className="shrink-0 space-y-0.5 text-right">
              <div className="text-xs font-semibold tabular-nums text-accent">{score(player, metric)} {metric === "contributions" ? "K+A" : METRICS[metric].toLowerCase()}</div>
              <KDA className="text-xs" kills={player.kills} deaths={player.deaths} assists={player.assists} />
              <div aria-hidden className="h-1 w-full overflow-hidden rounded-full bg-line">
                <div className="h-full rounded-full bg-accent" style={{ width: `${score(player, metric) / peak * 100}%` }} />
              </div>
            </div>
          </li>
        ))}
      </ol>
      {matches.length === 0 ? (
        <button type="button" className={button} onClick={() => setSearch("")}>Clear search</button>
      ) : lastPage > 0 ? (
        <nav aria-label="Scrim ranking pages" className="flex items-center justify-between gap-2">
          <button type="button" className={button} disabled={current === 0} onClick={() => turnTo(current - 1)}>Previous</button>
          <select aria-label="Scrim rankings page" value={current}
            className="h-11 min-w-0 rounded-lg border border-line bg-surface-2 text-sm tabular-nums"
            onChange={event => turnTo(Number(event.target.value))}>
            {Array.from({ length: lastPage + 1 }, (_, i) => (
              <option key={i} value={i}>{i + 1} / {lastPage + 1}</option>
            ))}
          </select>
          <button type="button" className={button} disabled={current === lastPage} onClick={() => turnTo(current + 1)}>Next</button>
        </nav>
      ) : null}
    </>
  );
}
