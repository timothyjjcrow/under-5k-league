import Link from "@/components/app-link";
import { LocalTime } from "@/components/local-time";
import { PlayoffStatusLine } from "@/components/playoff-status-line";
import { SiteResult } from "@/components/tv-spoilers";
import { LinkArrow, TeamCrest } from "@/components/ui";
import { formatLeagueMatchTime } from "@/lib/match-time";
import type { TeamPlayoffStatus } from "@/lib/playoff-status";
import { cn } from "@/lib/utils";
import type { rosterMatch } from "./team-directory";

const linkClasses =
  "group mt-auto flex min-h-14 items-center gap-2.5 border-t border-line-soft bg-surface-2/45 px-3.5 py-2.5 transition-colors hover:bg-surface-2 focus-visible:-outline-offset-2 group-data-[view=list]/directory:min-h-11 group-data-[view=list]/directory:py-1.5 group-data-[view=list]/directory:lg:mt-0 group-data-[view=list]/directory:lg:w-1/3 group-data-[view=list]/directory:lg:border-t-0";

// Bracket status takes the place of a regular fixture, so eliminated teams
// never get a second, possibly unrelated, result under their playoff line.
export function TeamSeries({
  status,
  names,
  fixture,
  teams,
}: {
  status?: TeamPlayoffStatus;
  names: Map<string, string>;
  fixture: ReturnType<typeof rosterMatch>;
  teams: ReadonlyMap<string, { id: string; name: string; logoUrl: string | null }>;
}) {
  if (status) {
    const playing = status.kind === "playing";
    return (
      <Link
        href={playing ? `/matches/${status.matchId}` : "/schedule#playoff-bracket"}
        className={linkClasses}
      >
        <div className="min-w-0 flex-1">
          <span className="text-xs font-medium text-info group-hover:underline">
            {playing ? "Playoff match" : "Playoff bracket"}
          </span>
          <PlayoffStatusLine status={status} teamName={names} className="text-sm" />
        </div>
        <span className="text-info"><LinkArrow /></span>
      </Link>
    );
  }
  if (!fixture) return null;
  const opponent = teams.get(fixture.opponentId);
  if (!opponent) return null;
  const { id, state, score, kickoff, round } = fixture;
  return (
    <Link
      href={`/matches/${id}`}
      prefetch={false}
      className={cn(linkClasses, state === "Live now" && "bg-danger/5")}
    >
      <TeamCrest name={opponent.name} seed={opponent.id} logoUrl={opponent.logoUrl} size={32} />
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-baseline gap-x-1 text-xs text-muted">
          <span className={cn("font-medium", state === "Live now" ? "text-danger-soft" : "text-info")}>
            {state}
          </span>
          <span>· {round}</span>
          {kickoff ? (
            <span>· <LocalTime
              ts={kickoff.getTime()}
              variant="short"
              initial={formatLeagueMatchTime(kickoff, "short")}
            /></span>
          ) : null}
        </span>
        <span className="block text-sm font-semibold leading-snug group-hover:underline [overflow-wrap:anywhere]">
          {score ? <SiteResult><span className="tabular-nums">{score} </span></SiteResult> : null}
          <span className="font-normal text-muted">vs</span> {opponent.name}
        </span>
      </span>
      <span className="text-info"><LinkArrow /></span>
    </Link>
  );
}
