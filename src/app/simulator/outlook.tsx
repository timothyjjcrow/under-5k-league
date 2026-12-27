import Link from "@/components/app-link";
import { playoffStatusLine, shortOutlook } from "@/components/playoff-outlook";
import { Card, TeamCrest, textLink } from "@/components/ui";
import { MATCH_PHASE, MATCH_STATUS } from "@/lib/constants";
import { playoffVerdict, tablePlace } from "@/lib/home-slate";
import type { PlayoffFieldProjection } from "@/lib/playoff-field";
import { standingsSections } from "@/lib/season-groups";
import type { ScenarioReport, TeamScenario } from "@/lib/scenarios";
import type { SimMatch, SimTeam } from "@/lib/simulator";
import { cn } from "@/lib/utils";

type OutlookProps = {
  field: PlayoffFieldProjection;
  baseline: PlayoffFieldProjection;
  report: ScenarioReport | null;
  teams: SimTeam[];
  focus: string | null;
  teamHref: (teamId: string) => string;
  matches: SimMatch[];
};

function signed(n: number) {
  return n > 0 ? "+" + n : String(n);
}

function resultPaths(scenario: TeamScenario) {
  const { paths } = scenario;
  if (!paths) return [];
  return (["win", "draw", "loss"] as const).flatMap((key) => {
    const path = paths[key];
    return path ? [{ key, path, label: key === "win" ? "Win" : key === "draw" ? "Draw" : "Loss" }] : [];
  });
}

function TeamOutlook({ team, scenario, matches, byId, error }: {
  team: SimTeam;
  scenario?: TeamScenario;
  matches: SimMatch[];
  byId: Map<string, SimTeam>;
  error: boolean;
}) {
  const next = matches.find((m) => m.id === scenario?.nextMatchId);
  const opponent = next && byId.get(next.homeTeamId === team.id ? next.awayTeamId : next.homeTeamId);
  const inGroup = (m: SimMatch) => !team.groupKey || byId.get(m.homeTeamId)?.groupKey === team.groupKey;
  const remaining = matches.some((m) => m.phase === MATCH_PHASE.REGULAR &&
    m.status !== MATCH_STATUS.COMPLETED && inGroup(m));
  // After a partial knockout the original tie can still include teams
  // already out. Leave the pairings and open slots to the published draw.
  const drawStarted = matches.some((m) => m.phase === MATCH_PHASE.TIEBREAKER && inGroup(m));
  const unavailable = team.withdrawn ? "Withdrawn from the playoff race"
    : error ? "The tiebreaker results need review before the playoff order can be confirmed."
    : !scenario ? "No playoff projection available for this team." : null;
  const status = scenario && !unavailable ? playoffVerdict(scenario) : null;
  const outlook = scenario?.outlook;
  const paths = scenario && next ? resultPaths(scenario) : [];
  const low = outlook?.bestRank ?? scenario?.bestRank;
  const high = outlook?.worstRank ?? scenario?.worstRank;
  const place = (rank: number) => (scenario?.groupKey ?? "#") + rank;
  const wins = scenario?.magicNumber;
  return (
    <article data-sim-focus={team.id} aria-label={team.name + " playoff outlook"}
      className="space-y-3 border-b border-line bg-gradient-to-br from-accent/10 to-transparent p-4 text-sm [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 basis-44 items-center gap-3">
          <TeamCrest name={team.name} logoUrl={team.logoUrl} seed={team.id} size={36} />
          <div className="min-w-0">
            <h3 className="font-semibold">{team.name}</h3>
            <p className={cn("font-medium", status === "in" ? "text-success" : status === "open" ? "text-accent" : "text-muted")}>
              {unavailable ?? (scenario && playoffStatusLine(scenario))}
            </p>
          </div>
        </div>
        {!unavailable && low && high && (
          <div className="text-xs text-muted">
            {outlook ? "Playoff order" : "Rank bounds"}{" "}
            <strong className="text-base tabular-nums text-fg">{place(low)}{low !== high && "–" + place(high)}</strong>
          </div>
        )}
      </div>
      {!unavailable && scenario && (
        <>
          {next && opponent && (
            <p className="text-sm">Next series without a pick · Week {next.week} vs <strong>{opponent.name}</strong></p>
          )}
          {paths.length > 0 && (status === "open" || scenario.seedsOnly) && (
            <dl className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-2 text-xs">
              {paths.map(({ key, label, path }) => (
                <div key={key} className="rounded-lg border border-line-soft bg-surface/75 px-3 py-2">
                  <dt className={cn("font-semibold", key === "win" ? "text-success" : key === "loss" ? "text-danger-soft" : "text-fg")}>{label}</dt>
                  <dd className="mt-1 leading-relaxed">
                    {scenario.seedsOnly
                      ? "Finish " + place(path.bestRank) + (path.bestRank === path.worstRank ? "" : "–" + place(path.worstRank))
                      : shortOutlook(path)}
                  </dd>
                  {path.total > 1 && !scenario.seedsOnly && (
                    <dd className="mt-1 tabular-nums text-muted">
                      {path.qualified} in · {path.qualificationTiebreaker} tied · {path.eliminated} out
                    </dd>
                  )}
                </div>
              ))}
            </dl>
          )}
          {outlook && remaining && (
            <p className="text-xs leading-relaxed text-muted">
              {scenario.seedsOnly ? "Every team here makes the playoffs. These scores decide the seeds." : outlook.total === 1 ? "One score combination remains." : (
                <>{outlook.total} possible score combinations · {outlook.qualified} in · {outlook.qualificationTiebreaker} tied for a spot · {outlook.eliminated} out.</>
              )} {scenario.seedsOnly ? "Ranges" : "Counts"} assume all remaining series finish normally. They don’t measure odds.
            </p>
          )}
          {outlook && !remaining && !drawStarted && outlook.qualificationTies.map(({ teamIds, spots }) => (
            <p key={teamIds.join(",")} className="text-muted">
              {teamIds.map((id) => byId.get(id)?.name ?? "Unknown team").join(", ")} · {spots} {spots === 1 ? "spot" : "spots"} at stake
            </p>
          ))}
          {!outlook && (
            <div className="space-y-1 text-xs leading-relaxed text-muted">
              {status === "open" && !!wins && !scenario.winAndIn && (
                <p>{wins === 1 ? "One more series win guarantees a spot." : `${wins} more series wins guarantee a spot.`}</p>
              )}
              <p>These bounds use points alone and allow ties to break either way. Pick more scores to narrow the possibilities.</p>
            </div>
          )}
        </>
      )}
    </article>
  );
}

export function SimOutlook({ field, baseline, report, teams, focus, teamHref, matches }: OutlookProps) {
  const byId = new Map(teams.map((team) => [team.id, team]));
  const selected = focus ? byId.get(focus) : undefined;
  const original = new Map(baseline.standings.map((row) => [row.teamId, row.points]));
  const unresolved = new Set(field.seedingDeadHeatTeamIds);
  const error = !!field.tiebreakers.error;
  const tables = standingsSections(field);
  return (
    <section id="sim-outlook" className="min-w-0 scroll-mt-24 space-y-3" aria-labelledby="sim-table-heading">
      <h2 id="sim-table-heading" className="font-display text-xl font-semibold">Projected standings</h2>
      <Card className="@container min-w-0 overflow-hidden">
        {selected && (
          <TeamOutlook team={selected} scenario={report?.teams.get(selected.id)} matches={matches} byId={byId} error={error} />
        )}
        <div className={cn("grid", tables.length > 1 && "@[66rem]:grid-cols-2")}>
          {tables.map((table) => {
            // Drawing a cut through a tie would imply a team qualified on ID order.
            const last = table.standings.find((row) => table.playoffSeedByTeam.get(row.teamId) === table.playoffCut);
            const markCut = !error && last && !unresolved.has(last.teamId) && table.playoffCut < table.eligibleTeams ? last.teamId : null;
            return (
              <div key={table.key ?? "league"} className="@container min-w-0 border-b border-line last:border-0">
                <div className="flex flex-wrap items-center justify-between gap-2 bg-surface-2/50 px-3 py-2 text-xs">
                  <h3 className="font-semibold">{table.title ?? "League table"}</h3>
                  <p className="text-muted">{table.playoffCut >= table.eligibleTeams
                    ? "All " + table.eligibleTeams + " make the playoffs"
                    : table.playoffCut + " playoff " + (table.playoffCut === 1 ? "place" : "places") + " · " + table.eligibleTeams + " eligible"}</p>
                </div>
                <table aria-label={"Projected " + table.label} className="w-full table-fixed text-right text-xs tabular-nums @lg:text-sm">
                  <thead className="text-muted">
                    <tr>
                      <th scope="col" className="w-9 py-2 text-center">#</th>
                      <th scope="col" className="text-left">Team</th>
                      <th scope="col" className="hidden w-16 @md:table-cell">W–D–L</th>
                      <th scope="col" className="hidden w-12 @sm:table-cell" title="Game differential">Diff</th>
                      <th scope="col" className="w-14">Pts</th>
                      <th scope="col" className="w-14 pr-3">Seed</th>
                    </tr>
                  </thead>
                  <tbody>
                    {table.standings.map((row) => {
                      const team = byId.get(row.teamId);
                      if (!team) return null;
                      const place = tablePlace(table.standings, team.id)!;
                      const delta = row.points - (original.get(team.id) ?? row.points);
                      const active = focus === team.id;
                      const scenario = report?.teams.get(team.id);
                      const status = !error && scenario ? playoffVerdict(scenario) : null;
                      const seed = field.seedLabelByTeam.get(team.id);
                      const tied = unresolved.has(team.id) && row.played > 0;
                      const label = team.withdrawn ? "Withdrawn" : status === "in" ? (scenario?.seedsOnly ? null : "Qualified") : status === "out" ? "Eliminated" : null;
                      return (
                        <tr key={team.id} data-sim-team={team.id}
                          className={cn("border-t border-line-soft hover:bg-surface-2/70", active && "bg-accent/10",
                            team.id === markCut && "border-b-2 border-b-accent/60")}>
                          <td className="text-center text-muted">{row.played ? (place.tied ? "=" : "") + place.place : "–"}</td>
                          <th scope="row" className="text-left font-medium">
                            <Link rel="nofollow" href={teamHref(team.id)} scroll={false} aria-current={active ? "true" : undefined}
                              className={textLink("flex min-h-11 items-center gap-2 py-1.5 [overflow-wrap:anywhere]")}>
                              <TeamCrest name={team.name} seed={team.id} logoUrl={team.logoUrl} size={24} className="hidden rounded-md @xs:grid" />
                              <span className="min-w-0">
                                <span className={cn("block", active && "font-bold text-accent")}>{team.name}</span>
                                {label && <span className={cn("block text-xs", status === "in" ? "text-success" : "text-muted")}>{label}</span>}
                              </span>
                            </Link>
                          </th>
                          <td className="hidden text-muted @md:table-cell">{row.wins}–{row.draws}–{row.losses}</td>
                          <td className="hidden text-muted @sm:table-cell">{signed(row.gameDiff)}</td>
                          <td data-sim-points={row.points} className="font-semibold">
                            {row.points}
                            {delta !== 0 && <span className="ml-1 text-xs text-success">{signed(delta)}</span>}
                          </td>
                          <td data-sim-seed className="pr-3 font-medium">
                            {error || team.withdrawn || status === "out" || !row.played ? "–" : tied ? "Tied" : seed ?? "–"}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            );
          })}
        </div>
        <p className="border-t border-line-soft px-3 py-2 text-xs leading-relaxed text-muted">
          Select a team to see its path. A plus sign shows points added by your picks. Seeds can change as you pick scores.
        </p>
      </Card>
    </section>
  );
}
