import { cn } from "@/lib/utils";
import {
  seasonScenarioReport,
  stakesCardTitle,
  type StakesMatchRow,
} from "@/lib/stakes";
import { projectPlayoffField, type FieldTeam } from "@/lib/playoff-field";
import {
  PlayoffOutlook,
  settledPlayoffStatus,
} from "@/components/playoff-outlook";
import { Badge, Card, CardBody, CardHeader, TeamCrest } from "@/components/ui";

/**
 * "Tonight's stakes" ("What's at stake" before match day, stakesCardTitle):
 * what this match means for the playoff race, from the exact scenario
 * engine. Renders only when the night actually decides something
 * (win-and-in / lose-and-out / magic number 1) or a side's fate is already
 * sealed — early-season "everyone's in the hunt" stays silent.
 */
export function StakesBanner({
  match,
  seasonMatches,
  teams,
  nowMs,
}: {
  match: {
    id: string;
    seasonId: string;
    phase: string;
    scheduledAt: Date | null;
    homeTeamId: string;
    awayTeamId: string;
    homeTeam: { name: string; logoUrl: string | null };
    awayTeam: { name: string; logoUrl: string | null };
    season: { status: string; formatConfig: string | null };
  };
  // The same fixtures and groups as the tale of the tape.
  teams: (FieldTeam & { name: string })[];
  seasonMatches: (StakesMatchRow & {
    homeScore: number;
    awayScore: number;
    winnerTeamId: string | null;
  })[];
  /** The request time the preview read once: the title's "today". */
  nowMs: number;
}) {
  if (match.phase !== "REGULAR") return null;
  if (match.season.status !== "REGULAR_SEASON") return null;

  const playoffField = projectPlayoffField(teams, seasonMatches, match.season);
  const report = seasonScenarioReport(
    playoffField.eligibleStandings,
    seasonMatches,
    playoffField.eligibleTeamIds.length,
    playoffField,
  );
  if (!report) return null;

  const sides = [match.homeTeamId, match.awayTeamId].flatMap((teamId) => {
    const scenario = report.teams.get(teamId);
    return scenario ? [{ teamId, scenario }] : [];
  });
  if (!sides.some(({ scenario }) => scenario.paths || scenario.status || scenario.outlook)) return null;
  const teamNames = new Map(teams.map((team) => [team.id, team.name]));

  const nameOf = new Map([
    [match.homeTeamId, match.homeTeam.name],
    [match.awayTeamId, match.awayTeam.name],
  ]);
  const logoOf = new Map([
    [match.homeTeamId, match.homeTeam.logoUrl],
    [match.awayTeamId, match.awayTeam.logoUrl],
  ]);
  // Nothing left can change either side's fate: one line says it, not a card
  // about what each possible result means.
  const settled = sides.map((side) => settledPlayoffStatus(side.scenario));
  if (settled.every((status) => status !== null)) {
    return (
      <p
        data-testid="settled-stakes"
        className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-[var(--radius)] border border-line-soft bg-surface/50 px-4 py-3 text-sm"
      >
        <span className="text-muted">Playoffs already settled</span>
        {sides.map(({ teamId }, i) => (
          <span key={teamId} className="inline-flex min-w-0 flex-wrap items-center gap-2">
            <span className="font-medium [overflow-wrap:anywhere]">{nameOf.get(teamId)}</span>
            <Badge tone={settled[i]!.tone}>{settled[i]!.text}</Badge>
          </span>
        ))}
      </p>
    );
  }
  return (
    <Card className="border-accent/30">
      <CardHeader
        title={stakesCardTitle(match.scheduledAt, nowMs)}
        headingLevel={2}
        subtitle="What each possible result means for the playoffs"
      />
      <CardBody className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        {sides.map((s) => {
          const status = report.teams.get(s.teamId)?.status ?? null;
          return (
            <div
              key={s.teamId}
              className={cn(
                "flex min-w-0 items-start gap-2.5 rounded-lg border px-3 py-2 text-sm",
                status === "CLINCHED"
                  ? "border-success/30 bg-success/5"
                  : status === "ELIMINATED"
                    ? "border-line bg-surface-2/40 text-muted"
                    : "border-accent/30 bg-accent/5",
              )}
            >
              <TeamCrest
                name={nameOf.get(s.teamId) ?? "?"}
                seed={s.teamId}
                logoUrl={logoOf.get(s.teamId)}
                size={22}
                className="shrink-0 rounded-md"
              />
              <div className="min-w-0 flex-1">
                <p className="mb-1 font-medium">
                  {nameOf.get(s.teamId) ?? "?"}
                </p>
                <PlayoffOutlook scenario={s.scenario} teamNames={teamNames} matchId={match.id} />
              </div>
            </div>
          );
        })}
      </CardBody>
    </Card>
  );
}
