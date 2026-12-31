// Home's upset of the week, and the "Upset" chip on its Recent results rows.
// Props only: SeasonView judges the matches it already loaded (upsets.ts)
// and hands the verdicts down, so neither adds a query to the hottest page.

import Link from "@/components/app-link";
import { Matchup, SeriesScore } from "@/components/matchup";
import { LinkArrow, textLink } from "@/components/ui";
import { upsetDetail, type SeriesUpset } from "@/lib/upsets";

/**
 * The chip on a Recent results row (nothing when the series was no upset):
 * amber, a highlight, never link blue. Hidden from screen readers, because
 * the row's spoken sentence already opens with "Upset"
 * (`recentResultSpoken`).
 */
export function UpsetChip({ upset }: { upset: SeriesUpset | undefined }) {
  if (!upset) return null;
  return (
    <span
      aria-hidden="true"
      title={`Upset: ${upsetDetail(upset)}`}
      className="whitespace-nowrap rounded bg-accent/10 px-1.5 py-px font-medium text-accent"
    >
      Upset
    </span>
  );
}

/**
 * A Recent results row as a screen reader says it. Whatever comes first, it
 * ends "won the series · Match details" or "Series drawn · Match details".
 */
export function recentResultSpoken(
  winnerName: string | null,
  upset: boolean,
): string {
  const result = winnerName ? `${winnerName} won the series` : "Series drawn";
  return `${upset ? "Upset: " : ""}${result} · Match details`;
}

/**
 * The latest week's biggest upset (`biggestUpset`) beside the weekly honors:
 * the two teams and the score, then why it was one ("The Couriers beat
 * Roshan's Revenge 2–0, from 6 points behind going into the week").
 * SeasonView renders it only when that week had one.
 */
export function WeekHighlights({
  label,
  match,
  upset,
  teamName,
  teamLogoUrl,
}: {
  /** The round as the schedule names it: "Week 5", "Semifinal". */
  label: string;
  match: { id: string; homeTeamId: string; homeScore: number; awayScore: number;
    seasonId?: string; phase?: string; week?: number };
  upset: SeriesUpset;
  teamName: Map<string, string>;
  teamLogoUrl?: Map<string, string | null>;
}) {
  const gallery = match.seasonId && match.phase && match.week !== undefined ? new URLSearchParams({
    season: match.seasonId, phase: match.phase, week: String(match.week), reel: "1",
  }) : null;
  const [won, lost] =
    upset.winnerId === match.homeTeamId
      ? [match.homeScore, match.awayScore]
      : [match.awayScore, match.homeScore];
  const side = (id: string) => ({
    id, name: teamName.get(id) ?? "?", logoUrl: teamLogoUrl?.get(id),
  });
  return (
    <section
      aria-labelledby="home-week-upset"
      className="flex min-w-0 flex-col rounded-[var(--radius)] border border-line bg-surface text-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-line-soft px-4 py-3">
        <h2 id="home-week-upset" className="text-lg font-semibold">
          {label} upset
        </h2>
        <span className="flex flex-wrap gap-x-4 gap-y-2">
          <Link href={`/matches/${match.id}`} className={textLink("text-sm")}>
            Match details <LinkArrow />
          </Link>
          {gallery && (
            <Link href={"/highlights?" + gallery + "#weekly-reel"} className={textLink("text-sm")}>
              Week’s clips <LinkArrow />
            </Link>
          )}
        </span>
      </div>
      <div className="flex flex-1 flex-col justify-center gap-3 p-4">
        {/* The sentence below says the same to a screen reader. */}
        <div aria-hidden>
          <Matchup layout="line" home={side(upset.winnerId)} away={side(upset.loserId)} result="home">
            <SeriesScore home={won} away={lost} result="home" className="text-2xl" />
          </Matchup>
        </div>
        <p className="text-center text-xs text-muted [overflow-wrap:anywhere]">
          <span className="sr-only">
            {`${teamName.get(upset.winnerId) ?? "?"} beat ${teamName.get(upset.loserId) ?? "?"} ${won}–${lost}, `}
          </span>
          {upsetDetail(upset)}
        </p>
      </div>
    </section>
  );
}
