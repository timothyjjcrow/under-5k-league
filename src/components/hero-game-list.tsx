"use client";

import { Fragment, useRef, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { Card, CardHeader, textLink } from "@/components/ui";
import { cn } from "@/lib/utils";

const FIELD =
  "min-w-0 max-w-full rounded-lg border border-line bg-surface-2/50 px-2 h-11 text-base text-fg outline-none focus:border-accent/60 sm:h-9 sm:text-sm";

function filterGames(player: string, result: string, build: string, jump = false) {
  const url = new URL(location.href);
  for (const [key, value] of Object.entries({ player, result, build })) {
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  }
  if (jump) {
    url.hash = "hero-games";
    history.pushState(null, "", url);
    document.getElementById("hero-games")?.scrollIntoView({ block: "start" });
    document.getElementById("hero-build-filter")?.focus({ preventScroll: true });
  } else history.replaceState(null, "", url);
}

/** A tally describes all the hero's games. Start a fresh selection so
 * the game count matches the button even after a player was selected. */
export function BuildButton({ id, name, children }: {
  id: string;
  name: string;
  children: ReactNode;
}) {
  const selected = useSearchParams().get("build") === id;
  return (
    <button
      type="button"
      aria-label={`Show games with ${name}`}
      aria-controls="hero-games"
      aria-pressed={selected}
      onClick={() => filterGames("", "", id, true)}
      className={cn("flex h-full min-h-11 w-full items-center gap-2 rounded-lg border px-2 py-2 text-left hover:border-info focus-visible:outline-2 focus-visible:outline-info",
        selected ? "border-accent bg-accent/10" : "border-line-soft bg-surface-2/50")}
    >
      {children}
    </button>
  );
}

/** Only the public filter keys cross this boundary. The item strips, stats
 * and match links in each row stay server rendered. */
export function HeroGameList({
  players,
  games,
  builds,
}: {
  players: { id: string; name: string }[];
  builds: { id: string; name: string }[];
  games: { id: string; playerId: string | null; won: boolean; builds: string[]; content: ReactNode }[];
}) {
  const params = useSearchParams();
  const player = players.find(p => p.id === params.get("player"))?.id ?? "";
  const result = ["win", "loss"].find(r => r === params.get("result")) ?? "";
  const build = builds.find(b => b.id === params.get("build"))?.id ?? "";
  const firstFilter = useRef<HTMLSelectElement>(null);
  const filtered = games.filter((game) =>
    (!player || game.playerId === player) && (!result || game.won === (result === "win")) &&
    (!build || game.builds.includes(build)),
  );
  const byPlayer = players.length > 1 || (players.length === 1 && games.some((g) => !g.playerId));
  const byResult = games.some((game) => game.won) && games.some((game) => !game.won);
  const active = player !== "" || result !== "" || build !== "";
  const wins = filtered.filter(g => g.won).length;

  return (
    <Card id="hero-games" className="scroll-mt-32">
      <CardHeader
        headingLevel={2}
        title="Games"
        subtitle={
          <span role="status">
            {active ? `${filtered.length} of ` : ""}
            {games.length} {games.length === 1 ? "game" : "games"}, newest first
            {active && filtered.length > 0 ? (
              <span className="ml-2 inline-flex gap-2 font-medium tabular-nums">
                <span className="text-success">{wins}W</span>
                <span className="text-danger-soft">{filtered.length - wins}L</span>
              </span>
            ) : null}
          </span>
        }
        action={byPlayer || byResult || builds.length > 0 ? (
          <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2 max-sm:w-full">
            {builds.length > 0 ? (
              <select
                ref={firstFilter}
                id="hero-build-filter"
                aria-label="Finished item"
                className={cn(FIELD, "basis-full sm:w-48 sm:basis-auto", build && "border-accent text-accent")}
                value={build}
                onChange={e => filterGames(player, result, e.target.value)}
              >
                <option value="">All builds</option>
                {builds.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            ) : null}
            {byPlayer ? (
              <select
                ref={builds.length ? undefined : firstFilter}
                className={`${FIELD} flex-1 basis-24 sm:w-48 sm:flex-none`}
                aria-label="Games by player"
                value={player}
                onChange={e => filterGames(e.target.value, result, build)}
              >
                <option value="">All players</option>
                {players.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
              </select>
            ) : null}
            {byResult ? (
              <select
                ref={byPlayer || builds.length ? undefined : firstFilter}
                className={FIELD}
                aria-label="Game result"
                value={result}
                onChange={e => filterGames(player, e.target.value, build)}
              >
                <option value="">All results</option>
                <option value="win">Wins</option>
                <option value="loss">Losses</option>
              </select>
            ) : null}
            {active ? (
              <button
                type="button"
                onClick={() => {
                  filterGames("", "", "");
                  firstFilter.current?.focus();
                }}
                className={textLink("min-h-10 text-sm font-medium")}
              >
                Clear filters
              </button>
            ) : null}
          </div>
        ) : undefined}
      />
      {filtered.length ? (
        <ol className="divide-y divide-line-soft">
          {filtered.map((game) => <Fragment key={game.id}>{game.content}</Fragment>)}
        </ol>
      ) : (
        <p className="p-4 text-sm text-muted">No games match these filters.</p>
      )}
    </Card>
  );
}
