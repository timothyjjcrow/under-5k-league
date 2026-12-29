"use client";

import { useMemo } from "react";
import Link from "@/components/app-link";
import { LocalTime } from "@/components/local-time";
import { playoffStatusLine } from "@/components/playoff-outlook";
import { ShareScenario } from "@/components/share-scenario";
import { SiteResult } from "@/components/tv-spoilers";
import { Button, Card, buttonClasses, textLink } from "@/components/ui";
import { useViewTab } from "@/components/view-tabs";
import { escapeDiscordText } from "@/lib/discord-escape";
import { formatLeagueMatchTime } from "@/lib/match-time";
import { rootingGuide } from "@/lib/rooting";
import { teamsStillIn } from "@/lib/sim-bracket";
import {
  projectScenario, sameScore, simulationCodec, sweep, withScore,
  type ScoreOption, type SimScore, type SimState, type SimTeam,
} from "@/lib/simulator";
import { cn } from "@/lib/utils";
import { ScenarioComparison } from "./comparison";
import { SimDraw } from "./draw";
import { SimOutlook } from "./outlook";
import { RootingCards } from "./rooting-cards";
import { SeriesFilter } from "./series-filter";
import type { WhatIfData, WhatIfQuery } from "./what-if";

const inline = textLink("inline-flex min-h-11 items-center text-sm");

/** A button that removes itself drops keyboard focus on the page. Put it
 * back near where it was, unless the reader has already moved on. */
function keepFocus(id: string) {
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (document.activeElement === document.body) document.getElementById(id)?.focus({ preventScroll: true });
  }));
}

export default function WhatIfBoard({ data, query, view: tab, onChange, onClose }: {
  data: WhatIfData;
  query: WhatIfQuery;
  view: "table" | "bracket";
  onChange: (path: string) => void;
  onClose: () => void;
}) {
  const [, openView] = useViewTab();
  const { input, streams, rooting } = data;
  const { focus: asked, p, b } = query;
  const { codec, byId, focus, view, stale } = useMemo(() => {
    const codec = simulationCodec(input);
    const byId = new Map(input.teams.map((team) => [team.id, team]));
    const focus = byId.has(asked) ? asked : null;
    const parsed = codec.read(p, b);
    const view = projectScenario(input, { focus, results: parsed.results, bracket: parsed.bracket });
    return { codec, byId, focus, view, stale: parsed.stale || view.dropped || (!focus && asked !== "1") };
  }, [input, asked, p, b]);
  const { state, options, bracket } = view;
  const guide = useMemo(() => tab === "table" && rooting && focus &&
    options.some(({ match }) => match.phase === "REGULAR" && ![match.homeTeamId, match.awayTeamId].includes(focus))
    ? rootingGuide({ ...input, matches: view.matches }, focus) : null, [input, view, options, focus, rooting, tab]);

  const set = (next: SimState) => onChange(codec.href(next));
  const path = codec.href(state);
  const count = state.results.size + state.bracket.size;
  const focused = focus ? byId.get(focus) : undefined;
  const champion = bracket.championId ? byId.get(bracket.championId) : undefined;
  const championLabel = bracket.rows.at(-1)?.official ? "League champion" : "Projected champion";
  const scenario = focus ? view.report?.teams.get(focus) : undefined;
  const points = view.field.standings.find((row) => row.teamId === focus)?.points;
  const order = scenario?.outlook ?? scenario;
  const place = (rank: number) => (scenario?.groupKey ?? "#") + rank;
  const range = order?.bestRank && order.worstRank
    ? " · " + place(order.bestRank) + (order.bestRank === order.worstRank ? "" : "–" + place(order.worstRank)) : "";
  const caption = "**Playoff scenario** · " + count + (count === 1 ? " pick" : " picks") +
    (focused ? " · " + escapeDiscordText(focused.name, 70) : "") +
    (champion ? "\n" + championLabel + " · " + escapeDiscordText(champion.name, 70) : "");
  // Once teams are out, follow one that can still play, or the one already followed.
  const alive = options.length === 0 ? teamsStillIn(bracket.rows) : null;
  const teams = alive ? input.teams.filter((team) => alive.has(team.id) || team.id === focus) : input.teams;
  const onTeam = (teamId: string | null) => set({ ...state, focus: teamId });
  const onResult = (id: string, score: SimScore | null) => set({ ...state, results: withScore(state.results, id, score) });

  return (
    <div data-sim-board={tab} className="space-y-5">
      <Card className="space-y-2 border-accent/50 p-3 sm:p-4">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <h2 className="font-display text-xl font-semibold">What if?</h2>
          <span role="status" data-sim-count={count} className="text-sm font-semibold text-accent">
            {count} {count === 1 ? "pick" : "picks"}
          </span>
          {count > 0 && <button type="button" className={inline}
            onClick={() => set({ focus, results: new Map(), bracket: new Map() })}>Reset picks</button>}
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {count > 0 && <ShareScenario key={path} path={path + (tab === "bracket" ? "#sim-bracket" : "")} caption={caption} />}
            <Button type="button" size="sm" variant="secondary" className="min-h-11" onClick={onClose}>
              {tab === "table" ? "Back to the real table" : "Back to the real bracket"}
            </Button>
          </div>
        </div>
        <p className="text-sm leading-relaxed text-muted">
          {tab === "table" ? "Pick scores to see how the table and bracket would change." : "Pick scores to play out the bracket."}
          {" "}Nothing here changes the league.
        </p>
        <label className="flex flex-wrap items-center gap-2 text-sm">
          <span className="font-medium">Follow a team</span>
          <select value={focus ?? ""} onChange={(event) => onTeam(event.target.value || null)}
            className="min-h-11 min-w-0 max-w-full flex-1 basis-48 rounded-lg border border-line bg-surface-2 px-3 text-base sm:max-w-xs sm:text-sm">
            <option value="">No team</option>
            {teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}
          </select>
        </label>
        {stale && <p role="status" className="text-sm text-accent">
          Some picks no longer fit the fixtures or results. Only valid scores are shown.
        </p>}
        {count > 0 && <PickReview state={state} options={options} byId={byId} set={set} />}
        {focused && !focused.withdrawn && !view.field.tiebreakers.error && scenario && points !== undefined && (
          <ScenarioComparison key={input.season.id} seasonId={input.season.id} onRestore={onChange} current={{
            path, count, team: focused.name, status: playoffStatusLine(scenario),
            finish: points + (points === 1 ? " point" : " points") + range,
            champion: champion ? championLabel + " · " + champion.name : "",
          }} />
        )}
      </Card>
      {tab === "bracket" ? (
        <>
          {options.length > 0 && (
            <p className="flex flex-wrap items-center gap-x-3 text-sm text-muted">
              {state.results.size} of {options.length} regular-season scores picked. They set the seeds here.
              <button type="button" className={inline} onClick={() => openView("table")}>Pick those scores</button>
            </p>
          )}
          <SimDraw bracket={bracket} teams={input.teams} focus={focus}
            onScore={(key, score) => set({ ...state, bracket: withScore(state.bracket, key, score) })} />
        </>
      ) : (
        <>
          <div className="grid min-w-0 grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
            <Remaining options={options} state={state} focused={focused} byId={byId} set={set} onResult={onResult} />
            <div className="min-w-0 space-y-3">
              <SimOutlook field={view.field} baseline={view.baseline} report={view.report} teams={input.teams}
                focus={focus} onTeam={onTeam} matches={view.matches} />
              <Button type="button" variant="secondary" className="w-full" onClick={() => openView("bracket")}>
                See the bracket with these scores
              </Button>
            </div>
          </div>
          {rooting && !focus && (
            <section id="sim-rooting">
              <h2 className="font-display text-xl font-semibold">Who should I root for?</h2>
              <p className="mt-1 text-sm text-muted">Follow a team above to see which other games help it.</p>
            </section>
          )}
          {focused && guide && (
            <section id="sim-rooting" data-rooting-focus={focused.id} className="min-w-0 space-y-3">
              <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                <h2 id="rooting-heading" tabIndex={-1} className="font-display text-xl font-semibold [overflow-wrap:anywhere]">
                  Who should {focused.name} fans root for?
                </h2>
                {guide.series.length > 0 && <p className="text-sm font-medium text-muted">
                  {guide.groupKey && "Group " + guide.groupKey + " · "}Top {guide.cut} advance
                </p>}
              </div>
              {guide.series.length > 0 ? <>
                {guide.mode === "exact" ? (
                  <details className="max-w-prose text-sm leading-relaxed text-muted">
                    <summary className="flex min-h-11 w-fit cursor-pointer items-center font-medium text-info hover:underline">How we work this out</summary>
                    <p>We checked all {guide.total?.toLocaleString("en-US")} ways the remaining series could finish in normal play.
                      A recommended result helps in at least one case and never hurts if all other scores stay the same.
                      Each finish counts once, regardless of how likely it is.</p>
                  </details>
                ) : <p className="max-w-prose text-sm leading-relaxed text-muted">{guide.reason} Each score shows what would change if only that series finished now.</p>}
                <RootingCards guide={guide} teams={input.teams} focus={focused.id} matches={view.matches} streams={streams}
                  onScore={(id, score) => { onResult(id, score); keepFocus("rooting-heading"); }} />
              </> : <p className="text-sm text-muted">{guide.reason ?? "No other series to compare."}</p>}
            </section>
          )}
        </>
      )}
    </div>
  );
}

/** Every series still to play, by week, with one tap per score. */
function Remaining({ options, state, focused, byId, set, onResult }: {
  options: ScoreOption[];
  state: SimState;
  focused: SimTeam | undefined;
  byId: Map<string, SimTeam>;
  set: (state: SimState) => void;
  onResult: (id: string, score: SimScore | null) => void;
}) {
  const weeks = new Map<string, ScoreOption[]>();
  for (const item of options) {
    const label = (item.match.phase === "TIEBREAKER" ? "Tiebreaker · " : "") + "Week " + item.match.week;
    const group = weeks.get(label) ?? [];
    group.push(item);
    weeks.set(label, group);
  }
  const { focus } = state;
  const own = options.filter(({ match }) => match.homeTeamId === focus || match.awayTeamId === focus);
  const canSweep = (win: boolean) => own.every(({ match, scores }) =>
    scores.some((score) => (focus === match.homeTeamId) === win
      ? score.homeScore > score.awayScore : score.awayScore > score.homeScore));
  return (
    <section id="sim-games" className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="sim-games-heading" tabIndex={-1} className="font-display text-xl font-semibold">Series still to play</h2>
        <span className="text-sm tabular-nums text-muted">{state.results.size} of {options.length} picked</span>
      </div>
      {own.length > 0 && focused && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="min-w-0 font-medium [overflow-wrap:anywhere]">{focused.name}</span>
          {([true, false] as const).map((win) => canSweep(win) && (
            <Button key={String(win)} type="button" size="sm" variant="secondary" className="min-h-11"
              title="Uses the widest possible margin in each series this team has left"
              onClick={() => set(sweep(options, state, win))}>{win ? "Win out" : "Lose out"}</Button>
          ))}
        </div>
      )}
      <SeriesFilter all={options.length} own={own.length} open={options.length - state.results.size}>
        {[...weeks].map(([label, rows]) => (
          <section key={label} className="space-y-2">
            <h3 className="font-semibold text-muted">{label}</h3>
            {rows.map((row) => <ResultChoice key={row.match.id} item={row} state={state} onResult={onResult}
              home={byId.get(row.match.homeTeamId)!} away={byId.get(row.match.awayTeamId)!} />)}
          </section>
        ))}
      </SeriesFilter>
      <a href="#sim-outlook" className={cn(inline, "lg:hidden")}>See the projected table</a>
    </section>
  );
}

/** Every pick in one place, so a long scenario can be trimmed without
 * hunting for its cards. */
function PickReview({ state, options, byId, set }: {
  state: SimState; options: ScoreOption[]; byId: Map<string, SimTeam>; set: (state: SimState) => void;
}) {
  return (
    <details className="rounded-lg border border-line-soft px-3 text-sm">
      <summary className="cursor-pointer py-3 font-medium">Review picks · {state.results.size + state.bracket.size}</summary>
      {state.bracket.size > 0 && (
        <p className="flex flex-wrap items-center justify-between gap-x-3 border-b border-line-soft text-muted">
          {state.bracket.size} playoff {state.bracket.size === 1 ? "pick" : "picks"} in the bracket
          <button type="button" className={inline} onClick={() => set({ ...state, bracket: new Map() })}>Clear bracket picks</button>
        </p>
      )}
      <ul className="divide-y divide-line-soft" data-sim-picks>
        {options.map(({ match }) => {
          const score = state.results.get(match.id);
          if (!score) return null;
          const home = byId.get(match.homeTeamId)!.name;
          const away = byId.get(match.awayTeamId)!.name;
          return (
            <li key={match.id} className="flex flex-wrap items-center justify-between gap-x-3">
              <span className="min-w-0 flex-1 basis-44 [overflow-wrap:anywhere]">
                Week {match.week} · {home} <strong>{score.homeScore}–{score.awayScore}</strong> {away}
              </span>
              <button type="button" className={inline} aria-label={"Remove pick for " + home + " vs " + away}
                onClick={() => set({ ...state, results: withScore(state.results, match.id, null) })}>Remove</button>
            </li>
          );
        })}
      </ul>
    </details>
  );
}

function ResultChoice({ item, state, onResult, home, away }: {
  item: ScoreOption; state: SimState; onResult: (id: string, score: SimScore | null) => void; home: SimTeam; away: SimTeam;
}) {
  const { match, scores } = item;
  const { focus } = state;
  const pick = state.results.get(match.id);
  const heading = "sim-match-" + match.id;
  return (
    <Card data-own={home.id === focus || away.id === focus} data-picked={!!pick}
      className={cn("min-w-0 space-y-2 p-3", pick && "border-accent/60")}>
      <div data-sim-match={match.id} role="group" aria-label={home.name + " vs " + away.name + " score"} className="space-y-2">
        <Link className={textLink("flex flex-wrap justify-between gap-x-3 text-xs")} href={"/matches/" + match.id}>
          {match.scheduledAt ? <LocalTime ts={match.scheduledAt.getTime()} variant="full"
            initial={formatLeagueMatchTime(match.scheduledAt, "full")} /> : "Time pending"}
          <span>
            {match.status === "LIVE" && <>Live · <SiteResult>{match.homeScore}–{match.awayScore} · </SiteResult></>}
            Bo{match.bestOf} →
          </span>
        </Link>
        <div id={heading} tabIndex={-1} className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 text-sm font-semibold [overflow-wrap:anywhere]">
          <span className={cn("min-w-0", home.id === focus && "text-accent")}>{home.name}</span>
          <span className="font-normal text-muted">vs</span>
          <span className={cn("min-w-0 text-right", away.id === focus && "text-accent")}>{away.name}</span>
        </div>
        <div className="flex items-center gap-3">
          <div className="grid min-w-0 flex-1 auto-cols-fr grid-flow-col gap-2">
            {scores.toReversed().map((score) => {
              const value = score.homeScore + "-" + score.awayScore;
              const selected = sameScore(pick, score);
              return (
                <button type="button" key={value} data-sim-result={value} aria-pressed={selected}
                  onClick={() => onResult(match.id, selected ? null : score)}
                  className={buttonClasses(selected ? "accent" : "secondary", "sm", "min-h-11 min-w-0 px-0 tabular-nums sm:px-0")}>
                  {score.homeScore}–{score.awayScore}
                </button>
              );
            })}
          </div>
          {pick && <button type="button" data-sim-clear-match className={inline}
            onClick={() => { onResult(match.id, null); keepFocus(heading); }}>Clear</button>}
        </div>
      </div>
    </Card>
  );
}
