import type { ComponentProps } from "react";
import { InhouseCareerCard } from "@/components/inhouse-career-card";
import { CardStat } from "@/components/player-season-card";
import { ProfileMatchSpotlight } from "@/components/profile-match-spotlight";
import type { PlayerSummary } from "@/lib/player-stats";
import { seriesRecordText, type SeriesRecordCounts } from "@/lib/team-matches";
import { cn } from "@/lib/utils";

function FormStat({
  label,
  value,
  hint,
  winRate,
}: {
  label: string;
  value: string | number;
  hint?: string;
  winRate?: number;
}) {
  return (
    <CardStat label={label}>
      <span className="block font-display text-xl font-bold leading-none tabular-nums text-fg [overflow-wrap:anywhere]">
        {value}
      </span>
      {hint ? <span className="mt-1 block text-xs text-muted">{hint}</span> : null}
      {winRate !== undefined ? (
        <span aria-hidden="true" className="mt-1.5 block h-1 overflow-hidden rounded-full bg-danger/60">
          <span className="block h-full bg-success" style={{ width: `${winRate}%` }} />
        </span>
      ) : null}
    </CardStat>
  );
}

type FormFacts = {
  /** League games this active season, so the figures show it over career. */
  hasSeasonGames: boolean;
  seasonSummary: PlayerSummary;
  careerSummary: PlayerSummary;
  streakLabel: string | undefined;
  /** Their team this season, if drafted: the fourth figure. */
  team: {
    /** Its place in its table (its group's in a group season); 0 when unknown. */
    rank: number;
    /** "A", "B" in a group season: the figure reads "Group A rank". */
    groupKey: string | null;
    row: (SeriesRecordCounts & { points: number }) | undefined;
    /** Their playoff run, once the season has a bracket. */
    playoffTile: { value: string; hint: string } | null;
  } | null;
};

/**
 * Their league form in four figures, inside the header's season card beside
 * their medal, MMR and grade: the active season once it has games, career
 * before that, so a veteran keeps a record through signups and the draft.
 */
export function ProfileForm({ hasSeasonGames, seasonSummary, careerSummary, streakLabel, team }: FormFacts) {
  const tiles = hasSeasonGames ? seasonSummary : careerSummary;
  return (
    <>
      {/* Games won and lost, not series: "Game record" keeps it apart from
          the team's series record beside it. */}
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
        label="Avg KDA"
        value={`${tiles.avgKills}/${tiles.avgDeaths}/${tiles.avgAssists}`}
        hint={`${tiles.kda} ratio`}
      />
      {team && team.playoffTile ? (
        <FormStat label="Playoffs" value={team.playoffTile.value} hint={team.playoffTile.hint} />
      ) : team ? (
        // In a group season the rank is the group's: the label names it.
        <FormStat
          label={team.groupKey ? `Group ${team.groupKey} rank` : "Team rank"}
          value={team.rank > 0 ? `#${team.rank}` : "—"}
          hint={team.row ? `${seriesRecordText(team.row)} · ${team.row.points} pts` : undefined}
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
    </>
  );
}

/**
 * Under the header: the match worth opening next, their inhouse and pub
 * activity, and (for a player whose only record is inhouse) the inhouse card.
 * Their league figures are in the header's card. With no league games the
 * heading is the one status line.
 */
export function ProfileOverview({
  hasLeagueGames,
  featured,
  inhouseUserId,
  children,
}: {
  children?: React.ReactNode;
  hasLeagueGames: boolean;
  featured: ComponentProps<typeof ProfileMatchSpotlight> | null;
  /** Set when the inhouse card leads the page instead of the career band. */
  inhouseUserId: string | null;
}) {
  return (
    <section
      id="player-overview"
      aria-label="Player overview"
      className="scroll-mt-40 space-y-3 empty:hidden"
    >
      {hasLeagueGames ? <h2 className="sr-only">Overview</h2> : (
        <h2 className="font-display text-xl font-semibold text-muted">No league games yet</h2>
      )}
      {featured || inhouseUserId ? (
        <div className={cn("grid grid-cols-1 gap-4", featured && inhouseUserId && "@4xl:grid-cols-2")}>
          {featured ? <ProfileMatchSpotlight {...featured} /> : null}
          {inhouseUserId ? <InhouseCareerCard userId={inhouseUserId} /> : null}
        </div>
      ) : null}
      {children}
    </section>
  );
}
