import { SiteResult } from "@/components/tv-spoilers";
import Link from "@/components/app-link";
import { SectionLink } from "@/components/section-nav";
import { Badge, Card, SectionTitle, TeamCrest, buttonClasses, textLink } from "@/components/ui";
import { doubleSlotCode } from "@/lib/double-elimination";
import type { SimBracket, SimBracketRow, SimSide } from "@/lib/sim-bracket";
import { sameScore, type SimScore, type SimTeam } from "@/lib/simulator";
import { cn } from "@/lib/utils";
import styles from "./draw.module.css";
import { EmptyRounds } from "./empty-rounds";

type DrawProps = {
  bracket: SimBracket;
  teams: SimTeam[];
  focus: string | null;
  scoreHref: (key: string, score: SimScore | null) => string;
};
type DrawContext = {
  byId: Map<string, SimTeam>;
  focus: string | null;
  scoreHref: DrawProps["scoreHref"];
};

const slotId = (slot: string) => "sim-slot-" + slot;
const scoreText = ({ homeScore, awayScore }: SimScore) => homeScore + "–" + awayScore;

function TeamLine({ side, score, winner, context }: {
  side: SimSide;
  score?: number;
  winner: boolean;
  context: DrawContext;
}) {
  const team = side.teamId ? context.byId.get(side.teamId) : undefined;
  if (!team) {
    return side.from ? (
      <SectionLink id={slotId(side.from)} className={textLink("flex min-h-11 items-center px-2 text-xs")}>
        {side.label}
      </SectionLink>
    ) : <p className="flex min-h-11 items-center px-2 text-xs text-muted">{side.label}</p>;
  }
  const tracked = team.id === context.focus;
  return (
    <div className={cn("flex min-h-11 items-center gap-2 rounded-lg px-2 py-1.5",
      winner && "bg-success/10", tracked && "border-l-2 border-accent")}>
      <TeamCrest name={team.name} seed={team.id} logoUrl={team.logoUrl} size={28} />
      <div className="min-w-0 flex-1">
        <p className={cn("text-sm font-semibold", tracked && "text-accent")}>
          {team.name}{tracked && <span className="sr-only"> (followed team)</span>}
        </p>
        <p className="text-xs text-muted">{side.label}</p>
      </div>
      {winner && <span className="text-success"><span aria-hidden>✓</span><span className="sr-only">Winner</span></span>}
      {score !== undefined && (
        <span className={cn("font-display text-xl font-bold tabular-nums", winner ? "text-success" : "text-muted")}>{score}</span>
      )}
    </div>
  );
}

function Series({ row, context }: { row: SimBracketRow; context: DrawContext }) {
  const { byId, focus, scoreHref } = context;
  const { key, official, live, pick } = row;
  const result = official ?? pick ?? live;
  const tracked = !!focus && (row.home.teamId === focus || row.away.teamId === focus);
  const home = byId.get(row.home.teamId ?? "")?.name ?? row.home.label;
  const away = byId.get(row.away.teamId ?? "")?.name ?? row.away.label;
  const heading = slotId(row.slot) + "-label";
  return (
    <Card id={slotId(row.slot)} data-sim-slot={row.slot} role="group" aria-labelledby={heading}
      className={cn("w-full min-w-0 scroll-mt-32 p-3 [overflow-wrap:anywhere]",
        tracked && "border-accent/60 bg-gradient-to-b from-accent/5 to-transparent")}>
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-x-2 text-xs">
        <h4 id={heading} className="font-semibold">{row.label}</h4>
        <span className="text-muted">Bo{row.bestOf}</span>
      </div>
      <div className="space-y-1 border-y border-line-soft py-1">
        <SiteResult fallback={<>
          <TeamLine side={row.home} winner={false} context={context} />
          <TeamLine side={row.away} winner={false} context={context} />
        </>}>
          <TeamLine side={row.home} score={result?.homeScore} winner={!!row.winnerId && row.winnerId === row.home.teamId} context={context} />
          <TeamLine side={row.away} score={result?.awayScore} winner={!!row.winnerId && row.winnerId === row.away.teamId} context={context} />
        </SiteResult>
      </div>
      <div className="flex min-h-10 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
        {row.matchId && (
          <Link href={"/matches/" + encodeURIComponent(row.matchId)} className={textLink("inline-flex min-h-10 items-center")}>
            <SiteResult fallback={live ? "Live" : "Match details"}>
              {official ? "Official result" : live ? "Live " + scoreText(live) : "Scheduled series"}
            </SiteResult>
            <span className="sr-only"> · {home} vs {away}</span>
          </Link>
        )}
        {pick && key && !official ? (
          <>
            <Badge tone="accent">Your pick</Badge>
            <Link rel="nofollow" data-sim-clear href={scoreHref(key, null)} scroll={false} className={textLink("ml-auto inline-flex min-h-10 items-center")}>
              Clear<span className="sr-only"> pick for {row.label}</span>
            </Link>
          </>
        ) : !row.matchId && (
          <span className="text-muted">{key ? "Pick a score" : "Awaiting matchup"}</span>
        )}
      </div>
      {key && !official && row.options.length > 0 && (
        <div className="flex flex-wrap gap-1.5" role="group" aria-label={"Pick a score for " + row.label}>
          {row.options.toReversed().map((score) => {
            const active = sameScore(pick, score);
            const code = score.homeScore + "-" + score.awayScore;
            return (
              <Link rel="nofollow" key={code} data-sim-score={code} href={scoreHref(key, score)} scroll={false}
                aria-current={active ? "true" : undefined}
                aria-label={scoreText(score) + " · " + home + " vs " + away}
                className={buttonClasses(active ? "accent" : "secondary", "sm", "min-h-11 min-w-11 flex-1 basis-11 px-1 tabular-nums")}>
                {scoreText(score)}
              </Link>
            );
          })}
        </div>
      )}
    </Card>
  );
}

function zone(row: SimBracketRow) {
  const code = doubleSlotCode(row.slot);
  if (code?.startsWith("U")) return "Upper bracket";
  if (code?.startsWith("L")) return "Lower bracket";
  return "Finals";
}

function Tree({ rows, label, context }: { rows: SimBracketRow[]; label: string; context: DrawContext }) {
  const rounds = new Map<number, SimBracketRow[]>();
  for (const row of rows) {
    const stage = rounds.get(row.round) ?? [];
    stage.push(row);
    rounds.set(row.round, stage);
  }
  const stages = Array.from(rounds.values());
  const waiting = (stage: SimBracketRow[]) => stage.every((row) => !row.home.teamId && !row.away.teamId);
  const empty = stages.filter(waiting).length;
  const tree = (
      <div className={styles.stages} data-stages={stages.length}>
        {stages.map((stage, index) => (
          <div className={styles.round} key={stage[0].round} data-waiting={waiting(stage) || undefined}>
            {stage.map((row) => {
              const next = stages[index + 1];
              const target = next?.find((game) => game.home.from === row.slot || game.away.from === row.slot);
              const join = target && (stage.length === next.length ? "across"
                : target.home.from === row.slot ? "down" : "up");
              return (
                <div className={styles.cell} key={row.slot} data-join={join}>
                  <Series row={row} context={context} />
                </div>
              );
            })}
          </div>
        ))}
      </div>
  );
  return (
    <section className={styles.tree}>
      <h3 className={cn("mb-2 font-display text-lg font-semibold", !label && "sr-only")}>{label || "Knockout rounds"}</h3>
      {empty > 0 ? <EmptyRounds count={empty}>{tree}</EmptyRounds> : tree}
    </section>
  );
}

export function SimDraw({ bracket, teams, focus, scoreHref }: DrawProps) {
  const { rows, double, championId, blocker } = bracket;
  const byId = new Map(teams.map((team) => [team.id, team]));
  const context = { byId, focus, scoreHref };
  const team = focus ? byId.get(focus) : null;
  const route = team ? rows.filter((r) => r.home.teamId === team.id || r.away.teamId === team.id) : [];
  const final = rows.at(-1);
  const champion = championId && final?.winnerId === championId ? byId.get(championId) : null;
  return (
    <section id="sim-bracket" aria-label="Playoff bracket" className="min-w-0 scroll-mt-28 space-y-4">
      <SectionTitle aside={double ? "Double elimination" : "Single elimination"}>Playoff bracket</SectionTitle>
      {blocker && <p role="status" className="rounded-xl border border-accent/40 bg-accent/5 p-3 text-sm">{blocker}</p>}
      {rows.length > 0 && (
        <div className="space-y-1 text-sm text-muted">
          {bracket.provisional && <p>Seeds may change as the remaining series finish.</p>}
          {rows.some((row) => row.key) && <p>Pick scores in team order, top team first. Changing a winner clears picks for matchups that change.</p>}
          {double && <p>An upper bracket loss sends a team to the lower bracket. A lower bracket loss ends its run.
            {bracket.reset && " A win by the lower bracket team in the grand final forces a second series."}</p>}
        </div>
      )}
      {team && route.length > 0 && (
        <nav aria-label={"Playoff path for " + team.name}
          className="flex flex-wrap items-center gap-x-3 rounded-xl border border-line bg-surface/60 px-3 py-1 text-sm">
          <span className="py-2 font-semibold text-accent [overflow-wrap:anywhere]">{team.name}’s path</span>
          {route.map((row, index) => (
            <SectionLink key={row.slot} id={slotId(row.slot)} className={textLink("inline-flex min-h-11 items-center gap-2")}>
              {index > 0 && <span aria-hidden className="text-muted">→</span>}
              {row.label}
            </SectionLink>
          ))}
        </nav>
      )}
      {rows.length > 0 && (double ? ["Upper bracket", "Lower bracket", "Finals"] : [""]).map((label) => {
        const part = double ? rows.filter((row) => zone(row) === label) : rows;
        return part.length ? <Tree key={label} rows={part} context={context} label={label} /> : null;
      })}
      {champion && (
        <div data-sim-champion={champion.id} role="status"
          className="flex items-center justify-center gap-3 rounded-xl border border-accent/40 bg-gradient-to-r from-accent/5 via-accent/15 to-accent/5 p-4">
          <TeamCrest name={champion.name} seed={champion.id} logoUrl={champion.logoUrl} size={46} />
          <div className="min-w-0 [overflow-wrap:anywhere]">
            <p className="text-xs font-semibold uppercase tracking-wide text-accent">
              {final?.official ? "League champion" : "Projected champion"}
            </p>
            <p className="font-display text-2xl font-bold">{champion.name}</p>
          </div>
          <span aria-hidden className="text-3xl">🏆</span>
        </div>
      )}
    </section>
  );
}
