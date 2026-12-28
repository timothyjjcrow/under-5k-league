import { SiteResult } from "@/components/tv-spoilers";
import Link from "@/components/app-link";
import { LandscapeHeader } from "@/components/landscape/landscape-header";
import { LocalTime } from "@/components/local-time";
import { Badge, Card, EmptyState, TeamCrest, buttonClasses, textLink } from "@/components/ui";
import { escapeDiscordText } from "@/lib/discord-escape";
import { formatLeagueMatchTime } from "@/lib/match-time";
import { shareMetadata } from "@/lib/share-metadata";
import {
  sameScore, sweep, withScore,
  type ScoreOption, type SimScore, type SimState, type SimTeam,
} from "@/lib/simulator";
import { loadSimulationView } from "@/lib/simulation-view";
import { getMatchStreams } from "@/lib/match-stream-service";
import { streamListingCursor } from "@/lib/result-sync-status";
import { rootingGuide } from "@/lib/rooting";
import { RootingCards } from "@/components/rooting-cards";
import { cn } from "@/lib/utils";
import { playoffStatusLine } from "@/components/playoff-outlook";
import { ScenarioComparison } from "./comparison";
import { SeriesFilter } from "./series-filter";
import { teamsStillIn } from "@/lib/sim-bracket";
import { SimDraw } from "./draw";
import { SimOutlook } from "./outlook";
import { ScenarioNavigation, ScenarioTeams } from "./scenario-navigation";
import { ShareScenario } from "./share";

const title = "Playoff simulator";
export const metadata = shareMetadata(title,
  "Try the remaining scores, check playoff paths and share a hypothetical bracket.", "/simulator");

type Query = Record<string, string | string[] | undefined>;
const sectionLink = textLink("inline-flex min-h-11 items-center text-sm");
export default async function SimulatorPage({ searchParams }: { searchParams: Promise<Query> }) {
  const projection = await loadSimulationView(await searchParams);
  if ("description" in projection) return (
    <div className="space-y-5">
      <LandscapeHeader scene="match" compact title={title} subtitle={projection.seasonName} />
      <EmptyState title="No projection available" description={projection.description}
        action={<Link href="/schedule" className={buttonClasses("secondary")}>League schedule</Link>} />
    </div>
  );
  const { input, byId, focus, href, view, stale } = projection;
  const { season, teams } = input;
  const { state, options, bracket } = view;
  const count = state.results.size + state.bracket.size;
  const reset = href({ focus, results: new Map(), bracket: new Map() });
  const path = href(state);
  const teamHref = (teamId: string) => href({ ...state, focus: teamId });
  const scoreHref = (key: string, score: SimScore | null) => href({
    ...state, bracket: withScore(state.bracket, key, score),
  });
  const focused = focus && byId.get(focus);
  const champion = bracket.championId && byId.get(bracket.championId);
  const championLabel = bracket.rows.at(-1)?.official ? "League champion" : "Projected champion";
  const scenario = focus ? view.report?.teams.get(focus) : undefined;
  const points = view.field.standings.find(row => row.teamId === focus)?.points;
  const order = scenario?.outlook ?? scenario;
  const place = (rank: number) => (scenario?.groupKey ?? "#") + rank;
  const range = order?.bestRank && order.worstRank
    ? " · " + place(order.bestRank) + (order.bestRank === order.worstRank ? "" : "–" + place(order.worstRank)) : "";
  const caption = "**Playoff scenario** · " + count + (count === 1 ? " pick" : " picks") +
    (focused ? " · " + escapeDiscordText(focused.name, 70) : "") +
    (champion ? "\n" + championLabel + " · " + escapeDiscordText(champion.name, 70) : "");
  const games = new Map<string, ScoreOption[]>();
  for (const item of options) {
    const label = (item.match.phase === "TIEBREAKER" ? "Tiebreaker · " : "") + "Week " + item.match.week;
    const group = games.get(label) ?? [];
    group.push(item);
    games.set(label, group);
  }
  const presetWin = href(sweep(options, state, true));
  const presetLoss = href(sweep(options, state, false));
  const focusSeries = options.filter(({ match }) =>
    match.homeTeamId === focus || match.awayTeamId === focus);
  const canSweep = (win: boolean) => focusSeries.every(({ match, scores }) =>
    scores.some((score) => (focus === match.homeTeamId) === win
      ? score.homeScore > score.awayScore : score.awayScore > score.homeScore));
  const guide = season.isActive && season.status === "REGULAR_SEASON" && focus &&
    options.some(({ match }) => match.phase === "REGULAR" && ![match.homeTeamId, match.awayTeamId].includes(focus))
    ? rootingGuide({ ...input, matches: view.matches }, focus) : null;
  const preview = guide?.series.some(s => s.impact !== "none") ? guide : null;
  const coverage = preview ? await getMatchStreams() : null;
  // With every regular result in, the bracket is what is left to pick.
  const decided = options.length === 0 && bracket.rows.length > 0;
  const alive = decided ? teamsStillIn(bracket.rows) : null;
  const listed = alive ? teams.filter((team) => alive.has(team.id) || team.id === focus) : teams;
  const draw = <SimDraw bracket={bracket} teams={teams} focus={focus} scoreHref={scoreHref} />;
  const teamById = (id: string) => byId.get(id)!;
  return (
    <ScenarioNavigation>
      <LandscapeHeader scene="match" compact title={title} subtitle={season.name}
        action={<ShareScenario key={path} path={path} caption={caption} />} />
      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <Badge tone="accent">What if?</Badge>
          <span role="status" data-sim-count={count} className="text-sm font-semibold">{count} {count === 1 ? "pick" : "picks"}</span>
          <Link rel="nofollow" href={reset} scroll={false} className={sectionLink}>Reset picks</Link>
          <Link href={season.isActive ? "/schedule#standings" : "/seasons/" + encodeURIComponent(season.id) + "#standings"}
            className={sectionLink}>Official standings →</Link>
        </div>
        <p className="text-sm leading-relaxed text-muted">
          {decided ? "Pick scores to play out the bracket." : "Pick scores to update the standings and bracket."} Completed results and games already won stay locked.
          Your picks live in this link and never change the league.
        </p>
        {focused && !focused.withdrawn && !view.field.tiebreakers.error && scenario && points !== undefined && (
          <ScenarioComparison key={season.id} seasonId={season.id} current={{
            path, count, team: focused.name, status: playoffStatusLine(scenario),
            finish: points + (points === 1 ? " point" : " points") + range,
            champion: champion ? championLabel + " · " + champion.name : "",
          }} />
        )}
        {stale && <p role="status" className="text-sm text-accent">
          Some picks no longer fit the fixtures or results. Only valid scores are shown.
        </p>}
        <ScenarioTeams label="Focus team" count={listed.length}>
          {listed.map((team) => <Link rel="nofollow" key={team.id} href={teamHref(team.id)} scroll={false}
            aria-current={focus === team.id ? "true" : undefined}
            className={buttonClasses(focus === team.id ? "selected" : "secondary", "sm", "min-h-10 max-w-full whitespace-normal")}>
            <TeamCrest name={team.name} seed={team.id} logoUrl={team.logoUrl} size={22} />
            <span className="min-w-0 [overflow-wrap:anywhere]">{team.name}</span>
          </Link>)}
        </ScenarioTeams>
        <nav className="flex flex-wrap items-center gap-x-5" aria-label="Simulator sections">
          {decided && <a href="#sim-bracket" className={sectionLink}>Bracket</a>}
          {!!options.length && <a href="#sim-games" className={sectionLink}>Remaining series</a>}
          <a href="#sim-outlook" className={sectionLink}>Standings and paths</a>
          {preview ? <a href="#sim-rooting" className={sectionLink}>Other games that matter</a>
            : guide && <Link rel="nofollow" href={href(state, "/rooting")} className={sectionLink}>Rooting guide →</Link>}
          {!decided && <a href="#sim-bracket" className={sectionLink}>Bracket</a>}
        </nav>
      </Card>
      {decided && draw}
      <div className={cn("grid min-w-0 items-start gap-5", options.length && "lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]")}>
        {!!options.length && (
          <section id="sim-games" className="min-w-0 scroll-mt-24 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-display text-xl font-semibold">Remaining series</h2>
              <span className="text-sm tabular-nums text-muted">{state.results.size} of {options.length} picked</span>
            </div>
            {focusSeries.length > 0 && focused && (
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{focused.name}</span>
                {canSweep(true) && <Link rel="nofollow" href={presetWin} scroll={false} className={buttonClasses("secondary", "sm")}>Win out</Link>}
                {canSweep(false) && <Link rel="nofollow" href={presetLoss} scroll={false} className={buttonClasses("secondary", "sm")}>Lose out</Link>}
                {(canSweep(true) || canSweep(false)) && (
                  <span className="w-full text-xs text-muted">Uses the widest possible margin in each remaining series for this team.</span>
                )}
              </div>
            )}
            <SeriesFilter all={options.length} own={focusSeries.length} open={options.length - state.results.size}>
              {[...games].map(([label, rows]) => (
                <section key={label} className="space-y-2">
                  <h3 className="font-semibold text-muted">{label}</h3>
                  {rows.map((row) => <ResultChoice key={row.match.id} item={row} state={state} href={href}
                    home={teamById(row.match.homeTeamId)} away={teamById(row.match.awayTeamId)} />)}
                </section>
              ))}
            </SeriesFilter>
            <a href="#sim-outlook" className={sectionLink}>See updated standings →</a>
          </section>
        )}
        <SimOutlook field={view.field} baseline={view.baseline} report={view.report} teams={teams}
          focus={focus} teamHref={teamHref} matches={view.matches} />
      </div>
      {focus && preview && (
        <section id="sim-rooting" className="min-w-0 scroll-mt-24 space-y-3"
          data-tv-cursor={coverage ? streamListingCursor(coverage) : undefined}>
          <div className="flex flex-wrap items-center justify-between gap-x-4">
            <h2 className="font-display text-xl font-semibold">Other games that matter</h2>
            <Link rel="nofollow" href={href(state, "/rooting")} className={sectionLink}>Full rooting guide →</Link>
          </div>
          <p className="text-sm text-muted">
            {preview.mode === "exact" ? "These comparisons assume the remaining series finish normally. Counts show how many combinations lead to each outcome."
              : "See how each score changes the current table. Pick more results to narrow the playoff paths."}
          </p>
          <RootingCards guide={preview} teams={teams} focus={focus} matches={view.matches}
            streams={coverage?.streams ?? []} compact
            scoreHref={(id, score) => href({ ...state, results: withScore(state.results, id, score) })} />
        </section>
      )}
      {!decided && draw}
    </ScenarioNavigation>
  );
}

function ResultChoice({ item, state, href, home, away }: {
  item: ScoreOption; state: SimState; href: (state: SimState) => string; home: SimTeam; away: SimTeam;
}) {
  const { match, scores } = item;
  const pick = state.results.get(match.id);
  const next = (score: SimScore | null) => href({ ...state, results: withScore(state.results, match.id, score) });
  return (
    <Card data-own={home.id === state.focus || away.id === state.focus} data-picked={!!pick}
      className={cn("min-w-0 space-y-2 p-3", pick && "border-accent/60")}>
      <div data-sim-match={match.id} className="space-y-2">
        <Link className={textLink("flex flex-wrap justify-between gap-x-3 text-xs")} href={"/matches/" + match.id}>
          {match.scheduledAt ? <LocalTime ts={match.scheduledAt.getTime()} variant="full"
            initial={formatLeagueMatchTime(match.scheduledAt, "full")} /> : "Time pending"}
          <span>
            {match.status === "LIVE" && <>Live · <SiteResult>{match.homeScore}–{match.awayScore} · </SiteResult></>}
            Bo{match.bestOf} →
          </span>
        </Link>
        <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 text-sm font-semibold [overflow-wrap:anywhere]">
          <span className={cn("min-w-0", home.id === state.focus && "text-accent")}>{home.name}</span>
          <span className="font-normal text-muted">vs</span>
          <span className={cn("min-w-0 text-right", away.id === state.focus && "text-accent")}>{away.name}</span>
        </div>
        <nav aria-label={home.name + " vs " + away.name + " score"} className="flex flex-wrap gap-2">
          {scores.toReversed().map((score) => {
            const value = score.homeScore + "-" + score.awayScore;
            const selected = sameScore(pick, score);
            return (
              <Link rel="nofollow" key={value} data-sim-result={value} aria-current={selected ? "true" : undefined}
                href={next(score)} scroll={false}
                className={buttonClasses(selected ? "accent" : "secondary", "sm", "min-h-11 min-w-14 tabular-nums")}>
                {score.homeScore}–{score.awayScore}
              </Link>
            );
          })}
          {pick && <Link rel="nofollow" data-sim-clear-match href={next(null)} scroll={false} className={sectionLink}>Clear</Link>}
        </nav>
      </div>
    </Card>
  );
}
