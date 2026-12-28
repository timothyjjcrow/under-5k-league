import Link from "@/components/app-link";
import { LandscapeHeader } from "@/components/landscape/landscape-header";
import { playoffStatusLine } from "@/components/playoff-outlook";
import { RootingCards } from "@/components/rooting-cards";
import { Badge, Card, EmptyState, TeamCrest, buttonClasses, textLink } from "@/components/ui";
import { escapeDiscordText } from "@/lib/discord-escape";
import { getMatchStreams } from "@/lib/match-stream-service";
import { streamListingCursor } from "@/lib/result-sync-status";
import { rootingGuide } from "@/lib/rooting";
import { shareMetadata } from "@/lib/share-metadata";
import { loadSimulationView } from "@/lib/simulation-view";
import { withScore } from "@/lib/simulator";
import { ScenarioNavigation, ScenarioTeams } from "../simulator/scenario-navigation";
import { ShareScenario } from "../simulator/share";

const title = "Who should I root for?";
export const metadata = shareMetadata(title,
  "See which other series affect your team's playoff spot and watch live coverage.", "/rooting");

type Query = Record<string, string | string[] | undefined>;
const action = textLink("inline-flex items-center min-h-11 text-sm");

export default async function RootingPage({ searchParams }: { searchParams: Promise<Query> }) {
  const projection = await loadSimulationView(await searchParams);
  if ("description" in projection || !projection.input.season.isActive ||
    projection.input.season.status !== "REGULAR_SEASON" || !projection.focus) {
    const empty = "description" in projection;
    return (
      <div className="space-y-5">
        <LandscapeHeader scene="match" compact title={title}
          subtitle={empty ? projection.seasonName : projection.input.season.name} />
        <EmptyState title="The rooting guide opens during the regular season"
          description={empty ? projection.description : "See the bracket for the latest playoff results."}
          action={empty
            ? <Link href="/schedule" className={buttonClasses("secondary")}>League schedule</Link>
            : <Link rel="nofollow" href={projection.href(projection.view.state) + "#sim-bracket"} className={buttonClasses("secondary")}>Playoff bracket</Link>} />
      </div>
    );
  }

  const { input, byId, focus, href, view, stale } = projection;
  const { state, matches } = view;
  const team = byId.get(focus)!;
  const teams = input.teams.filter(t => !t.withdrawn);
  const guide = rootingGuide({ ...input, matches }, focus);
  const coverage = guide.series.length ? await getMatchStreams() : null;
  const outlook = view.report?.teams.get(focus);
  const count = state.results.size + state.bracket.size;
  const path = href(state, "/rooting");
  const caption = "**Who should I root for?** · " + escapeDiscordText(team.name, 70) +
    (count ? " · " + count + (count === 1 ? " hypothetical result" : " hypothetical results") : "");
  const clear = href({ focus, results: new Map(), bracket: new Map() }, "/rooting");
  return (
    <div data-rooting-focus={focus} data-tv-cursor={coverage ? streamListingCursor(coverage) : undefined}>
      <ScenarioNavigation page="/rooting" announcement={team.name + " · " + count + (count === 1 ? " pick" : " picks")}>
        <LandscapeHeader scene="match" compact title={title} subtitle={input.season.name}
          action={<ShareScenario key={path} path={path} caption={caption} />} />
        <Card className="space-y-3 p-4">
          <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2">
            <div className="flex min-w-0 items-center gap-3">
              <TeamCrest name={team.name} logoUrl={team.logoUrl} seed={team.id} size={42} />
              <div className="min-w-0 [overflow-wrap:anywhere]">
                <h2 id="rooting-team" tabIndex={-1} className="scroll-mt-28 font-display text-xl font-semibold">{team.name}</h2>
                {outlook && !view.field.tiebreakers.error && !team.withdrawn &&
                  <p className="text-sm text-muted">{playoffStatusLine(outlook)}</p>}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
              {count ? <>
                <Badge tone="accent">{count} {count === 1 ? "pick" : "picks"}</Badge>
                <Link rel="nofollow" href={clear} className={action}>Reset picks</Link>
              </> : <Link href="/schedule#standings" className={action}>Official standings</Link>}
              <Link rel="nofollow" href={href(state)} className={buttonClasses("secondary", "sm")}>Playoff simulator →</Link>
            </div>
          </div>
          {count > 0 && (
            <details className="rounded-lg border border-line-soft px-3 text-sm">
              <summary className="cursor-pointer py-3 font-medium">Review picks · {count}</summary>
              {state.bracket.size > 0 && (
                <p className="flex flex-wrap items-center justify-between gap-x-3 border-b border-line-soft text-muted">
                  {state.bracket.size} playoff {state.bracket.size === 1 ? "pick" : "picks"} carried over to the simulator
                  <Link rel="nofollow" className={action} scroll={false}
                    href={href({ ...state, bracket: new Map() }, "/rooting")}>Clear bracket picks</Link>
                </p>
              )}
              <ul className="divide-y divide-line-soft" data-rooting-picks>
                {view.options.map(({ match }) => {
                  const score = state.results.get(match.id);
                  if (!score) return null;
                  const home = byId.get(match.homeTeamId)!.name;
                  const away = byId.get(match.awayTeamId)!.name;
                  const results = withScore(state.results, match.id, null);
                  return (
                    <li key={match.id} className="flex flex-wrap items-center justify-between gap-x-3">
                      <span className="min-w-0 flex-1 basis-44 [overflow-wrap:anywhere]">
                        Week {match.week} · {home} <strong>{score.homeScore}–{score.awayScore}</strong> {away}
                      </span>
                      <Link rel="nofollow" href={href({ ...state, results }, "/rooting")} scroll={false}
                        className={action} aria-label={"Remove pick for " + home + " vs " + away}>Remove</Link>
                    </li>
                  );
                })}
              </ul>
            </details>
          )}
          {stale && <p role="status" className="text-sm text-accent">Some shared picks no longer fit the fixtures or results.</p>}
          <ScenarioTeams label="Choose your team" count={teams.length}>
            {teams.map(t => (
              <Link rel="nofollow" key={t.id} href={href({ ...state, focus: t.id }, "/rooting")} scroll={false}
                aria-current={focus === t.id ? "true" : undefined}
                className={buttonClasses(focus === t.id ? "selected" : "secondary", "sm", "min-h-10 max-w-full whitespace-normal")}>
                <TeamCrest name={t.name} seed={t.id} logoUrl={t.logoUrl} size={22} />
                <span className="min-w-0 [overflow-wrap:anywhere]">{t.name}</span>
              </Link>
            ))}
          </ScenarioTeams>
        </Card>
        {guide.series.length ? (
          <section className="space-y-3">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
              <h2 className="font-display text-xl font-semibold">
                {guide.mode === "exact" ? "Other games that matter" : "How the table could change"}
              </h2>
              <p className="text-sm font-medium text-muted">
                {guide.groupKey && "Group " + guide.groupKey + " · "}Top {guide.cut} advance
              </p>
            </div>
            <div className="max-w-prose space-y-2 text-sm leading-relaxed text-muted">
              {guide.mode === "exact" ? <>
                <p>We checked all {guide.total?.toLocaleString("en-US")} ways the remaining series could finish in normal play.
                  A recommended result helps in at least one case and never hurts if all other scores stay the same.</p>
                <p>Each finish counts once, regardless of how likely it is. Pick a score to update this guide.</p>
              </> : <p>{guide.reason} Each score shows what would change if only that series finished now.</p>}
            </div>
            <RootingCards guide={guide} teams={input.teams} focus={focus} matches={matches}
              streams={coverage?.streams ?? []}
              scoreHref={(id, score) => href({ ...state, results: withScore(state.results, id, score) }, "/rooting")} />
          </section>
        ) : <EmptyState title="No other series to compare" description={guide.reason ?? undefined}
          action={<Link rel="nofollow" href={href(state) + "#sim-outlook"} className={buttonClasses("secondary")}>See playoff paths</Link>} />}
      </ScenarioNavigation>
    </div>
  );
}
