import { SiteResult } from "@/components/tv-spoilers";
import Link from "@/components/app-link";
import { UpsetChip } from "@/components/home/week-highlights";
import { LocalTime } from "@/components/local-time";
import { MATCH_STATUS } from "@/lib/constants";
import { formatLeagueMatchTime } from "@/lib/match-time";
import { profileMatchState } from "@/lib/profile-match";
import { seriesUpset, type UpsetContext, type UpsetMatch } from "@/lib/upsets";
import { TeamCrest } from "@/components/ui";
import { cn } from "@/lib/utils";

// A wrap can be opened before kickoff, during a series, or years later.
// The following week's rows need the same status and score as this week's.
export function WeekSeries({
  matches,
  teams,
  nowMs,
  upsets,
  viewerTeamId,
}: {
  matches: UpsetMatch[];
  teams: ReadonlyMap<string, { name: string; logoUrl?: string | null }>;
  viewerTeamId?: string;
  nowMs: number;
  upsets: UpsetContext;
}) {
  function side(id: string, home: boolean, winner: string | null) {
    const team = teams.get(id);
    const name = team?.name ?? "?";
    return (
      <span className={cn(
        "flex min-w-0 items-center gap-2",
        home ? "flex-row-reverse text-right" : "text-left",
        winner === id ? "font-semibold text-success" : winner ? "text-muted" : undefined,
      )}>
        <TeamCrest name={name} seed={id} logoUrl={team?.logoUrl} size={24}
          className="hidden rounded-md min-[460px]:grid" />
        <span>
          {name}
          {viewerTeamId === id && (
            <span className="block text-xs font-medium text-accent">Your team</span>
          )}
        </span>
      </span>
    );
  }
  return (
    <ul className="divide-y divide-line-soft">
      {matches.map((m) => {
        const state = profileMatchState(m, nowMs);
        const final = m.status === MATCH_STATUS.COMPLETED;
        const live = state === "Live now";
        const scored = final || live || state === "Unfinished";
        const upset = seriesUpset(m, upsets);
        return (
          <li key={m.id} className={cn(
            (m.homeTeamId === viewerTeamId || m.awayTeamId === viewerTeamId) &&
              "bg-accent/[0.07] shadow-[inset_3px_0_var(--color-accent)]",
          )}>
            <Link
              href={`/matches/${m.id}`}
              prefetch={false}
              className="grid min-h-14 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-x-3 gap-y-1 px-3 py-2.5 text-sm transition-colors [overflow-wrap:anywhere] hover:bg-surface-2/50 sm:px-4"
            >
              <SiteResult fallback={<>
                {side(m.homeTeamId, true, null)}
                <span className="text-center text-muted">vs</span>
                {side(m.awayTeamId, false, null)}
              </>}>
                {side(m.homeTeamId, true, m.winnerTeamId)}
                <span className="flex min-w-12 flex-col items-center gap-0.5 rounded-lg border border-line-soft bg-bg/65 px-1 py-1 tabular-nums">
                  <span className={cn(scored ? "font-display text-lg font-semibold leading-tight" : "text-muted")}>
                    {scored ? `${m.homeScore}–${m.awayScore}` : "vs"}
                  </span>
                  {final ? (
                    <span className="text-xs text-muted">
                      {upset ? (
                        <>
                          <UpsetChip upset={upset} />
                          <span className="sr-only">Upset</span>
                        </>
                      ) : m.forfeit ? "Ruling" : "Final"}
                    </span>
                  ) : null}
                </span>
                {side(m.awayTeamId, false, m.winnerTeamId)}
              </SiteResult>
              {!final ? (
                <span className="col-span-full flex flex-wrap items-center justify-center gap-x-2 text-xs text-muted">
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
