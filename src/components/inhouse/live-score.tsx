"use client";

import { HeroIcon } from "@/components/hero-icon";
import { useLiveInhouse } from "@/components/live-game";
import { heroById } from "@/lib/heroes";
import { goldLeadText, liveClock, type LiveInhouseGame } from "@/lib/live-game";
import { cn } from "@/lib/utils";

// Live scores in the inhouse room: the pieces that go into the rows and lines
// the room already has, so a game being played takes no more of the screen.

type Line = LiveInhouseGame["players"][string];

/** "12/3/9" beside the hero. */
export function LiveKda({ line, className }: { line: Line; className?: string }) {
  return (
    <span
      role="img"
      aria-label={`${line.kills} kills, ${line.deaths} deaths, ${line.assists} assists`}
      className={cn("shrink-0 font-mono text-[11px] tabular-nums text-muted lg:text-xs", className)}
    >
      {line.kills}/{line.deaths}/{line.assists}
    </span>
  );
}

export function LiveHero({ heroId, size = 20 }: { heroId: number; size?: number }) {
  const hero = heroById(heroId);
  return hero ? <HeroIcon hero={hero} size={size} /> : (
    <span aria-hidden style={{ width: size, height: size }} className="shrink-0 rounded-md bg-surface-2" />
  );
}

/** "Radiant +3.2k gold at 20:05", or that the score runs behind the game. */
export function liveGoldLine(game: LiveInhouseGame): string {
  const gold = goldLeadText(game.gold);
  return gold ? `${gold.home ? "Radiant" : "Dire"} ${gold.text}` : "About a minute behind the game";
}

/**
 * " · 23:10 · 14–9 kills" after a one-line mention of the game. With
 * `insteadOf`, the score takes that text's place once there is one, on a row
 * too short for both on a phone.
 */
export function LiveInhouseText({ id, playing = true, insteadOf }: {
  id: string;
  playing?: boolean;
  insteadOf?: string;
}) {
  const game = useLiveInhouse(id, playing);
  if (!game) return insteadOf ?? null;
  return (
    <span data-live-inhouse className="tabular-nums">
      {insteadOf ? <span className="sr-only">{"is live, "}</span> : " · "}
      {liveClock(game)}
      {game.drafting ? null : (
        <>
          <span className="sr-only">{`, Radiant ${game.kills[0]} kills, Dire ${game.kills[1]} kills`}</span>
          <span aria-hidden className="text-fg">{` · ${game.kills[0]}–${game.kills[1]} kills`}</span>
        </>
      )}
    </span>
  );
}

/** A 1v1's two heroes and scores on one line, in the order the card names them. */
export function LiveDuelLine({
  id,
  playing,
  players,
  className,
}: {
  id: string;
  playing: boolean;
  players: readonly { id: string; name: string }[];
  className?: string;
}) {
  const game = useLiveInhouse(id, playing);
  if (!game) return null;
  return (
    <div data-live-inhouse className={cn("flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1 text-xs", className)}>
      <span className="font-mono text-sm font-semibold tabular-nums">{liveClock(game)}</span>
      {game.drafting ? null : players.map((player) => {
        const line = game.players[player.id];
        return line ? (
          <span key={player.id} className="flex min-w-0 items-center gap-1.5">
            <LiveHero heroId={line.heroId} />
            <span className="sr-only">{player.name}</span>
            <LiveKda line={line} className="text-xs text-fg" />
          </span>
        ) : null;
      })}
      {game.drafting ? null : <span className="text-muted">{liveGoldLine(game)}</span>}
    </div>
  );
}
