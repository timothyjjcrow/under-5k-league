"use client";

// The single-elimination bracket has the classic tournament shape: two
// wings converge on a center grand final crowned by the trophy. Server pages
// build a serializable BracketRound[] via bracketSkeleton() and pass it down;
// mirrorLayout() splits it into wings, this component draws the connectors
// (TBD slots for rounds that don't exist yet) and lets the viewer select,
// hover, or focus a team to light up its path to the final.

import { useEffect, useId, useRef, useState } from "react";
import Link from "@/components/app-link";
import { LiveWatchLink } from "./live-watch-link";
import { useHideResults } from "@/components/tv-spoilers";
import { TeamCrest } from "@/components/ui";
import { LocalTime, useLocalTimeText } from "@/components/local-time";
import { MATCH_STATUS } from "@/lib/constants";
import { DOUBLE_BRACKET } from "@/lib/double-elimination";
import { cn } from "@/lib/utils";
import {
  mirrorLayout,
  type BracketMatchView,
  type BracketRound,
  type BracketSide,
} from "@/lib/bracket-view";

type TraceProps = {
  championTeamId: string | null;
  tracedTeam: string | null;
  selectedTeam: string | null;
  onSelect: (teamId: string | null) => void;
  onHover: (teamId: string | null) => void;
  onFocus: (teamId: string | null) => void;
};

export function Bracket({
  rounds,
  championTeamId,
  preview,
}: {
  rounds: BracketRound[];
  /** Group stage. Show the routes before any teams have earned their seeds. */
  preview?: { reset: boolean };
  championTeamId: string | null;
}) {
  // Selection persists after a tap/click. Pointer and keyboard previews are
  // tracked separately so leaving one input mode restores the other instead
  // of unexpectedly clearing a deliberate selection.
  const [selectedTeam, setSelectedTeam] = useState<string | null>(null);
  const [hoveredTeam, setHoveredTeam] = useState<string | null>(null);
  const [focusedTeam, setFocusedTeam] = useState<string | null>(null);
  const tracedTeam = hoveredTeam ?? focusedTeam ?? selectedTeam;
  const cueId = useId();
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollable, setScrollable] = useState(false);
  useEffect(() => {
    const container = scrollRef.current;
    if (!container) return;
    const observer = new ResizeObserver(() => {
      setScrollable(container.scrollWidth > container.clientWidth + 1);
    });
    observer.observe(container);
    if (container.firstElementChild) observer.observe(container.firstElementChild);
    return () => observer.disconnect();
  }, [rounds]);
  const reset = preview?.reset ?? rounds[0]?.doubleReset;
  const double = reset != null ? doubleLayout(rounds, reset) : null;
  const layout = double ? null : mirrorLayout(rounds);
  if (!layout && !double) return null;
  const final = double ? double.final : layout?.final;
  // Treat the id as a claim, not proof. Public pages resolve it against the
  // raw bracket first; this client-side boundary repeats the final-series
  // invariant so a stale caller cannot light the trophy or badge a finalist
  // who did not actually win this completed grand final.
  const presentedChampionTeamId =
    championTeamId != null &&
    final?.completed === true &&
    final.winnerTeamId === championTeamId &&
    (final.home?.teamId === championTeamId ||
      final.away?.teamId === championTeamId)
      ? championTeamId
      : null;
  const trace: TraceProps = {
    championTeamId: presentedChampionTeamId,
    tracedTeam,
    selectedTeam,
    onSelect: setSelectedTeam,
    onHover: setHoveredTeam,
    onFocus: (teamId) => {
      setFocusedTeam(teamId);
      // A stationary pointer must not mask the team reached by keyboard tab.
      if (teamId != null) setHoveredTeam(null);
    },
  };

  // The latest appearance also tells a phone which side of the mirrored
  // bracket to bring into view. A team can have several earlier cards.
  const latest = new Map<string, { team: BracketSide; matchId: string }>();
  for (const round of rounds) {
    for (const match of round.slots) {
      if (!match) continue;
      for (const team of [match.home, match.away]) {
        if (team) latest.set(team.teamId, { team, matchId: match.id });
      }
    }
  }
  const motion = (): ScrollBehavior =>
    window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
  const follow = (id: string) => {
    setSelectedTeam(id || null);
    const matchId = latest.get(id)?.matchId;
    const view = scrollRef.current;
    if (!view || !matchId) return;
    const card = Array.from(view.querySelectorAll<HTMLElement>("[data-bracket-match]"))
      .find((card) => card.dataset.bracketMatch === matchId);
    card?.scrollIntoView({ inline: "center", block: "nearest", behavior: motion() });
  };

  return (
    <div className="min-w-0">
      {double ? (
        <p className="mb-3 px-3 text-sm text-muted">
          Upper bracket losers move to the lower bracket. A lower bracket loss ends the run.{" "}
          {reset
            ? "If the lower bracket team wins the grand final, a second series decides the title."
            : "One grand final decides the title."}
        </p>
      ) : null}
      {double || layout?.left.length ? (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 px-3">
          {!preview ? <select
            aria-label="Follow a team through the playoff bracket"
            className="min-h-11 w-full min-w-0 rounded-lg border border-line bg-surface-2 px-2 text-base text-fg sm:max-w-64 sm:text-sm"
            value={selectedTeam ?? ""}
            onChange={(event) => follow(event.target.value)}
          >
            <option value="">Follow a team</option>
            {[...latest.values()].sort((a, b) => (a.team.seed ?? Infinity) - (b.team.seed ?? Infinity)).map(({ team }) => (
              <option key={team.teamId} value={team.teamId}>
                {team.seed != null ? `${team.seedLabel ?? team.seed} · ` : ""}{team.name}
              </option>
            ))}
          </select> : null}
          {scrollable ? (
            <div role="group" aria-label="Jump within bracket" className="flex grow gap-1 sm:grow-0">
              {(double ? ["Upper", "Lower", "Final"] : ["← Left", "Final", "Right →"]).map((label, index) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => {
                    const view = scrollRef.current;
                    if (double) {
                      view?.querySelector(`[data-zone="${label}"]`)?.scrollIntoView({
                        block: "nearest", inline: "start", behavior: motion(),
                      });
                    } else if (view) view.scrollTo({
                      left: (view.scrollWidth - view.clientWidth) * index / 2,
                      behavior: motion(),
                    });
                  }}
                  className="min-h-11 flex-1 whitespace-nowrap rounded-lg border border-line px-2 text-sm font-medium hover:bg-surface-2 sm:px-4"
                >
                  {label}
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
      <div
        ref={scrollRef}
        role="region"
        aria-label="Playoff bracket"
        aria-describedby={cueId}
        tabIndex={0}
        onKeyDown={(event) => {
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          event.preventDefault();
          const reduceMotion = window.matchMedia(
            "(prefers-reduced-motion: reduce)",
          ).matches;
          scrollRef.current?.scrollBy({
            left: event.key === "ArrowLeft" ? -240 : 240,
            behavior: reduceMotion ? "auto" : "smooth",
          });
        }}
        className="overflow-x-auto rounded-lg pb-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/60 focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
      >
        {/* Centred when the card is wider than the bracket (auto margins
            fall to zero when it is narrower, so it still scrolls from its
            first round). */}
        {double ? (
          <DoubleBracket draw={double} trace={trace} />
        ) : layout ? (
          <div className="mx-auto flex w-max min-w-max items-stretch">
            {layout.left.map((round, c) => (
              <WingColumn
                key={`L${c}`}
                round={round}
                wing="left"
                inner={c === layout.left.length - 1}
                receives={c > 0}
                trace={trace}
              />
            ))}
            <FinalColumn
              final={layout.final}
              finalName={layout.finalName}
              hasWings={layout.left.length > 0}
              trace={trace}
            />
            {[...layout.right].reverse().map((round, idx) => {
              const c = layout.right.length - 1 - idx;
              return (
                <WingColumn
                  key={`R${c}`}
                  round={round}
                  wing="right"
                  inner={c === layout.right.length - 1}
                  receives={c > 0}
                  trace={trace}
                />
              );
            })}
          </div>
        ) : null}
      </div>
      <p id={cueId} className="mt-1 px-4 pb-3 text-center text-xs text-muted">
        {/* Only a bracket wider than its card scrolls. */}
        <span className={scrollable ? undefined : "sr-only"}>
          Swipe or scroll sideways to explore every round.
          <span className="max-lg:sr-only">{" "}Keyboard: focus the bracket, then use ← and →.</span>
        </span>
        {preview ? null : " Focus or select a team to trace its run."}
      </p>
    </div>
  );
}

/**
 * One wing column. In the left wing feeders flow left→right; in the right
 * wing they flow right→left, so every connector is drawn on the mirrored
 * edge. `inner` columns hold a single slot that lines up with the final's
 * center — a straight stub, no pair vertical.
 */
function WingColumn({
  round,
  wing,
  inner,
  receives,
  trace,
}: {
  round: BracketRound;
  wing: "left" | "right";
  inner: boolean;
  receives: boolean;
  trace: TraceProps;
}) {
  // The edge feeders arrive on / the edge winners leave through.
  const inEdge = wing === "left" ? "left-0" : "right-0";
  const outEdge = wing === "left" ? "right-0" : "left-0";
  const outBorder = wing === "left" ? "border-r" : "border-l";
  return (
    <div className={cn("flex w-56 flex-col sm:w-60", "-ml-px first:ml-0")}>
      <h3
        className={cn(
          "mb-2 h-5 px-4 text-sm font-medium uppercase tracking-wide text-muted",
          wing === "right" && "text-right",
        )}
      >
        {round.name}
      </h3>
      {/* Equal rows (grid 1fr) rather than flex-1 slots: a slot whose names
          wrap to two lines grows every slot in its column with it, so each
          pair's midpoint still meets the next round's card. */}
      <div className="grid flex-1 auto-rows-fr">
        {round.slots.map((m, i) => (
          <div
            key={m?.id ?? `tbd-${wing}-${i}`}
            className="relative flex min-h-[7.5rem] items-center px-4 py-2"
          >
            {receives ? (
              <span
                aria-hidden
                className={cn(
                  "absolute top-1/2 w-4 border-t border-line",
                  inEdge,
                )}
              />
            ) : null}
            {m ? (
              <MatchCard match={m} isFinal={false} trace={trace} />
            ) : (
              <TbdCard />
            )}
            <span
              aria-hidden
              className={cn(
                "absolute top-1/2 w-4 border-t border-line",
                outEdge,
              )}
            />
            {!inner ? (
              // Half-height vertical that meets the sibling's half at the pair
              // midpoint — exactly the next match's center.
              <span
                aria-hidden
                className={cn(
                  "absolute border-line",
                  outEdge,
                  outBorder,
                  i % 2 === 0 ? "bottom-0 top-1/2" : "bottom-1/2 top-0",
                )}
              />
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );
}

/** The center of the tournament: trophy over the grand final. */
function FinalColumn({
  final,
  finalName,
  hasWings,
  trace,
}: {
  final: BracketMatchView | null;
  finalName: string;
  hasWings: boolean;
  trace: TraceProps;
}) {
  const crowned = trace.championTeamId != null;
  return (
    <div className={cn("flex w-56 flex-col sm:w-60", hasWings && "-ml-px")}>
      <h3 className="mb-2 h-5 px-4 text-center text-sm font-semibold uppercase tracking-wide text-accent">
        {finalName}
      </h3>
      <div className="flex flex-1 flex-col">
        {/* Extra headroom so the trophy floats clear of the card even in a
            4-team bracket where every column is only one slot tall, and
            when both finalists' names run to two lines. */}
        <div className="relative flex min-h-[14.5rem] flex-1 items-center px-4 py-2">
          {hasWings ? (
            <>
              <span
                aria-hidden
                className="absolute left-0 top-1/2 w-4 border-t border-line"
              />
              <span
                aria-hidden
                className="absolute right-0 top-1/2 w-4 border-t border-line"
              />
            </>
          ) : null}
          {/* The trophy rides on the card itself, so a taller card (names
              wrapped to two lines) never slides up under it. */}
          <div className="relative min-w-0 flex-1">
            <span
              role="img"
              aria-label={crowned ? "Champion crowned" : "The trophy awaits"}
              title={crowned ? "Champion crowned" : "The trophy awaits"}
              className={cn(
                "pointer-events-none absolute inset-x-0 bottom-full mb-1.5 text-center text-4xl transition-all",
                crowned
                  ? "drop-shadow-[0_0_14px_rgba(251,191,36,0.45)]"
                  : "opacity-40 grayscale",
              )}
            >
              🏆
            </span>
            {final ? (
              <MatchCard match={final} isFinal trace={trace} />
            ) : (
              <TbdCard />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function TbdCard() {
  return (
    <div className="min-w-0 flex-1 rounded-lg border border-dashed border-line/80 px-3 py-2">
      <div className="space-y-1 text-sm italic text-muted">
        <div>TBD</div>
        <div>TBD</div>
      </div>
      <div className="pt-1 text-xs text-muted">Winners advance</div>
    </div>
  );
}

function MatchCard({
  match: m,
  isFinal,
  trace,
  label,
}: {
  match: BracketMatchView;
  label?: string;
  isFinal: boolean;
  trace: TraceProps;
}) {
  const traced =
    trace.tracedTeam != null &&
    (m.home?.teamId === trace.tracedTeam ||
      m.away?.teamId === trace.tracedTeam);
  const live = m.status === MATCH_STATUS.LIVE;
  const homeName = m.home?.name ?? "TBD";
  const awayName = m.away?.name ?? "TBD";
  // The link's aria-label replaces its content as the accessible name, so the
  // <LocalTime> below never reaches a screen reader. m.when was formatted on
  // the server (the league's clock, zone named); read the kickoff in the
  // viewer's zone here too. Called unconditionally (a hook); the server
  // snapshot is m.when.
  const localWhen = useLocalTimeText(m.whenTs ?? 0, "full", m.when ?? "");
  const hidden = useHideResults();
  const matchState = live
    ? hidden ? "live" : `live at ${m.homeScore} to ${m.awayScore}`
    : m.completed
      ? hidden ? "final" : `final at ${m.homeScore} to ${m.awayScore}`
      : m.when
        ? `scheduled for ${m.whenTs != null ? localWhen : m.when}`
        : "details available";
  const matchLinkLabel = `${label ?? (isFinal ? "Grand final" : "Playoff match")}: ${homeName} versus ${awayName}, ${matchState}, best of ${m.bestOf}. View match details`;
  return (
    <div
      data-bracket-match={m.id}
      className={cn(
        "min-w-0 flex-1 rounded-lg border bg-surface-2/40 px-2 py-1.5 transition-colors",
        traced ? "border-info/60 bg-info/10" : "border-line",
        isFinal && m.completed && "border-amber-400/50 bg-amber-400/[0.06]",
      )}
    >
      <TeamRow
        side={m.home}
        score={m.homeScore}
        completed={!hidden && m.completed}
        showScore={!hidden && (m.completed || live)}
        won={!hidden && m.home != null && m.winnerTeamId === m.home.teamId}
        isChampion={
          !hidden && m.home != null && m.home.teamId === trace.championTeamId && isFinal
        }
        trace={trace}
      />
      <TeamRow
        side={m.away}
        score={m.awayScore}
        completed={!hidden && m.completed}
        showScore={!hidden && (m.completed || live)}
        won={!hidden && m.away != null && m.winnerTeamId === m.away.teamId}
        isChampion={
          !hidden && m.away != null && m.away.teamId === trace.championTeamId && isFinal
        }
        trace={trace}
      />
      <Link
        href={`/matches/${m.id}`}
        prefetch={false}
        aria-label={matchLinkLabel}
        className="flex items-center justify-between gap-2 rounded min-h-9 px-1 pt-1 text-xs font-medium text-info hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/60"
      >
        <span className="truncate">
          {live ? (
            <span
              role="status"
              aria-label={hidden ? "Live series" : `Live series — ${m.homeScore}–${m.awayScore}`}
              className="inline-flex items-center gap-1.5 font-medium text-danger"
            >
              <span aria-hidden className="relative flex h-1.5 w-1.5">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-danger opacity-75 motion-reduce:animate-none" />
                <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-danger" />
              </span>
              LIVE
            </span>
          ) : m.completed ? (
            "Box score"
          ) : m.when && m.whenTs != null ? (
            <LocalTime
              ts={m.whenTs}
              variant="short"
              initial={m.whenShort ?? m.when}
            />
          ) : (
            (m.when ?? "Details")
          )}
        </span>
        <span className="shrink-0">Bo{m.bestOf} →</span>
      </Link>
      {!m.completed && <LiveWatchLink matchIds={[m.id]} />}
    </div>
  );
}

function TeamRow({
  side,
  score,
  completed,
  showScore,
  won,
  isChampion,
  trace,
}: {
  side: BracketSide | null;
  score: number;
  completed: boolean;
  showScore: boolean;
  won: boolean;
  isChampion: boolean;
  trace: TraceProps;
}) {
  if (!side) {
    return (
      <div className="flex items-center gap-2 rounded-md px-1 py-1 text-sm italic text-muted">
        <span className="w-4 shrink-0" />
        TBD
      </div>
    );
  }
  const traced = trace.tracedTeam === side.teamId;
  const selected = trace.selectedTeam === side.teamId;
  return (
    <button
      type="button"
      aria-pressed={selected}
      aria-label={`${selected ? "Stop tracing" : "Trace"} ${side.name}${side.seed != null ? `, seed ${side.seedLabel ?? side.seed}` : ""}${showScore ? `, score ${score}` : ""}${isChampion ? ", champion" : completed && won ? ", match winner" : ""} through the playoff bracket`}
      title={`Trace ${side.name}'s bracket run`}
      onClick={() => trace.onSelect(selected ? null : side.teamId)}
      onMouseEnter={() => trace.onHover(side.teamId)}
      onMouseLeave={() => trace.onHover(null)}
      onFocus={() => trace.onFocus(side.teamId)}
      onBlur={() => trace.onFocus(null)}
      className={cn(
        // Reserve two lines even while scores are hidden. Adding the score
        // and winner emphasis can wrap team names and move a link mid-click.
        "flex min-h-11 w-full items-center gap-2 rounded-md px-1 py-1 text-left text-sm",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-info/60",
        traced && "bg-info/15",
        completed && !won && "text-muted",
      )}
    >
      <span className="w-5 shrink-0 text-right font-mono text-xs tabular-nums text-muted">
        {side.seedLabel ?? side.seed ?? ""}
      </span>
      <TeamCrest
        name={side.name}
        seed={side.teamId}
        logoUrl={side.logoUrl}
        size={22}
        className="shrink-0 rounded"
      />
      {/* Two lines, then an ellipsis: "Radiant Raiders" reads whole in a
          narrow column instead of as "Radian…". */}
      <span
        className={cn(
          "min-w-0 flex-1 leading-tight [overflow-wrap:anywhere] line-clamp-2",
          won && "font-semibold",
        )}
      >
        {side.name}
      </span>
      {isChampion ? (
        <span aria-label="Champion" role="img" className="shrink-0 text-xs">
          🏆
        </span>
      ) : null}
      {showScore ? (
        <span
          className={cn(
            "shrink-0 font-mono text-sm tabular-nums",
            won && "font-semibold text-fg",
          )}
        >
          {score}
        </span>
      ) : null}
    </button>
  );
}

/** The order within each playday is fixed by the draw, including slots
 * waiting for a result. A lower win in the first final cannot earn a trophy
 * when the rules require a deciding series. */
function doubleLayout(rounds: BracketRound[], reset: boolean) {
  const matches = new Map<string, BracketMatchView>();
  rounds.forEach(({ slots }, round) => {
    DOUBLE_BRACKET.filter((s) => s.round === round).forEach(({ code }, index) => {
      const match = slots[index];
      if (match) matches.set(code, match);
    });
  });
  const gf = matches.get("GF");
  const decider = matches.get("RESET");
  const showReset = reset && (!gf?.completed || gf.winnerTeamId !== gf.home?.teamId);
  return { matches, showReset, final: showReset ? decider : gf };
}

type DoubleLayout = ReturnType<typeof doubleLayout>;

function DoubleBracket({ draw, trace }: { draw: DoubleLayout; trace: TraceProps }) {
  const sections = [
    {
      title: "Upper bracket",
      rounds: [["UQF1", "UQF2", "UQF3", "UQF4"], ["USF1", "USF2"], ["UBF"], ["GF"]],
    },
    {
      title: "Lower bracket",
      rounds: [["LR1", "LR2"], ["LR3", "LR4"], ["LR5"], ["LBF"]],
    },
  ];
  return (
    <div className="mx-auto w-max min-w-max space-y-5">
      {sections.map(({ title, rounds }) => (
        <section key={title} aria-label={title}>
          <h3 className="sticky left-3 mb-1 w-fit text-sm font-semibold">{title}</h3>
          <div className="flex items-stretch">
            {rounds.map((codes, column) => {
              const next = rounds[column + 1];
              const merge = next && codes.length > next.length;
              return (
                <div key={codes[0]} className="grid w-56 auto-rows-fr sm:w-60">
                  {codes.map((code, index) => (
                    <div key={code} className="relative flex items-center px-3 py-2">
                      {column > 0 ? (
                        <span aria-hidden className="absolute left-0 top-1/2 w-3 border-t border-line" />
                      ) : null}
                      <div className="min-w-0 flex-1">
                        <DoubleSeries code={code} draw={draw} trace={trace} />
                        {code === "GF" && draw.showReset ? (
                          <div className="mt-5">
                            <DoubleSeries code="RESET" draw={draw} trace={trace} />
                          </div>
                        ) : null}
                      </div>
                      {next ? (
                        <span aria-hidden className="absolute right-0 top-1/2 w-3 border-t border-line" />
                      ) : null}
                      {merge ? (
                        <span
                          aria-hidden
                          className={cn("absolute right-0 border-r border-line",
                            index % 2 === 0 ? "bottom-0 top-1/2" : "bottom-1/2 top-0")}
                        />
                      ) : null}
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}

/** A pending card names its actual sources. In particular the first lower
 * round crosses the quarterfinals, so straight winner lines alone are not
 * enough to tell a player which opponent they may face. */
function DoubleSeries({
  code, draw, trace,
}: {
  code: string;
  draw: DoubleLayout;
  trace: TraceProps;
}) {
  const series = DOUBLE_BRACKET.find((s) => s.code === code)!;
  const match = draw.matches.get(code);
  const final = code === "GF" || code === "RESET";
  const sourceName = (source: string) => {
    if (!source.includes(":")) return `Group ${source[0]} · #${source.slice(1)}`;
    const [result, sourceCode] = source.split(":");
    const previous = draw.matches.get(sourceCode);
    if (previous?.completed && previous.winnerTeamId) {
      const side = [previous.home, previous.away].find(
        (s) => s && (s.teamId === previous.winnerTeamId) === (result === "W"),
      );
      if (side) return side.name;
    }
    return `${result === "W" ? "Winner" : "Loser"} of ${sourceCode}`;
  };
  return (
    <div
      data-zone={code === "UQF1" ? "Upper" : code === "LR1" ? "Lower" : code === "GF" ? "Final" : undefined}
      className="scroll-m-4 scroll-mt-28"
    >
      <div className={cn(
        "mb-1 flex items-baseline justify-between gap-1 text-xs font-medium",
        final ? "text-accent" : code.startsWith("U") ? "text-info" : "text-muted",
      )}>
        <span>{series.label.replace(/ · Series \d+$/, "")}</span>
        <span className="font-mono">{code}</span>
      </div>
      {match ? (
        <MatchCard
          match={match}
          isFinal={match === draw.final}
          label={series.label}
          trace={trace}
        />
      ) : (
        <div className="divide-y divide-line-soft rounded-lg border border-dashed border-line bg-surface-2/20 px-3 text-sm text-muted">
          {code === "RESET" ? (
            <div className="py-3">Same finalists, if needed</div>
          ) : series.from.map((source) => (
            <div className="py-2 [overflow-wrap:anywhere]" key={source}>{sourceName(source)}</div>
          ))}
        </div>
      )}
    </div>
  );
}
