import { notFound } from "next/navigation";
import Link from "@/components/app-link";
import { LandscapeHeader } from "@/components/landscape/landscape-header";
import { LocalTime } from "@/components/local-time";
import { Badge, Card, EmptyState, TeamCrest, buttonClasses, textLink } from "@/components/ui";
import { getSessionUser } from "@/lib/auth";
import { escapeDiscordText } from "@/lib/discord-escape";
import { formatLeagueMatchTime } from "@/lib/match-time";
import { prisma } from "@/lib/prisma";
import { getSeasonMatches } from "@/lib/queries";
import { singleSearchParam } from "@/lib/search-params";
import { parseFormatConfig } from "@/lib/season-format";
import { resolveSeasonScope } from "@/lib/season-scope";
import { shareMetadata } from "@/lib/share-metadata";
import {
  projectScenario, sameScore, simulationCodec, sweep, withScore,
  type ScoreOption, type SimScore, type SimState, type SimTeam,
} from "@/lib/simulator";
import { cn } from "@/lib/utils";
import { SimDraw } from "./draw";
import { SimOutlook } from "./outlook";
import { ScenarioNavigation } from "./scenario-navigation";
import { ShareScenario } from "./share";

const title = "Playoff simulator";
export const metadata = shareMetadata(title,
  "Try the remaining scores, check playoff paths and share a hypothetical bracket.", "/simulator");

type Query = Record<string, string | string[] | undefined>;
const sectionLink = textLink("inline-flex min-h-11 items-center text-sm");
export default async function SimulatorPage({ searchParams }: { searchParams: Promise<Query> }) {
  const params = await searchParams;
  function read(key: string, max = 128) {
    const raw = singleSearchParam(params[key]);
    if (raw === null || (raw && (raw.length > max || !/^[A-Za-z0-9_.-]+$/.test(raw)))) notFound();
    return raw;
  }
  const requested = read("team");
  const p = read("p", 4096);
  const b = read("b", 650);
  const [season, viewer] = await Promise.all([resolveSeasonScope(read("season")), getSessionUser()]);
  const empty = (description: string) => (
    <div className="space-y-5">
      <LandscapeHeader scene="match" compact title={title} subtitle={season?.name} />
      <EmptyState title="No projection available" description={description}
        action={<Link href="/schedule" className={buttonClasses("secondary")}>League schedule</Link>} />
    </div>
  );
  if (!season || !["REGULAR_SEASON", "PLAYOFFS", "COMPLETE"].includes(season.status)) {
    return empty("The simulator opens when the regular season starts.");
  }
  if (parseFormatConfig(season.formatConfig).kind === "UNREADABLE") {
    return empty("The saved format could not be read. Ask an admin to check the season settings.");
  }
  const [teams, matches, mine] = await Promise.all([
    prisma.team.findMany({ where: { seasonId: season.id },
      orderBy: [{ name: "asc" }, { id: "asc" }],
      select: { id: true, name: true, logoUrl: true, withdrawn: true, groupKey: true } }),
    getSeasonMatches(season.id),
    viewer && !requested ? prisma.teamMember.findFirst({
      where: { userId: viewer.id, seasonId: season.id }, select: { teamId: true },
    }) : null,
  ]);
  if (teams.length < 2 || !matches.length) return empty("This season needs published fixtures first.");
  const byId = new Map(teams.map((team) => [team.id, team]));
  if (requested && !byId.has(requested)) notFound();
  const focus = requested ?? mine?.teamId ?? teams.find((t) => !t.withdrawn)?.id ?? null;
  const input = { teams, matches, season };
  const { href, read: decode } = simulationCodec(input);
  const parsed = decode(p, b);
  const view = projectScenario(input, { focus, results: parsed.results, bracket: parsed.bracket });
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
  const teamById = (id: string) => byId.get(id)!;
  return (
    <ScenarioNavigation>
      <LandscapeHeader scene="match" compact title={title} subtitle={season.name}
        action={<ShareScenario key={path} path={path} caption={caption} />} />
      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <Badge tone="accent">What if?</Badge>
          <span role="status" data-sim-count={count} className="text-sm font-semibold">{count} {count === 1 ? "pick" : "picks"}</span>
          <Link href={reset} scroll={false} className={sectionLink}>Reset picks</Link>
          <Link href="/schedule#standings" className={sectionLink}>Official standings →</Link>
        </div>
        <p className="text-sm leading-relaxed text-muted">
          Pick scores to update the standings and bracket. Completed results and games already won stay locked.
          Your picks live in this link and never change the league.
        </p>
        {(parsed.stale || view.dropped) && <p role="status" className="text-sm text-accent">
          Some picks no longer fit the fixtures or results. Only valid scores are shown.
        </p>}
        <nav aria-label="Focus team" className="flex max-h-36 flex-wrap gap-2 overflow-y-auto border-t border-line-soft py-2 sm:max-h-44">
          {teams.map((team) => <Link key={team.id} href={teamHref(team.id)} scroll={false}
            aria-current={focus === team.id ? "true" : undefined}
            className={buttonClasses(focus === team.id ? "primary" : "secondary", "sm", "min-h-10 max-w-full whitespace-normal")}>
            <TeamCrest name={team.name} seed={team.id} logoUrl={team.logoUrl} size={22} />
            <span className="min-w-0 [overflow-wrap:anywhere]">{team.name}</span>
          </Link>)}
        </nav>
        <nav className="flex flex-wrap items-center gap-x-5" aria-label="Simulator sections">
          {!!options.length && <a href="#sim-games" className={sectionLink}>Remaining series</a>}
          <a href="#sim-outlook" className={sectionLink}>Standings and paths</a>
          <a href="#sim-bracket" className={sectionLink}>Bracket</a>
        </nav>
      </Card>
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
                {canSweep(true) && <Link href={presetWin} scroll={false} className={buttonClasses("secondary", "sm")}>Win out</Link>}
                {canSweep(false) && <Link href={presetLoss} scroll={false} className={buttonClasses("secondary", "sm")}>Lose out</Link>}
                {(canSweep(true) || canSweep(false)) && (
                  <span className="w-full text-xs text-muted">Uses the widest possible margin in each remaining series for this team.</span>
                )}
              </div>
            )}
            <div className="space-y-4 lg:max-h-[max(38rem,80vh)] lg:overflow-y-auto lg:pr-2">
              {[...games].map(([label, rows]) => (
                <section key={label} className="space-y-2">
                  <h3 className="font-semibold text-muted">{label}</h3>
                  {rows.map((row) => <ResultChoice key={row.match.id} item={row} state={state} href={href}
                    home={teamById(row.match.homeTeamId)} away={teamById(row.match.awayTeamId)} />)}
                </section>
              ))}
            </div>
            <a href="#sim-outlook" className={sectionLink}>See updated standings →</a>
          </section>
        )}
        <SimOutlook field={view.field} baseline={view.baseline} report={view.report} teams={teams}
          focus={focus} teamHref={teamHref} matches={view.matches} />
      </div>
      <SimDraw bracket={bracket} teams={teams} focus={focus} scoreHref={scoreHref} />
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
    <Card className={cn("min-w-0 space-y-2 p-3", pick && "border-accent/60")}>
      <div data-sim-match={match.id} className="space-y-2">
        <Link className={textLink("flex flex-wrap justify-between gap-x-3 text-xs")} href={"/matches/" + match.id}>
          {match.scheduledAt ? <LocalTime ts={match.scheduledAt.getTime()} variant="full"
            initial={formatLeagueMatchTime(match.scheduledAt, "full")} /> : "Time pending"}
          <span>{match.status === "LIVE" ? "Live · " + match.homeScore + "–" + match.awayScore + " · " : ""}Bo{match.bestOf} →</span>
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
              <Link key={value} data-sim-result={value} aria-current={selected ? "true" : undefined}
                href={next(score)} scroll={false}
                className={buttonClasses(selected ? "accent" : "secondary", "sm", "min-h-11 min-w-14 tabular-nums")}>
                {score.homeScore}–{score.awayScore}
              </Link>
            );
          })}
          {pick && <Link data-sim-clear-match href={next(null)} scroll={false} className={sectionLink}>Clear</Link>}
        </nav>
      </div>
    </Card>
  );
}
