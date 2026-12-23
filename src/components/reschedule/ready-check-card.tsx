"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  cancelReschedule,
  lockInReschedule,
  respondReschedule,
  voteReschedule,
  type ReadyCheckActionResult,
} from "@/app/actions/reschedule";
import { ActionForm, SubmitButton } from "@/components/action-form";
import Link from "@/components/app-link";
import { LocalTime, useLocalTimeText } from "@/components/local-time";
import { offerLinkCopy } from "@/components/manual-link";
import { pushToast } from "@/components/toaster";
import { Avatar, buttonClasses } from "@/components/ui";
import { MATCH_ANCHOR, matchAnchorPath } from "@/lib/match-anchors";
import { formatLeagueMatchTime } from "@/lib/match-time";
import { standinHubPath } from "@/lib/standin-offer";
import {
  lockOffered,
  withMyAnswer,
  type ReadyAnswer,
  type ReadyCheckOptionView,
  type ReadyCheckSideView,
  type ReadyCheckView,
} from "@/lib/reschedule-ready-check";
import { cn } from "@/lib/utils";
import { coverClashes, lockImpact } from "./calendar";
import { ProposeTimes, type ProposeTimesProps } from "./propose-times";
import { LeagueClock, TimeStack, type TimeParts } from "./time-chip";

const POLL_MS = 15_000;
const POLL_TIMEOUT_MS = 8_000;

/**
 * The reschedule ready check, live. Everyone playing the match answers each
 * offered time with one tap; their side's pips fill in as answers land (the
 * card polls GET /api/reschedule while its tab is visible). Captains get
 * "Lock it in" once the other captain has said yes, the opposing captain can
 * decline or counter with other times, and the proposer can withdraw. When a
 * time locks in, the page re-renders with LockedInCard in this card's place.
 *
 * Server-rendered times come in as `timeParts` (each time's day/date/time in
 * the server's zone) so hydration matches; the browser then shows them on
 * the viewer's own clock.
 */
export function ReadyCheckCard({
  initialView,
  timeParts,
  kickoffLabel,
  composer,
}: {
  initialView: ReadyCheckView;
  timeParts: Record<string, TimeParts>;
  /** Server "full" label of the current kickoff (LocalTime's snapshot). */
  kickoffLabel: string | null;
  /** The propose form's settings, for captains (a counter-proposal). */
  composer: ProposeTimesProps | null;
}) {
  const router = useRouter();
  const [view, setView] = useState(initialView);
  // A server re-render (after any action elsewhere on the page) hands down a
  // fresh view: adopt it.
  const [seenInitial, setSeenInitial] = useState(initialView);
  const [countering, setCountering] = useState(false);
  const [stale, setStale] = useState(false);
  if (seenInitial !== initialView) {
    setSeenInitial(initialView);
    setView(initialView);
    setStale(false);
    // A counter-offer just replaced the ready check: close its form.
    if (seenInitial.requestId !== initialView.requestId) setCountering(false);
  }
  const [busy, setBusy] = useState<number | null>(null);
  const busyRef = useRef(false);
  // Bumped as each of the viewer's answers settles: a poll sent before the
  // latest one carries an older card and is dropped.
  const answersRef = useRef(0);

  // Poll while the ready check can still settle and this tab is on screen.
  // Spectators never poll: their strip is static.
  const pollable = view.open && view.viewer.kind !== "spectator";
  const matchId = view.matchId;
  const requestId = view.requestId;
  useEffect(() => {
    if (!pollable) return;
    let stopped = false;
    let inFlight = false;
    let missed = 0;
    const tick = async () => {
      if (stopped || inFlight || busyRef.current || document.visibilityState !== "visible")
        return;
      inFlight = true;
      const answersAtSend = answersRef.current;
      try {
        const res = await fetch(
          `/api/reschedule?match=${encodeURIComponent(matchId)}`,
          { cache: "no-store", signal: AbortSignal.timeout(POLL_TIMEOUT_MS) },
        );
        if (!res.ok) throw new Error("Ready check unavailable");
        if (stopped || busyRef.current) return;
        const body = (await res.json()) as { view?: ReadyCheckView | null };
        if (stopped || busyRef.current || answersRef.current !== answersAtSend)
          return;
        if (!body.view || body.view.requestId !== requestId ||
            body.view.viewer.id !== initialView.viewer.id ||
            body.view.viewer.kind !== initialView.viewer.kind || !body.view.open) {
          // New offer, new viewer or changed permissions need fresh server props.
          stopped = true;
          router.refresh();
          return;
        }
        missed = 0;
        setStale(false);
        setView(body.view);
      } catch {
        if (!stopped && ++missed >= 2) setStale(true);
      } finally {
        inFlight = false;
      }
    };
    const id = window.setInterval(tick, POLL_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void tick();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      window.clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [pollable, matchId, requestId, router, initialView]);

  const answer = async (timeMs: number, ready: boolean) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(timeMs);
    const before = view;
    setView(withMyAnswer(view, timeMs, ready ? "ready" : "out"));
    let result: ReadyCheckActionResult;
    try {
      result = await voteReschedule({ matchId, requestId, timeMs, ready });
    } catch {
      // The answer may have landed; the page's next read will say. Never
      // show it as failed.
      busyRef.current = false;
      answersRef.current += 1;
      setBusy(null);
      pushToast(
        "info",
        "We couldn't confirm your answer — reloading to check where it stands.",
      );
      router.refresh();
      return;
    }
    busyRef.current = false;
    answersRef.current += 1;
    setBusy(null);
    if (result.error) {
      setView(before);
      pushToast("error", result.error);
      return;
    }
    if (result.locked) {
      // The action re-rendered the page: the "Locked in!" card replaces this
      // one. Refresh as well in case that render was lost in transit.
      if (result.message) pushToast("success", result.message);
      router.refresh();
      return;
    }
    if (result.message) pushToast("info", result.message);
    if (result.view === null || (result.view && result.view.requestId !== requestId)) {
      router.refresh();
      return;
    }
    if (result.view) setView(result.view);
    // A captain's "Waiting on you" list sits outside this card and was
    // rendered with the page: refresh it, or "Answer the ready check" stays
    // up after they have.
    if (view.viewer.kind === "captain") router.refresh();
  };

  const { viewer } = view;
  const isCaptain = viewer.kind === "captain";
  const opposingCaptain = isCaptain && !viewer.isProposer;
  const live = view.options.filter((o) => !o.passed);
  const passed = view.options.filter((o) => o.passed);
  const answered = live.filter((o) => o.myAnswer !== null).length;
  const discordOff = composer?.discord === "off";
  const optionId = (timeMs: number) => `ready-${requestId}-${timeMs}`;
  const actionsId = `ready-actions-${requestId}`;
  const renderOption = (option: ReadyCheckOptionView) => (
    <OptionCard
      key={option.timeMs}
      id={optionId(option.timeMs)}
      option={option}
      view={view}
      parts={timeParts[String(option.timeMs)]}
      busy={busy === option.timeMs}
      locked={busy !== null}
      conflicts={composer ? coverClashes(option.timeMs, composer.calendar) : []}
      discordOff={discordOff}
      onAnswer={(ready) => void answer(option.timeMs, ready)}
    />
  );

  return (
    <div
      id={MATCH_ANCHOR.reschedule}
      tabIndex={-1}
      className="@container relative min-w-0 scroll-mt-36 overflow-hidden rounded-[var(--radius)] border border-accent/40 bg-gradient-to-br from-accent/15 via-surface to-surface"
    >
      <div className="space-y-4 p-4 sm:p-5">
        <header className="space-y-1.5">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-accent">
            <span aria-hidden>⏳ </span>Reschedule · ready check
          </p>
          <h3 className="font-display text-xl font-semibold leading-snug text-fg [overflow-wrap:anywhere]">
            {headline(view, live, answered)}
          </h3>
          <p className="text-sm text-muted [overflow-wrap:anywhere]">
            {view.home.name} vs {view.away.name} · Proposed by{" "}
            <strong className="text-fg">{viewer.isProposer ? "you" : view.proposer.name}</strong>
          </p>
          <p className="text-sm text-muted">
            {view.kickoffMs != null ? (
              <>
                Current kickoff ·{" "}
                <strong className="inline-block text-fg">
                  <LocalTime
                    ts={view.kickoffMs}
                    variant="full"
                    initial={kickoffLabel ?? ""}
                  />
                </strong>
                <br />Keep this time until a new one locks in.
              </>
            ) : "No kickoff set yet."}
          </p>
          {view.note ? (
            <blockquote className="mt-2 rounded-lg rounded-tl-none border border-line bg-surface-2/60 px-3 py-2 text-sm text-fg [overflow-wrap:anywhere]">
              <span aria-hidden className="mr-1 text-muted">
                “
              </span>
              {view.note}
              <span aria-hidden className="ml-0.5 text-muted">
                ”
              </span>
            </blockquote>
          ) : null}
        </header>

        {!view.open ? (
          <p className="rounded-lg border border-line bg-surface-2/50 px-3 py-2 text-sm text-muted">
            This match can&apos;t be moved any more, so the ready check is
            closed.
          </p>
        ) : null}

        {stale ? (
          <div role="status" className="flex flex-wrap items-center gap-2 rounded-lg border border-accent/50 px-3 py-2 text-sm">
            <p className="min-w-0 flex-1 basis-48">Live updates paused. Check the latest answers before locking.</p>
            <button type="button" onClick={() => router.refresh()} className={buttonClasses("secondary", "sm")}>
              Refresh
            </button>
          </div>
        ) : null}

        {live.length ? (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-x-2 text-xs">
              <span aria-live="polite" className="font-medium text-fg">
                {viewer.canAnswer ? `You’ve answered ${answered}/${live.length} · ` : ""}Your time
              </span>
              {isCaptain && view.open ? (
                <div className="flex flex-wrap gap-x-3 text-info">
                  <button
                    type="button"
                    className="min-h-10 underline-offset-4 hover:underline"
                    onClick={async () => {
                      const url = window.location.origin + matchAnchorPath(matchId, MATCH_ANCHOR.reschedule);
                      try {
                        await navigator.clipboard.writeText(url);
                        pushToast("success", "Ready check link copied. Nothing sent.");
                      } catch {
                        offerLinkCopy(url);
                      }
                    }}
                  >
                    Copy ready check link
                  </button>
                  <button type="button" className="min-h-10 underline-offset-4 hover:underline"
                    onClick={() => jumpTo(actionsId)}>
                    {viewer.isProposer ? "Edit or withdraw" : "Counter or decline"} ↓
                  </button>
                </div>
              ) : null}
            </div>
            {live.length > 1 ? (
              <div aria-label="Compare and jump to a time" role="group" className="space-y-1.5">
                {live.map((o) => (
                  <button
                    key={o.timeMs}
                    type="button"
                    onClick={() => jumpTo(optionId(o.timeMs))}
                    className="grid min-h-11 w-full grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-x-2 gap-y-1 rounded-lg border border-line bg-surface/75 px-2.5 py-2 text-left text-xs text-muted hover:border-accent focus-visible:outline-2 focus-visible:outline-accent @sm:grid-cols-[minmax(0,1fr)_auto_auto_auto]"
                  >
                    <span className="col-span-full min-w-0 font-semibold text-fg @sm:col-span-1">
                      <LocalTime ts={o.timeMs} variant="full" initial={formatLeagueMatchTime(new Date(o.timeMs), "full")} />
                    </span>
                    <span className="tabular-nums">{o.readyTotal}/{o.seatTotal} in</span>
                    {viewer.canAnswer ? (
                      <span className={cn("w-16 font-medium", o.myAnswer === "ready" ? "text-success" : o.myAnswer === "out" ? "text-danger-soft" : "text-accent")}>
                        {o.myAnswer === "ready" ? "You’re in" : o.myAnswer === "out" ? "You’re out" : "Answer"}
                      </span>
                    ) : null}
                    <span aria-hidden>↓</span>
                  </button>
                ))}
              </div>
            ) : null}
            {viewer.canAnswer ? (
              <p className="text-xs leading-relaxed text-muted">
                {viewer.isProposer ? "You can change your answers." : "Answer each time."}{" "}
                Votes don’t ping Discord. A time locks automatically when both captains and full lineups agree.
                Answers for that time become check-ins.
              </p>
            ) : null}
          </div>
        ) : null}

        {live.length ? <ol className="space-y-3">{live.map(renderOption)}</ol> : null}
        {passed.length ? (
          <details>
            <summary className="cursor-pointer py-2 text-sm text-muted">
              Past options ({passed.length})
            </summary>
            <ol className="space-y-3">{passed.map(renderOption)}</ol>
          </details>
        ) : null}

        {view.open && live.length === 0 ? (
          <p className="text-sm text-muted">
            Every time on offer has passed. A captain can suggest new ones.
          </p>
        ) : null}

        {isCaptain && view.open ? (
          <div id={actionsId} tabIndex={-1} className="scroll-mt-36 space-y-3 border-t border-line pt-4">
            {countering && composer ? (
              <div className="space-y-3">
                <p className="text-sm font-semibold text-fg">
                  {viewer.isProposer ? "Change your times" : "Suggest other times"}
                </p>
                <p className="text-xs text-muted">
                  Replacing this ready check clears all answers, even on times you keep.
                </p>
                <ProposeTimes
                  {...composer}
                  previous={view}
                  submitLabel={
                    viewer.isProposer ? "Send new times" : "Send counter-offer"
                  }
                  onCancel={() => setCountering(false)}
                />
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                {composer ? (
                  <button
                    type="button"
                    disabled={busy !== null}
                    onClick={() => setCountering(true)}
                    className={buttonClasses("secondary", "sm")}
                  >
                    {viewer.isProposer ? "Change times" : "Suggest other times"}
                  </button>
                ) : null}
                {viewer.isProposer ? (
                  <ActionForm
                    action={cancelReschedule}
                    hidden={{ requestId: view.requestId }}
                  >
                    <SubmitButton
                      variant="ghost"
                      size="sm"
                      disabled={busy !== null}
                      confirm="Withdraw this ready check? The schedule stays as shown. No Discord post."
                    >
                      Withdraw
                    </SubmitButton>
                  </ActionForm>
                ) : null}
                {opposingCaptain ? (
                  <ActionForm
                    action={respondReschedule}
                    hidden={{ requestId: view.requestId, response: "decline" }}
                  >
                    <SubmitButton
                      variant="ghost"
                      size="sm"
                      disabled={busy !== null}
                      confirm={`Decline every time ${view.proposer.name} offered? The schedule stays as shown.` +
                        (discordOff ? "" : " Only the proposer can get a Discord mention.")}
                    >
                      None of these work
                    </SubmitButton>
                  </ActionForm>
                ) : null}
              </div>
            )}
          </div>
        ) : null}
        {live.length > 1 ? (
          <button className="min-h-10 text-sm text-info hover:underline" type="button" onClick={() => jumpTo(MATCH_ANCHOR.reschedule)}>
            ↑ Compare times
          </button>
        ) : null}
      </div>
    </div>
  );
}

function jumpTo(id: string) {
  const target = document.getElementById(id);
  target?.focus({ preventScroll: true });
  target?.scrollIntoView({ block: "start" });
}

function headline(view: ReadyCheckView, live: ReadyCheckOptionView[], answered: number): string {
  const { viewer } = view;
  const n = live.length;
  if (!view.open) return "Ready check closed";
  if (!n) return "No future times left";
  if (viewer.isProposer && live.some(lockOffered)) return "The other captain agrees. Review the lineup.";
  if (viewer.isProposer) return "Ready check sent — waiting on everyone else";
  if (!viewer.canAnswer)
    return n === 1
      ? "The captains are agreeing a new time"
      : `The captains are agreeing a new time (${n} options)`;
  if (answered === 0)
    return n === 1 ? "Can you make the new time?" : `Can you make any of these ${n} times?`;
  if (answered < n) return "Thanks — answer the rest too";
  return "All answered. You can still change your mind.";
}

function OptionCard({
  id,
  conflicts,
  discordOff,
  option,
  view,
  parts,
  busy,
  locked,
  onAnswer,
}: {
  id: string;
  conflicts: string[];
  discordOff: boolean;
  option: ReadyCheckOptionView;
  view: ReadyCheckView;
  parts: TimeParts | undefined;
  busy: boolean;
  locked: boolean;
  onAnswer: (ready: boolean) => void;
}) {
  const fallback = parts ?? { day: "", date: "", time: "" };
  const confirmTime = useLocalTimeText(
    option.timeMs,
    "full",
    `${fallback.day}, ${fallback.date}, ${fallback.time}`,
  );
  const canAnswer = view.viewer.canAnswer && !option.passed;
  const isCaptain = view.viewer.kind === "captain";
  const showLock = isCaptain && lockOffered(option);
  const stuck = view.open && option.everyoneIn && !option.passed;
  const impact = lockImpact(option);
  const pct = option.seatTotal
    ? Math.round((option.readyTotal / option.seatTotal) * 100)
    : 0;

  return (
    <li
      id={id}
      tabIndex={-1}
      className={cn(
        "min-w-0 scroll-mt-36 rounded-xl border bg-surface/80 p-3 focus-visible:outline-2 focus-visible:outline-accent sm:p-4",
        option.everyoneIn
          ? "border-success/60"
          : option.leading
            ? "border-accent/60"
            : "border-line",
      )}
    >
      <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
        <div id={`${id}-time`}>
          <TimeStack ts={option.timeMs} initial={fallback} size="lg" />
          <LeagueClock ts={option.timeMs} />
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {option.passed ? (
            <span className="rounded-full border border-line bg-surface-2 px-2 py-0.5 text-xs font-medium text-muted">
              Passed
            </span>
          ) : option.everyoneIn ? (
            <span className="rounded-full border border-success/40 bg-success/15 px-2 py-0.5 text-xs font-medium text-success">
              ✓ Everyone&apos;s in
            </span>
          ) : option.leading ? (
            <span className="rounded-full border border-accent/40 bg-accent/15 px-2 py-0.5 text-xs font-medium text-accent">
              ★ Most ready
            </span>
          ) : null}
        </div>
      </div>

      {isCaptain && !option.passed && conflicts.length > 0 ? (
        <p className="mt-2 text-sm text-accent [overflow-wrap:anywhere]">
          Standin clash · {conflicts.join(", ")} booked elsewhere.{" "}
          <Link href={standinHubPath(view.matchId)} className="underline underline-offset-2">
            Check cover
          </Link>
        </p>
      ) : null}

      <div className="mt-3 space-y-2">
        <SideRow side={option.home} captain={option.captains.home} named={view.named} />
        <SideRow side={option.away} captain={option.captains.away} named={view.named} />
      </div>

      <div className="mt-3">
        <div
          role="img"
          aria-label={`${option.readyTotal} of ${option.seatTotal} players ready`}
          className="h-1.5 overflow-hidden rounded-full bg-line"
        >
          <div
            className={cn(
              "h-full rounded-full transition-[width] duration-500 motion-reduce:transition-none",
              option.everyoneIn ? "bg-success" : "bg-accent",
            )}
            style={{ width: `${pct}%` }}
          />
        </div>
        <p className="mt-1.5 text-xs text-muted [overflow-wrap:anywhere]">
          <span className="tabular-nums text-fg">
            {option.readyTotal}/{option.seatTotal}
          </span>{" "}
          ready · {option.statusLine}
        </p>
        {stuck ? (
          <p className="mt-1 text-xs text-accent [overflow-wrap:anywhere]">
            {isCaptain
              ? "The match hasn't moved to this time yet. Lock it in to move it."
              : "The match hasn't moved to this time yet: a captain can lock it in."}
          </p>
        ) : null}
      </div>

      {canAnswer || showLock ? (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {canAnswer ? (
            <div
              role="group"
              aria-label="Can you make this time?"
              aria-describedby={`${id}-time`}
              className="grid min-w-0 flex-1 basis-48 grid-cols-2 gap-2 @md:flex-none"
            >
              <button
                type="button"
                aria-pressed={option.myAnswer === "ready"}
                disabled={locked}
                onClick={() => onAnswer(true)}
                className={cn(
                  buttonClasses(
                    option.myAnswer === "ready" ? "primary" : "secondary",
                    "sm",
                  ),
                  option.myAnswer === "ready" &&
                    "bg-success text-black hover:bg-success/90",
                  "min-h-11 px-2 sm:min-h-9 sm:px-3",
                )}
              >
                {busy && option.myAnswer === "ready" ? "…" : "✓ I'm in"}
              </button>
              <button
                type="button"
                aria-pressed={option.myAnswer === "out"}
                disabled={locked}
                onClick={() => onAnswer(false)}
                className={cn(
                  buttonClasses(
                    option.myAnswer === "out" ? "danger" : "secondary",
                    "sm",
                  ),
                  "min-h-11 px-2 sm:min-h-9 sm:px-3",
                )}
              >
                {busy && option.myAnswer === "out" ? "…" : "✗ Can't"}
              </button>
            </div>
          ) : null}
          {showLock ? (
            <ActionForm
              action={lockInReschedule}
              hidden={{
                requestId: view.requestId,
                optionTs: String(option.timeMs),
              }}
              className="w-full @md:ml-auto @md:w-auto"
            >
              <SubmitButton
                variant="accent"
                size="sm"
                disabled={locked}
                aria-describedby={`${id}-time`}
                className="min-h-11 w-full sm:min-h-9 @md:w-auto"
                confirm={lockConfirm(confirmTime, impact, conflicts, discordOff)}
              >
                {view.viewer.isProposer ? "🔒 Lock it in" : "🔒 Accept & lock in"}
              </SubmitButton>
            </ActionForm>
          ) : null}
          {showLock ? (
            <div className="w-full text-xs leading-relaxed text-muted [overflow-wrap:anywhere]">
              <p>“I’m in” is your vote. <strong className="text-fg">Locking moves both teams now.</strong> {impact.own}</p>
              {impact.out || impact.waiting ? (
                <p className="text-accent">
                  After locking · {impact.out} out · {impact.waiting} awaiting check-in
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

function lockConfirm(
  when: string,
  impact: ReturnType<typeof lockImpact>,
  conflicts: string[],
  discordOff: boolean,
): string {
  return [
    `Move both teams to ${when}?`,
    impact.own,
    impact.out || impact.waiting ? `${impact.out} out · ${impact.waiting} still to check in.` : null,
    conflicts.length ? `Standin clash · ${conflicts.join(", ")} booked elsewhere.` : null,
    "Answers for this time replace the old check-ins. Standins stay booked.",
    discordOff
      ? "Discord announcements are off. Tell both teams the new time."
      : "Discord can mention the proposer, standins and players who still need to answer.",
  ].filter(Boolean).join("\n\n");
}

const ANSWER_STYLE: Record<"ready" | "out" | "waiting", string> = {
  ready: "border-success bg-success text-black",
  out: "border-danger bg-danger/20 text-danger-soft",
  waiting: "border-dashed border-muted/60 bg-transparent text-muted",
};

function answerWord(answer: ReadyAnswer): string {
  return answer === "ready" ? "in" : answer === "out" ? "can't make it" : "hasn't answered";
}

function SideRow({
  side,
  captain,
  named,
}: {
  side: ReadyCheckSideView;
  captain: ReadyAnswer;
  named: boolean;
}) {
  const waiting = side.seats.filter((s) => s.answer === null);
  // Before anyone on the side answers, one line says so instead of a roll call.
  const nobodyYet = named && waiting.length > 0 && waiting.length === side.seats.length;
  const waitingNames = named && !nobodyYet ? waiting.map((s) => s.name) : [];
  const outNames = named
    ? side.seats.filter((s) => s.answer === "out").map((s) => s.name)
    : [];
  // The pips are avatars and initials, and a phone has no hover for their
  // titles, so everyone who answered is named in words too.
  const inNames = named
    ? side.seats.filter((s) => s.answer === "ready").map((s) => s.name)
    : [];
  return (
    <div className="min-w-0">
      {/* Phones: name, count and captain on one line, the pips below it.
          Wider: name, pips, count, captain in one row. */}
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1.5">
        <span
          className="min-w-0 flex-1 truncate text-sm font-medium text-fg sm:w-32 sm:flex-none"
          title={side.name}
        >
          {side.name}
        </span>
        <ul
          aria-label={`${side.name}: ${side.ready} in, ${side.out} can't, ${side.pending} waiting`}
          className="order-last flex w-full min-w-0 flex-wrap items-center gap-1 sm:order-none sm:w-auto sm:flex-1"
        >
          {side.seats.map((seat, i) => {
            const key = seat.answer ?? "waiting";
            const label = seat.name
              ? `${seat.me ? "You" : seat.name}: ${answerWord(seat.answer)}`
              : `A player: ${answerWord(seat.answer)}`;
            return (
              <li key={seat.userId ?? `${key}-${i}`} title={label}>
                {seat.name ? (
                  <span
                    role="img"
                    aria-label={label}
                    className={cn(
                      "block rounded-full ring-2",
                      seat.answer === "ready"
                        ? "ready-pop ring-success"
                        : seat.answer === "out"
                          ? "ring-danger opacity-70"
                          : "opacity-50 ring-line grayscale",
                      seat.me && "ring-offset-2 ring-offset-surface",
                    )}
                  >
                    <Avatar name={seat.name} src={seat.avatar} size={22} />
                  </span>
                ) : (
                  <span
                    role="img"
                    aria-label={label}
                    className={cn(
                      "flex h-[22px] w-[22px] items-center justify-center rounded-full border-2 text-xs font-bold",
                      ANSWER_STYLE[key],
                      seat.answer === "ready" && "ready-pop",
                    )}
                  >
                    <span aria-hidden>
                      {seat.answer === "ready" ? "✓" : seat.answer === "out" ? "✗" : ""}
                    </span>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
        <span className="shrink-0 text-xs tabular-nums text-muted">
          {side.ready}/{side.need || side.seats.length}
        </span>
        <span
          role="img"
          aria-label={`Captain ${answerWord(captain)}`}
          title={`Captain ${answerWord(captain)}`}
          className={cn(
            "shrink-0 rounded-full border px-1.5 text-xs font-semibold",
            captain === "ready"
              ? "border-success/50 bg-success/15 text-success"
              : captain === "out"
                ? "border-danger/50 bg-danger/15 text-danger-soft"
                : "border-line text-muted",
          )}
        >
          C{captain === "ready" ? " ✓" : captain === "out" ? " ✗" : ""}
        </span>
      </div>
      {nobodyYet ? (
        <p className="mt-1 text-xs text-muted sm:pl-34">No answers yet</p>
      ) : inNames.length || waitingNames.length || outNames.length ? (
        <p className="mt-1 text-xs text-muted [overflow-wrap:anywhere] sm:pl-34">
          {inNames.length ? (
            <span className="text-success">In: {inNames.join(", ")}</span>
          ) : null}
          {inNames.length && outNames.length ? " · " : null}
          {outNames.length ? (
            <span className="text-danger-soft">Can&apos;t: {outNames.join(", ")}</span>
          ) : null}
          {(inNames.length || outNames.length) && waitingNames.length ? " · " : null}
          {waitingNames.length ? <span>Waiting on {waitingNames.join(", ")}</span> : null}
        </p>
      ) : null}
    </div>
  );
}
