import { SiteResult } from "@/components/tv-spoilers";
import Link from "@/components/app-link";
import { UpsetChip } from "@/components/home/week-highlights";
import { LocalTime } from "@/components/local-time";
import { MATCH_STATUS } from "@/lib/constants";
import { formatLeagueMatchTime } from "@/lib/match-time";
import { profileMatchState } from "@/lib/profile-match";
import { seriesUpset, type UpsetContext, type UpsetMatch } from "@/lib/upsets";
import { Matchup, SeriesScore } from "@/components/matchup";
import { cn } from "@/lib/utils";

// A wrap can be opened before kickoff, during a series, or years later.
// The following week's rows need the same status and score as this week's.
export function WeekSeries({
  matches,
  teams,
  nowMs,
  upsets,
  viewerTeamId,
  wide = false,
}: {
  matches: UpsetMatch[];
  teams: ReadonlyMap<string, { name: string; logoUrl?: string | null }>;
  viewerTeamId?: string;
  nowMs: number;
  upsets: UpsetContext;
  /** The card has the page's full width: two series across. */
  wide?: boolean;
}) {
  const side = (id: string) => ({
    id, name: teams.get(id)?.name ?? "?", logoUrl: teams.get(id)?.logoUrl,
  });
  const note = (id: string) => viewerTeamId === id ? (
    <span className="block text-xs font-medium text-accent">Your team</span>
  ) : null;
  return (
    <ul className={cn("grid grid-cols-1 gap-px bg-line-soft", wide && "lg:grid-cols-2")}>
      {matches.map((m) => {
        const state = profileMatchState(m, nowMs);
        const final = m.status === MATCH_STATUS.COMPLETED;
        const live = state === "Live now";
        const scored = final || live || state === "Unfinished";
        const upset = seriesUpset(m, upsets);
        const result = !final ? null
          : m.winnerTeamId === m.homeTeamId ? "home" as const
          : m.winnerTeamId === m.awayTeamId ? "away" as const : "draw" as const;
        return (
          <li key={m.id} className={cn(
            "bg-surface",
            wide && "lg:last:odd:col-span-2",
            (m.homeTeamId === viewerTeamId || m.awayTeamId === viewerTeamId) &&
              "bg-linear-to-b from-accent/[0.07] to-accent/[0.07] shadow-[inset_3px_0_var(--color-accent)]",
          )}>
            <Link
              href={`/matches/${m.id}`}
              prefetch={false}
              className="flex h-full min-h-14 flex-col justify-center gap-1 px-3 py-2.5 text-sm transition-colors hover:bg-surface-2/50 sm:px-4"
            >
              <SiteResult fallback={
                <Matchup layout="line" home={side(m.homeTeamId)} away={side(m.awayTeamId)}
                  homeNote={note(m.homeTeamId)} awayNote={note(m.awayTeamId)}>
                  <span className="text-muted">vs</span>
                </Matchup>
              }>
                <Matchup layout="line" home={side(m.homeTeamId)} away={side(m.awayTeamId)} result={result}
                  homeNote={note(m.homeTeamId)} awayNote={note(m.awayTeamId)}>
                  {scored ? (
                    <SeriesScore home={m.homeScore} away={m.awayScore} result={result} live={live} className="text-xl" />
                  ) : (
                    <span className="text-muted">vs</span>
                  )}
                  {final && (upset || m.forfeit) ? (
                    <span className="mt-0.5 text-xs text-muted">
                      {upset ? (
                        <>
                          <UpsetChip upset={upset} />
                          <span className="sr-only">Upset</span>
                        </>
                      ) : "Ruling"}
                    </span>
                  ) : null}
                </Matchup>
              </SiteResult>
              {!final ? (
                <span className="flex flex-wrap items-center justify-center gap-x-2 text-xs text-muted">
                  {state !== "Next series" ? (
                    <span className={cn(live && "font-semibold text-danger-soft", state === "Unfinished" && "text-accent")}>
                      {state}
                    </span>
                  ) : null}
                  {m.scheduledAt ? (
                    <LocalTime
                      ts={m.scheduledAt.getTime()}
                      variant="short"
                      initial={formatLeagueMatchTime(m.scheduledAt, "short")}
                    />
                  ) : null}
                </span>
              ) : null}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
