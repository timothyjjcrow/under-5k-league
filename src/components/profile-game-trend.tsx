"use client";

import { SiteResult } from "@/components/tv-spoilers";
import { useSearchParams } from "next/navigation";
import Link from "@/components/app-link";
import { HeroIcon, LinkArrow, Sparkline } from "@/components/ui";
import { heroById } from "@/lib/heroes";
import { cn } from "@/lib/utils";

type Game = {
  id: string;
  match: string;
  round: string;
  heroId: number;
  opponent: string;
  won: boolean;
  kda: number;
  gpm?: number | null;
  hits?: number | null;
  net?: number | null;
};

const metrics = [
  ["kda", "KDA"], ["gpm", "Gold per minute"], ["hits", "Last hits"], ["net", "Net worth"],
] as const;
const size = 8;
const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 });

/** Only public game summaries cross the server boundary. Keep missing
 * economy values as gaps and keep the scale constant when paging back. */
export function ProfileGameTrend({ games }: { games: Game[] }) {
  const params = useSearchParams();
  const choices = metrics.filter(([key]) => games.some(game => game[key] != null));
  const [key, label] = choices.find(([m]) => params.get("metric") === m) ?? metrics[0];
  const requested = games.findIndex(game => game.id === params.get("point"));
  const index = requested < 0 ? games.length - 1 : requested;
  const game = games[index];
  const hero = heroById(game.heroId);
  const end = games.length - Math.floor((games.length - index - 1) / size) * size;
  const start = Math.max(0, end - size);
  const max = games.reduce((highest, item) => Math.max(highest, item[key] ?? 0), 1);
  const format = (item: Game) => item[key] == null ? "—" : number.format(item[key]);
  function choose(i: number, metric: string = key) {
    const url = new URL(location.href);
    url.searchParams.set("point", games[i].id);
    url.searchParams.set("metric", metric);
    history.replaceState(null, "", url);
  }
  const showArrows = games.length > size;
  const chart = (
    <section aria-label="Game trends" className="rounded-xl border border-line bg-bg/40 p-3">
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <h4 className="font-semibold text-sm">{label} by game</h4>
        {choices.length > 1 && (
          <select aria-label="Game metric" value={key} onChange={e => choose(index, e.target.value)}
            className="h-11 min-w-0 max-w-full rounded-lg border border-line bg-surface-2 px-2 text-sm sm:h-9">
            {choices.map(([id, title]) => <option key={id} value={id}>{title}</option>)}
          </select>
        )}
      </div>
      {showArrows && (
        <div className="flex flex-wrap items-center justify-between gap-x-2 text-xs">
          <button type="button" disabled={start === 0} onClick={() => choose(start - 1)}
            className="min-h-11 text-info disabled:text-muted">← Older</button>
          <span className="text-muted">{start + 1}–{end} of {games.length}</span>
          <button type="button" disabled={end === games.length} onClick={() => choose(end + size - 1)}
            className="min-h-11 text-info disabled:text-muted">Newer →</button>
        </div>
      )}
      <div role="group" aria-label="Select a game, oldest first" className="mt-2 flex gap-0.5 bg-[linear-gradient(var(--color-line-soft)_1px,transparent_1px)] bg-[size:100%_25%]">
        {games.slice(start, end).map((item, i) => {
          const active = item === game;
          const value = item[key];
          const description = [item.round, heroById(item.heroId)?.name, "vs " + item.opponent,
            item.won ? "Win" : "Loss", label + " " + (value == null ? "unrecorded" : format(item))].join(" · ");
          return (
            <button type="button" key={item.id} aria-pressed={active} aria-label={description} title={description}
              className={cn("flex min-w-0 flex-1 flex-col items-center rounded-md border py-1 hover:bg-surface-2",
                active ? "border-accent bg-accent/10" : "border-transparent")}
              onClick={() => choose(start + i)}>
              <span className="flex h-20 w-full max-w-10 items-end justify-center">
                {value == null ? "—" : (
                  <span className={cn("w-3/5 rounded-t-sm",
                    item.won ? "bg-linear-to-t from-success/40 to-success" : "bg-linear-to-t from-danger/40 to-danger-soft")}
                    style={{ height: value ? Math.max(2, 100 * value / max) + "%" : "1px" }}/>
                )}
              </span>
              <span aria-hidden className={cn("mt-1 text-xs font-medium", item.won ? "text-success" : "text-danger-soft")}>
                {item.won ? "W" : "L"}
              </span>
            </button>
          );
        })}
      </div>
      <div className="mt-1 flex justify-between text-xs text-muted">
        <span>Game {start + 1}</span>
        <span>{end === games.length ? "Latest" : "Game " + end}</span>
      </div>
      <div aria-live="polite" aria-atomic="true">
        <Link href={`/matches/${game.match}#game-${game.id}`}
          className="mt-3 flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-lg bg-surface-2 px-2.5 py-2 text-sm hover:ring-1 hover:ring-info">
          {hero && <HeroIcon hero={hero} size={28} />}
          <span className="min-w-0 flex-1 basis-24 [overflow-wrap:anywhere]">
            <strong>{hero?.name ?? "Hero " + game.heroId}</strong>
            <span className="block text-xs text-muted">{game.round} vs {game.opponent}</span>
          </span>
          <span className="ml-auto text-right">
            <strong className="block font-display text-lg tabular-nums">{format(game)}</strong>
            <span className="text-xs text-info">Box score <LinkArrow /></span>
          </span>
        </Link>
      </div>
      {showArrows && (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
          Career KDA · {games.length} games
          <Sparkline values={games.map(item => item.kda)} width={140} height={28} />
        </div>
      )}
    </section>
  );
  return <SiteResult>{chart}</SiteResult>;
}
