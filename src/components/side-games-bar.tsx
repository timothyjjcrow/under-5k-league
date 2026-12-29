import { Suspense, type ReactNode } from "react";
import type { Season } from "@prisma/client";
import Link from "@/components/app-link";
import { loadFantasyScoreLine, loadPickemScoreLine } from "@/lib/side-game-scores-service";
import { cn } from "@/lib/utils";

type Game = "pickem" | "fantasy";
const GAMES = [
  { key: "pickem", href: "/pickem", icon: "🔮", label: "Pick'em" },
  { key: "fantasy", href: "/fantasy", icon: "🧙", label: "Fantasy" },
] as const;

async function OtherScore({ game, season, viewerId, draftStatus }: {
  game: Game; season: Season; viewerId: string | null; draftStatus?: string | null;
}) {
  const load = game === "pickem" ? loadPickemScoreLine : loadFantasyScoreLine;
  return load(season, viewerId, draftStatus);
}

/**
 * Side games is one page with two games (2026-12-28): both sit at its top
 * with the viewer's score in each, and the open one fills the page. The page
 * already knows its own score; the other one's streams in.
 */
export function SideGamesBar({ active, score, season, linked, viewerId, draftStatus, children }: {
  active: Game;
  /** The open game's own line (side-game-scores.ts). */
  score: ReactNode;
  season: Season;
  /** The address names its season, so the other game opens on it too. */
  linked: boolean;
  viewerId: string | null;
  draftStatus?: string | null;
  /** The season picker, which may render nothing. */
  children?: ReactNode;
}) {
  const query = linked ? "?" + new URLSearchParams({ season: season.id }) : "";
  return (
    <div className="flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between lg:gap-4">
      <nav aria-label="Side games" className="grid min-w-0 auto-cols-fr grid-flow-col gap-1 rounded-xl border border-line bg-surface p-1 lg:w-[34rem]">
        {GAMES.map((game) => {
          const current = game.key === active;
          return (
            <Link
              key={game.key}
              href={game.href + query}
              aria-current={current ? "page" : undefined}
              className={cn(
                "flex min-h-14 min-w-0 items-center gap-2.5 rounded-lg px-3 py-2 transition-colors hover:no-underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60",
                current ? "bg-accent/10 ring-1 ring-inset ring-accent/50" : "hover:bg-surface-2/70",
              )}
            >
              <span aria-hidden className="text-xl leading-none">{game.icon}</span>
              <span className="min-w-0">
                <span className={cn("block font-semibold leading-tight", current ? "text-accent" : "text-fg")}>{game.label}</span>
                <span className="block text-xs leading-snug text-muted tabular-nums">
                  {current ? score : (
                    <Suspense fallback={"\u00a0"}>
                      <OtherScore game={game.key} season={season} viewerId={viewerId} draftStatus={draftStatus} />
                    </Suspense>
                  )}
                </span>
              </span>
            </Link>
          );
        })}
      </nav>
      {children}
    </div>
  );
}

/** Nothing to play yet this season: the page holds the last one's results. */
export function LastSeasonNote({ waiting, showing, opens }: { waiting: Season; showing: Season; opens: string }) {
  return (
    <p className="rounded-xl border border-line bg-surface px-4 py-3 text-sm text-muted">
      <strong className="text-fg">{waiting.name} {opens}.</strong>{" "}
      Until then, these are the results from {showing.name}.
    </p>
  );
}
