import type { ComponentProps } from "react";
import { InhouseCareerCard } from "@/components/inhouse-career-card";
import { ProfileMatchSpotlight } from "@/components/profile-match-spotlight";
import type { PlayerSummary } from "@/lib/player-stats";
import { seriesRecordText, type SeriesRecordCounts } from "@/lib/team-matches";
import { cn } from "@/lib/utils";

function FormStat({
  label,
  value,
  hint,
  winRate,
  compact = false,
}: {
  label: string;
  value: string | number;
  hint?: string;
  winRate?: number;
  compact?: boolean;
}) {
  return (
    <div className="min-w-0 bg-surface px-3 py-4 sm:p-5">
      <dt className="text-xs font-medium text-muted">{label}</dt>
      <dd className="mt-2">
        <span
          className={cn(
            "block font-display font-bold leading-tight tabular-nums [overflow-wrap:anywhere]",
            compact ? "text-xl sm:text-2xl" : "text-3xl sm:text-4xl",
          )}
        >
          {value}
        </span>
        {hint ? <span className="mt-1 block text-xs text-muted">{hint}</span> : null}
        {winRate !== undefined ? (
          <span aria-hidden="true" className="mt-2 block h-1 overflow-hidden rounded-full bg-danger/60">
            <span className="block h-full bg-success" style={{ width: `${winRate}%` }} />
          </span>
        ) : null}
      </dd>
    </div>
  );
}

/**
 * The profile's first band: their league form in four figures, the match worth
 * opening next, and (for a player whose only record is inhouse) the inhouse
 * card. With no league games the heading is the one status line.
 */
export function ProfileOverview({
  hasLeagueGames,
  hasSeasonGames,
  seasonName,
  seasonSummary,
  careerSummary,
  streakLabel,
  team,
  featured,
  inhouseUserId,
  children,
}: {
  children?: React.ReactNode;
  hasLeagueGames: boolean;
  /** League games this active season, so the tiles show it over career. */
  hasSeasonGames: boolean;
  seasonName: string | undefined;
  seasonSummary: PlayerSummary;
  careerSummary: PlayerSummary;
  streakLabel: string | undefined;
  /** Their team this season, if drafted: the fourth tile. */
  team: {
    /** Its place in its table (its group's in a group season); 0 when unknown. */
    rank: number;
    /** "A", "B" in a group season: the tile reads "Group A rank". */
    groupKey: string | null;
    row: (SeriesRecordCounts & { points: number }) | undefined;
    /** Their playoff run, once the season has a bracket. */
    playoffTile: { value: string; hint: string } | null;
  } | null;
  featured: ComponentProps<typeof ProfileMatchSpotlight> | null;
  /** Set when the inhouse card leads the page instead of the career band. */
  inhouseUserId: string | null;
}) {
  // Stat tiles show the active season once it has games, career otherwise —
  // so veterans keep a record during SIGNUPS/DRAFT of a new season.
  const tiles = hasSeasonGames ? seasonSummary : careerSummary;
  const overviewItems =
    (hasLeagueGames ? 1 : 0) + (featured ? 1 : 0) + (inhouseUserId ? 1 : 0);
  return (
    <section
      id="player-overview"
      aria-label="Player overview"
      className="scroll-mt-40 space-y-3"
    >
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        {/* With no league games the heading IS the one status line: the
            signup details, pub form and inhouse record around it are what
            they do have. */}
        <h2
          className={cn(
            "font-display font-semibold",
            hasLeagueGames ? "text-2xl sm:text-3xl" : "text-xl text-muted",
          )}
        >
          {!hasLeagueGames
            ? "No league games yet"
            : hasSeasonGames
              ? "Season form"
              : "Career form"}
        </h2>
        {hasLeagueGames ? (
          <span className="text-xs text-muted">
            {hasSeasonGames ? seasonName : "All league seasons"}
          </span>
        ) : null}
      </div>
      {overviewItems > 0 ? (
        <div
          className={cn(
            "grid grid-cols-1 gap-4",
            overviewItems >= 2 && "@4xl:grid-cols-[minmax(0,1.6fr)_minmax(16rem,1fr)]",
          )}
        >
          {hasLeagueGames ? (
            <div className="flex min-w-0 flex-col justify-center overflow-hidden rounded-[var(--radius)] border border-line bg-surface">
              <dl className="grid grid-cols-2 gap-px bg-line-soft @3xl:grid-cols-[1fr_0.8fr_1.25fr_1fr]">
                {/* Games won and lost, not series: "Game record" keeps it
                    apart from the team's series record beside it. */}
                <FormStat
                  label={hasSeasonGames ? "Game record" : "Career game record"}
                  value={`${tiles.wins}–${tiles.losses}`}
                  winRate={tiles.winRate}
                  hint={
                    hasSeasonGames && careerSummary.games > seasonSummary.games
                      ? `${tiles.winRate}% · career ${careerSummary.wins}–${careerSummary.losses}`
                      : `${tiles.winRate}% win rate`
                  }
                />
                {/* The record beside it already adds up to the games played. */}
                {streakLabel ? (
                  <FormStat
                    label="Streak"
                    value={streakLabel.split(" ")[0]}
                    hint={streakLabel.includes("across") ? "Across seasons" : `${tiles.games} games played`}
                  />
                ) : (
                  <FormStat label="Games" value={tiles.games} />
                )}
                <FormStat
                  compact
                  label="Avg KDA"
                  value={`${tiles.avgKills}/${tiles.avgDeaths}/${tiles.avgAssists}`}
                  hint={`${tiles.kda} ratio`}
                />
                {team && team.playoffTile ? (
                  <FormStat
                    label="Playoffs"
                    value={team.playoffTile.value}
                    hint={team.playoffTile.hint}
                    // Long playoff round names share a narrow stat cell.
                    compact
                  />
                ) : team ? (
                  // In a group season the rank is the group's: the label
                  // names it, so "#2" keeps the tile's size on a phone.
                  <FormStat
                    label={team.groupKey ? `Group ${team.groupKey} rank` : "Team rank"}
                    value={team.rank > 0 ? `#${team.rank}` : "—"}
                    hint={
                      team.row
                        ? `${seriesRecordText(team.row)} · ${team.row.points} pts`
                        : undefined
                    }
                  />
                ) : (
                  <FormStat
                    label="Hero pool"
                    value={tiles.topHeroes.length}
                    hint={
                      hasSeasonGames && careerSummary.games > seasonSummary.games
                        ? `this season · ${careerSummary.topHeroes.length} career`
                        : "heroes played"
                    }
                  />
                )}
              </dl>
            </div>
          ) : null}

          {featured ? <ProfileMatchSpotlight {...featured} /> : null}
          {inhouseUserId ? <InhouseCareerCard userId={inhouseUserId} /> : null}
        </div>
      ) : null}
      {children}
    </section>
  );
}
