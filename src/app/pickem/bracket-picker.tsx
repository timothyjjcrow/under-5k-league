"use client";

import { useContext, useState } from "react";
import { PendingContext, SubmitButton } from "@/components/action-form";
import { TeamCrest } from "@/components/ui";
import { fillBracket, keptPicks, type BracketPicks, type BracketSeries, type FilledSeries } from "@/lib/bracket-pickem";
import { cn } from "@/lib/utils";

export type BracketTeam = { name: string; logoUrl: string | null };
type Teams = Record<string, BracketTeam>;

const pointsLabel = (points: number) => `${points} ${points === 1 ? "point" : "points"}`;

function waitingFor(source: string, series: readonly BracketSeries[]): string {
  const from = series.find((slot) => slot.code === source.slice(2));
  return `${source.startsWith("L:") ? "Loser" : "Winner"} of ${from?.label ?? "an earlier series"}`;
}

/** The draw, one column a round, drawn by `side` for each team of a series. */
function Draw({ filled, side }: {
  filled: readonly FilledSeries[];
  side: (slot: FilledSeries, teamId: string | null, index: 0 | 1) => React.ReactNode;
}) {
  const rounds = [...new Set(filled.map((slot) => slot.round))];
  return (
    <div className="grid gap-x-4 gap-y-5 [grid-template-columns:repeat(auto-fit,minmax(min(14rem,100%),1fr))]">
      {rounds.map((round) => {
        const slots = filled.filter((slot) => slot.round === round);
        return (
          <section key={round} aria-label={slots[0].roundLabel} className="flex min-w-0 flex-col gap-2">
            <h3 className="flex flex-wrap items-baseline justify-between gap-x-2 text-sm font-semibold">
              {slots[0].roundLabel}
              <span className="text-xs font-normal text-muted">
                {slots.length > 1 ? `${pointsLabel(slots[0].points)} each` : pointsLabel(slots[0].points)}
              </span>
            </h3>
            <div className="flex flex-1 flex-col justify-around gap-2.5">
              {slots.map((slot) => (
                <div key={slot.code} role="group" aria-label={slot.label} className="min-w-0 space-y-1 rounded-lg border border-line bg-surface-2/35 p-1.5">
                  {side(slot, slot.home, 0)}
                  {side(slot, slot.away, 1)}
                </div>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

const SIDE = "flex min-h-11 w-full min-w-0 items-center gap-2 rounded-md border px-2 text-left text-sm sm:min-h-10";

function Name({ id, teams }: { id: string; teams: Teams }) {
  const team = teams[id];
  return (
    <>
      <TeamCrest name={team?.name ?? "?"} seed={id} logoUrl={team?.logoUrl} size={22} className="shrink-0 rounded" />
      <span className="min-w-0 flex-1 truncate font-medium" title={team?.name}>{team?.name ?? "?"}</span>
    </>
  );
}

function Waiting({ slot, index, series }: { slot: FilledSeries; index: 0 | 1; series: readonly BracketSeries[] }) {
  return (
    <span className={cn(SIDE, "border-dashed border-line text-xs text-muted")}>
      {slot.from ? waitingFor(slot.from[index], series) : "To be decided"}
    </span>
  );
}

/** Call every series, round by round. Later rounds fill from the picks. */
export function BracketPicker({ series, teams, initial }: {
  series: BracketSeries[];
  teams: Teams;
  initial: BracketPicks;
}) {
  const pending = useContext(PendingContext);
  const [picks, setPicks] = useState<BracketPicks>(initial);
  const filled = fillBracket(series, picks);
  const kept = keptPicks(filled);
  const made = Object.keys(kept.picks).length;
  const champion = filled.find((slot) => slot.final)?.pick;
  const choose = (code: string, teamId: string) => setPicks((now) =>
    keptPicks(fillBracket(series, { ...keptPicks(fillBracket(series, now)).picks, [code]: teamId })).picks);
  return (
    <div className="space-y-4">
      <input type="hidden" name="picks" value={JSON.stringify(kept.picks)} />
      <Draw filled={filled} side={(slot, teamId, index) => teamId ? (
        <button
          key={index}
          type="button"
          disabled={pending}
          aria-pressed={slot.pick === teamId}
          onClick={() => choose(slot.code, teamId)}
          className={cn(SIDE, "transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 disabled:opacity-60",
            slot.pick === teamId ? "border-accent/70 bg-accent/15 text-accent" : "border-line bg-surface hover:border-muted/60")}
        >
          <Name id={teamId} teams={teams} />
          {slot.pick === teamId ? <span aria-hidden>✓</span> : null}
        </button>
      ) : <Waiting key={index} slot={slot} index={index} series={series} />} />
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line-soft pt-3">
        <p role="status" className="min-w-0 text-sm">
          <strong className="tabular-nums">{`${made} of ${series.length} picked`}</strong>
          <span className="text-muted">{champion ? ` · Champion: ${teams[champion]?.name ?? "?"}` : ""}</span>
        </p>
        <SubmitButton variant="accent" disabled={!kept.complete}>
          {Object.keys(initial).length ? "Update bracket" : "Save bracket"}
        </SubmitButton>
      </div>
    </div>
  );
}

/** Someone's called bracket beside what happened. */
export function CalledBracket({ series, teams, picks, results, out }: {
  series: BracketSeries[];
  teams: Teams;
  picks: BracketPicks;
  /** Winners by series code, for the finished ones. */
  results: Record<string, string>;
  /** Teams with no series left. */
  out: string[];
}) {
  return (
    <Draw filled={fillBracket(series, picks)} side={(slot, teamId, index) => {
      if (!teamId) return <Waiting key={index} slot={slot} index={index} series={series} />;
      const picked = slot.pick === teamId;
      const winner = results[slot.code];
      const mark = !picked ? null
        : winner ? (winner === teamId ? "right" : "wrong")
          : out.includes(teamId) ? "wrong" : "waiting";
      return (
        <span key={index} className={cn(SIDE,
          mark === "right" ? "border-success/50 bg-success/10"
            : mark === "wrong" ? "border-danger/40 bg-danger/[0.07] text-muted"
              : mark ? "border-accent/50 bg-accent/10" : "border-transparent text-muted")}>
          <Name id={teamId} teams={teams} />
          {mark === "right" ? <span className="text-success"><span aria-hidden>✓</span><span className="sr-only">right</span></span>
            : mark === "wrong" ? <span className="text-danger-soft"><span aria-hidden>✗</span><span className="sr-only">wrong</span></span>
              : mark ? <span className="text-xs text-accent">Pick</span> : null}
        </span>
      );
    }} />
  );
}
