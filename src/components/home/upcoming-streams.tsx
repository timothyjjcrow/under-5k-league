import type { Match } from "@prisma/client";
import Link from "@/components/app-link";
import { LocalTime } from "@/components/local-time";
import { Card, LinkArrow, TeamCrest, textLink } from "@/components/ui";
import { getCastPlans, type CastListing } from "@/lib/cast-planning";
import { LEAGUE_CONFIG } from "@/lib/league-config";
import { streamKindLabel, type MatchStream } from "@/lib/match-stream";
import { formatLeagueMatchTime } from "@/lib/match-time";
import { byKickoff } from "@/lib/schedule";
import type { TvTeam } from "@/lib/tv-guide";
import { hasPrimary } from "@/lib/tv-plans";
import { cn } from "@/lib/utils";

const PREVIEW_SIZE = 3;
type Broadcast = {
  home: TvTeam;
  away: TvTeam;
  kickoff: Date;
  plan: CastListing;
};

function BroadcastList({ rows }: { rows: Broadcast[] }) {
  return (
    <ul className={cn(
      "grid gap-px border-t border-line-soft bg-line-soft",
      rows.length === 2 ? "md:grid-cols-2" : rows.length >= 3 && "lg:grid-cols-3",
    )}>
      {rows.map(({ home, away, kickoff, plan }) => (
        <li key={plan.matchId} className="@container min-w-0 bg-surface">
          <Link
            href={`/matches/${encodeURIComponent(plan.matchId)}#cast-plans`}
            className="group flex h-full items-center gap-3 px-4 py-3 hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
          >
            <span className="flex shrink-0 gap-1">
              {[home, away].map((team) => (
                <TeamCrest key={team.id} name={team.name} seed={team.id}
                  logoUrl={team.logoUrl} size={26} className="rounded-lg" />
              ))}
            </span>
            <span className="grid min-w-0 flex-1 self-start gap-x-5 gap-y-0.5 text-sm [overflow-wrap:anywhere] @3xl:grid-cols-[1.5fr_auto_1fr] @3xl:items-center @3xl:self-center">
              <span className="flex flex-wrap gap-x-2 text-xs text-muted @3xl:flex-col">
                <LocalTime ts={kickoff.getTime()} variant="full" initial={formatLeagueMatchTime(kickoff, "full")} />
                {plan.interested > 0 && <span className="text-info">{plan.interested} interested</span>}
              </span>
              <span className="font-semibold @3xl:order-first">
                {home.name} <span className="font-normal text-muted">vs</span> {away.name}
              </span>
              <span className="text-muted">
                {plan.casters.map(({ name, kind, backup }, index) => (
                  <span key={index} className="block">
                    <strong className="font-semibold text-accent">{name}</strong> · {streamKindLabel(kind)}{backup && " · Backup"}
                  </span>
                ))}
              </span>
            </span>
            <span className="shrink-0 text-sm text-info group-hover:underline">
              <span className="sr-only @3xl:not-sr-only">View broadcast plans </span><LinkArrow />
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** Plans advertise league names only. Once a channel is verified, the live
 * directory above the hero takes over for that series, even before kickoff. */
export async function UpcomingStreams({ matches, teams, streams, nowMs }: {
  matches: Pick<Match, "id" | "status" | "scheduledAt" | "week" | "homeTeamId" | "awayTeamId">[];
  teams: TvTeam[];
  streams: MatchStream[];
  nowMs: number;
}) {
  const live = new Set(streams.map(({ match }) => match.id));
  const upcoming = matches.filter((m) => m.status === "SCHEDULED" &&
    m.scheduledAt && m.scheduledAt.getTime() > nowMs && !live.has(m.id));
  const plans = await getCastPlans(upcoming.map((m) => m.id), undefined, nowMs);
  const byId = new Map(teams.map((team) => [team.id, team]));
  const eligible = upcoming.sort(byKickoff).flatMap((match) => {
    const plan = plans[match.id];
    const home = byId.get(match.homeTeamId);
    const away = byId.get(match.awayTeamId);
    const kickoff = match.scheduledAt;
    // A reschedule can land between the fixture and planning reads.
    if (!home || !away || !kickoff || plan?.scheduledAt !== kickoff.toISOString()) return [];
    return [{ home, away, kickoff, plan }];
  });
  if (!eligible.length) return null;
  const planned = eligible.filter(({ plan }) => hasPrimary(plan));
  // Only an actual request earns a featured open spot. Kickoff order
  // resolves ties, and no viewer identities leave the planning service.
  const requested = eligible.reduce<Broadcast | null>((best, row) =>
    !hasPrimary(row.plan) && row.plan.interested > (best?.plan.interested ?? 0)
      ? row : best, null);
  const more = planned.length - PREVIEW_SIZE;
  return (
    <Card id="upcoming-streams" role="region" aria-labelledby="home-tv-title" className="overflow-hidden border-info/30">
      <div className="flex flex-wrap items-center justify-between gap-x-2 bg-linear-to-r from-info/10 to-transparent px-4 py-1 sm:gap-x-4">
        <h2 id="home-tv-title" className="min-w-0">
          <Link href="/watch" className={textLink("my-0 inline-flex min-h-11 items-center gap-2 font-display text-lg font-semibold text-fg")}>
            <svg aria-hidden width="21" height="21" viewBox="0 0 24 24" fill="none"
              stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" className="shrink-0 text-info max-[365px]:hidden">
              <rect x="2" y="4" width="20" height="14" rx="3" />
              <path d="M8 21h8M10 8l5 3-5 3Z" />
            </svg>
            {LEAGUE_CONFIG.name} TV
          </Link>
        </h2>
        <p className="order-last w-full pb-2 text-sm text-muted sm:order-none sm:w-auto sm:flex-1 sm:pb-0">
          {planned.length ? "Upcoming streams" : "Volunteer to stream a match on Twitch."}
        </p>
        <Link href="/watch#tv-schedule" className={textLink("my-0 inline-flex min-h-11 items-center gap-1 text-sm font-semibold")}>
          Plan a stream <LinkArrow />
        </Link>
      </div>
      {requested && (
        <Link href={`/watch/studio?match=${encodeURIComponent(requested.plan.matchId)}`}
          data-requested-stream={requested.plan.matchId}
          className="group flex flex-wrap items-center gap-x-5 gap-y-1 border-t border-line-soft bg-accent/5 px-4 py-2 text-sm hover:bg-accent/10">
          <span className="min-w-0 flex-1 basis-52 [overflow-wrap:anywhere]">
            <span className="flex flex-wrap gap-x-1.5 text-xs font-medium text-accent">
              Needs a streamer · {requested.plan.interested} interested
            </span>
            <strong className="block">{requested.home.name} vs {requested.away.name}</strong>
            <span className="text-xs text-muted">
              <LocalTime ts={requested.kickoff.getTime()} variant="full" initial={formatLeagueMatchTime(requested.kickoff, "full")} />
              {requested.plan.casters.length > 0 && " · Backup coverage from " + requested.plan.casters.map(c => c.name).join(", ")}
            </span>
          </span>
          <span className="inline-flex min-h-11 items-center gap-1 text-sm font-semibold text-info group-hover:underline">
            Volunteer to stream <LinkArrow />
          </span>
        </Link>
      )}
      {planned.length > 0 && <BroadcastList rows={planned.slice(0, PREVIEW_SIZE)} />}
      {more > 0 && (
        <details className="border-t border-line-soft">
          <summary className="cursor-pointer px-4 py-3 text-sm text-info hover:underline">
            {more} more {more === 1 ? "match" : "matches"} with streams
          </summary>
          <BroadcastList rows={planned.slice(PREVIEW_SIZE)} />
        </details>
      )}
    </Card>
  );
}
