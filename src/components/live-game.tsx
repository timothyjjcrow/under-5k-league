"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";
import { HeroIcon } from "@/components/hero-icon";
import { SiteResult } from "@/components/tv-spoilers";
import { heroById } from "@/lib/heroes";
import {
  goldLeadText,
  LIVE_GAME_IDLE_MS,
  LIVE_GAME_REFRESH_MS,
  NOTHING_LIVE,
  liveClock,
  liveGameWindow,
  type LiveAnswer,
  type LiveGame,
  type LiveInhouseGame,
  type LiveSide,
} from "@/lib/live-game";
import { cn } from "@/lib/utils";

const READ_TIMEOUT_MS = 12_000;
/** Unanswered this many times in a row, a score is too old to show as live. */
const MISSES_SHOWN = 4;

// One loop per page however many series it shows, and none once they unmount.
let answer: LiveAnswer | null = null;
let misses = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
let reading = false;
const readers = new Set<() => void>();
const windows = new Map<symbol, { opensAt: number; closesAt: number }>();

function publish(next: LiveAnswer | null) {
  answer = next;
  for (const notify of readers) notify();
}

function schedule(ms: number) {
  if (timer) clearTimeout(timer);
  timer = windows.size ? setTimeout(read, ms) : null;
}

async function read() {
  timer = null;
  if (reading || !windows.size) return;
  const now = Date.now();
  const spans = [...windows.values()].filter((span) => span.closesAt > now);
  if (!spans.length) return publish(NOTHING_LIVE);
  const opensAt = Math.min(...spans.map((span) => span.opensAt));
  // setTimeout can't hold a month; a page open that long just looks again.
  if (opensAt > now) return schedule(Math.min(opensAt - now, 3_600_000));
  if (document.visibilityState === "hidden") return; // onVisible reads.
  reading = true;
  try {
    const res = await fetch("/api/live", { signal: AbortSignal.timeout(READ_TIMEOUT_MS) });
    if (!res.ok) throw new Error("unavailable");
    // A page can outlive a release: the server before this one sent no inhouse.
    const next = (await res.json()) as Partial<LiveAnswer>;
    misses = 0;
    publish({ games: next.games ?? {}, inhouse: next.inhouse ?? {} });
  } catch {
    if (++misses >= MISSES_SHOWN) publish(NOTHING_LIVE);
  } finally {
    reading = false;
  }
  const live = answer && Object.keys(answer.games).length + Object.keys(answer.inhouse).length > 0;
  schedule(live ? LIVE_GAME_REFRESH_MS : LIVE_GAME_IDLE_MS);
}

function onVisible() {
  if (document.visibilityState === "visible") void read();
}

/** The last answer, kept fresh between these times; null before the first. */
function useLiveAnswer(opensAt: number, closesAt: number): LiveAnswer | null {
  useEffect(() => {
    if (closesAt <= opensAt) return;
    const id = Symbol();
    if (!windows.size) document.addEventListener("visibilitychange", onVisible);
    windows.set(id, { opensAt, closesAt });
    // Rows mount together: one read serves them all.
    schedule(0);
    return () => {
      windows.delete(id);
      if (windows.size) return;
      document.removeEventListener("visibilitychange", onVisible);
      if (timer) clearTimeout(timer);
      timer = null;
      answer = null;
      misses = 0;
    };
  }, [opensAt, closesAt]);
  return useSyncExternalStore(
    (notify) => { readers.add(notify); return () => { readers.delete(notify); }; },
    () => answer,
    () => null,
  );
}

function useLiveGame(matchId: string, kickoffMs: number, initial: LiveGame | null): LiveGame | null {
  const { opensAt, closesAt } = liveGameWindow(kickoffMs);
  const now = useLiveAnswer(opensAt, closesAt);
  return now ? now.games[matchId] ?? null : initial;
}

/** The live score of an inhouse game or 1v1 while it is being played. */
export function useLiveInhouse(id: string, playing: boolean): LiveInhouseGame | null {
  const now = useLiveAnswer(0, playing ? Infinity : 0);
  return playing ? now?.inhouse[id] ?? null : null;
}

type LiveProps = {
  matchId: string;
  kickoffMs: number;
  /** What the server already knew, so a warm page doesn't grow after loading. */
  initial: LiveGame | null;
  home: string;
  away: string;
};

const PULSE = (
  <span aria-hidden className="relative flex h-2 w-2 shrink-0">
    <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-danger opacity-75 motion-reduce:animate-none" />
    <span className="relative inline-flex h-2 w-2 rounded-full bg-danger" />
  </span>
);

/** The match page's live card: the clock, kills, who plays what, and an old gold lead. */
export function LiveGameCard({ gameNumber, ...props }: LiveProps & { gameNumber: number | null }) {
  const game = useLiveGame(props.matchId, props.kickoffMs, props.initial);
  if (!game) return null;
  const gold = goldLeadText(game.gold);
  const lead = gold ? `${gold.home ? props.home : props.away} ${gold.text}` : null;
  return (
    <SiteResult>
      <section
        data-live-game
        aria-label="Live game"
        className="@container overflow-hidden rounded-[var(--radius)] border border-danger/40 bg-surface"
      >
        <header className={cn("flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-sm", !game.drafting && "border-b border-line-soft")}>
          <h2 className="flex items-center gap-2 font-semibold">{PULSE}{gameNumber ? `Game ${gameNumber}, live` : "Live"}</h2>
          <span className="font-mono tabular-nums">{liveClock(game)}</span>
          <span className="ml-auto text-xs text-muted">{lead ?? "About a minute behind the game"}</span>
        </header>
        {game.drafting ? null : (
          <div className="grid grid-cols-1 @xl:grid-cols-2 @xl:divide-x @xl:divide-line-soft">
            <Side name={props.home} side={game.home} />
            <Side name={props.away} side={game.away} className="border-t border-line-soft @xl:border-t-0" />
          </div>
        )}
      </section>
    </SiteResult>
  );
}

function Side({ name, side, className }: { name: string; side: LiveSide; className?: string }) {
  return (
    <div className={cn("min-w-0 px-4 py-3", className)}>
      <h3 className="flex items-baseline gap-3">
        <span className="min-w-0 flex-1 truncate font-display text-lg">{name}</span>
        <span className="font-display text-3xl font-bold tabular-nums" aria-label={`${side.kills} kills`} role="img">{side.kills}</span>
      </h3>
      <ul className="mt-2 space-y-1.5 text-sm">
        {side.players.map((player, i) => {
          const hero = heroById(player.heroId);
          return (
            <li key={`${player.heroId}-${i}`} className="flex items-center gap-2.5">
              {hero ? <HeroIcon hero={hero} size={26} /> : <span aria-hidden className="h-6.5 w-6.5 shrink-0 rounded bg-surface-2" />}
              <span className="min-w-0 flex-1 truncate">{player.name ?? hero?.name ?? "Not on either roster"}</span>
              <span className="shrink-0 font-mono text-xs tabular-nums text-muted" role="img"
                aria-label={`${player.kills} kills, ${player.deaths} deaths, ${player.assists} assists`}>
                {player.kills}/{player.deaths}/{player.assists}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** One line for a list of series: "23:10 · 14–9 kills · +3.2k gold at 20:05". */
export function LiveGameLine(props: LiveProps) {
  const game = useLiveGame(props.matchId, props.kickoffMs, props.initial);
  const gold = useMemo(() => goldLeadText(game?.gold ?? null), [game]);
  if (!game) return null;
  return (
    <SiteResult>
      <p data-live-line className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs">
        {PULSE}
        <span className="font-mono tabular-nums">{liveClock(game)}</span>
        {game.drafting ? null : (
          <span>
            <span className="sr-only">{props.home} {game.home.kills} kills, {props.away} {game.away.kills} kills</span>
            <span aria-hidden className="font-semibold tabular-nums">{game.home.kills}–{game.away.kills} kills</span>
          </span>
        )}
        {gold ? <span className="text-muted">{gold.home ? props.home : props.away} {gold.text}</span> : null}
      </p>
    </SiteResult>
  );
}
