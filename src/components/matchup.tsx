import type { ReactNode } from "react";
import { TeamCrest } from "@/components/ui";
import { cn } from "@/lib/utils";

// Who plays whom, the same way everywhere: the two teams face each other
// around the score. Schedule's cards and closed rounds, Home's lone series
// and upset, and GGD2L TV's fixtures all draw this, so a reader learns one
// picture. Markup only: the caller decides what a spoiler setting hides and
// passes no result while it does.

export type MatchupTeam = { id: string; name: string; logoUrl?: string | null };

/** How the series ended. Null while it is open, or while results are hidden. */
export type MatchupResult = "home" | "away" | "draw" | null;

export function matchupResult(m: { homeWin: boolean; awayWin: boolean }): MatchupResult {
  return m.homeWin ? "home" : m.awayWin ? "away" : "draw";
}

/**
 * The series score. The winner's figure is gold and the loser's is dim, as on
 * the match page, so the side that won reads before either name does.
 */
export function SeriesScore({
  home,
  away,
  result,
  live = false,
  className,
}: {
  home: number;
  away: number;
  result: MatchupResult;
  live?: boolean;
  className?: string;
}) {
  const tone = (side: "home" | "away") =>
    live
      ? "text-danger-soft"
      : result === side
        ? "text-accent"
        : result && result !== "draw"
          ? "text-muted"
          : "text-fg";
  return (
    <span className={cn("whitespace-nowrap font-display font-semibold leading-none tabular-nums", className)}>
      <span className={tone("home")}>{home}</span>
      <span className="mx-[0.2em] font-normal text-muted">–</span>
      <span className={tone("away")}>{away}</span>
    </span>
  );
}

export function Matchup({
  home,
  away,
  result = null,
  layout = "card",
  homeNote,
  awayNote,
  children,
  className,
}: {
  home: MatchupTeam;
  away: MatchupTeam;
  result?: MatchupResult;
  /**
   * "card": each logo above its name, either side of the score. "compact":
   * the same, smaller, for tiles two or three across on Home. "line": one
   * row with the logos next to the score, for a list of results.
   */
  layout?: "card" | "compact" | "line";
  /** Under each team's name: its place, its check-ins, what it plays for. */
  homeNote?: ReactNode;
  awayNote?: ReactNode;
  /** Between the teams: the score, or "vs" and the kickoff. */
  children: ReactNode;
  className?: string;
}) {
  const line = layout === "line";
  const compact = layout === "compact";
  const side = (team: MatchupTeam, at: "home" | "away", note: ReactNode) => {
    const lost = result != null && result !== "draw" && result !== at;
    const won = result === at;
    return (
      <div
        className={cn(
          "flex min-w-0",
          line
            ? cn("items-center gap-2 sm:gap-2.5", at === "home" ? "flex-row-reverse text-right" : "text-left")
            : cn("flex-col items-center text-center", compact ? "gap-1.5" : "gap-2"),
        )}
      >
        <TeamCrest
          name={team.name}
          seed={team.id}
          logoUrl={team.logoUrl}
          size={line ? 32 : compact ? 40 : 56}
          className={cn(line || compact ? "rounded-lg" : "rounded-xl", lost && "opacity-70")}
        />
        <div className={cn("min-w-0", !line && "w-full")}>
          <span
            className={cn(
              "block leading-tight [overflow-wrap:anywhere]",
              line || compact ? "text-sm" : "text-[15px]",
              lost ? "text-muted" : won || !line ? "font-semibold text-fg" : "text-fg",
            )}
          >
            {team.name}
          </span>
          {note}
        </div>
      </div>
    );
  };
  return (
    <div
      className={cn(
        // The width is capped, so in a wide row the teams stay beside the
        // score instead of drifting to the two edges.
        "mx-auto grid w-full grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] gap-x-2 sm:gap-x-3",
        line ? "max-w-2xl items-center" : "max-w-lg items-start",
        className,
      )}
    >
      {side(home, "home", homeNote)}{" "}
      <div
        className={cn(
          "flex min-w-14 flex-col items-center justify-center text-center",
          // As tall as the logos, so the score sits level with them.
          !line && (compact ? "min-h-10" : "min-h-14"),
        )}
      >
        {children}
      </div>{" "}
      {side(away, "away", awayNote)}
    </div>
  );
}
