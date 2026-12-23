"use client";

import { useState } from "react";
import { proposeReschedule } from "@/app/actions/reschedule";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { LocalDatetimeField } from "@/components/local-datetime-field";
import { LocalTime } from "@/components/local-time";
import { pushToast } from "@/components/toaster";
import { buttonClasses } from "@/components/ui";
import {
  MAX_RESCHEDULE_OPTIONS,
  READY_CHECK_ROSTER_PING_SECONDS,
  RESCHEDULE_NOTE_MAX,
  customTimePrefill,
  normalizeRescheduleNote,
  type ReadyCheckView,
} from "@/lib/reschedule-ready-check";
import { formatLeagueMatchTime } from "@/lib/match-time";
import { cn } from "@/lib/utils";
import { coverClashes, discordTimeDraft, timeProblem, type ProposalCalendar } from "./calendar";
import { LeagueClock, TimeStack, type TimeParts } from "./time-chip";
import { OverlapPicks, type OverlapSuggestions } from "./overlap-picks";

export type ProposeTimesProps = {
  matchId: string;
  scheduleRevision: number;
  calendar: ProposalCalendar;
  standins: string[];
  discord: "off" | "unknown" | { mutedUntil: number | null };
  /** Ranked aggregate estimates only. The individual schedules stay on the server. */
  overlaps?: OverlapSuggestions;
  /** Quick picks that fit the calendar (suggestRescheduleTimes), each with
   *  the server's parts as its hydration snapshot. */
  suggestions: {
    ts: number;
    parts: TimeParts;
    /** kickoffOffsetLabel: "1 hr later", "2 days earlier"; null = no kickoff. */
    offset?: string | null;
  }[];
  /** Earliest / latest instants the custom picker allows. */
  minTs: number;
  maxTs: number | null;
  /** The playoff deadline, for the rule line; null when there is none. */
  deadline: { ts: number; label: string } | null;
  /** Prefill for the custom picker (the current kickoff). */
  kickoffMs: number | null;
};

/**
 * Pick up to three times and send them as a ready check. Quick picks are one
 * tap; any other time goes through the picker on the viewer's own clock.
 * Sending replaces any open proposal (the service supersedes it).
 */
export function ProposeTimes({
  matchId,
  scheduleRevision,
  calendar,
  standins,
  discord,
  overlaps,
  suggestions,
  minTs,
  maxTs,
  deadline,
  kickoffMs,
  previous,
  submitLabel = "Send ready check",
  onCancel,
}: ProposeTimesProps & {
  previous?: ReadyCheckView;
  submitLabel?: string;
  /** Shown as "Never mind" beside submit, for an inline counter-proposal. */
  onCancel?: () => void;
}) {
  // Editing your own offer keeps the usable times and the note. An opponent
  // making a counter-offer starts fresh, never reposting someone else's text.
  const editing = previous?.viewer.isProposer;
  const existing = previous?.options.filter((o) => !o.passed).map((o) => o.timeMs) ?? [];
  const [picked, setPicked] = useState<number[]>(() => editing ? existing : []);
  const [note, setNote] = useState(editing ? previous?.note ?? "" : "");
  const [custom, setCustom] = useState<number | null>(null);
  const full = picked.length >= MAX_RESCHEDULE_OPTIONS;
  const hintId = `propose-hint-${matchId}`;
  const customId = `propose-custom-${matchId}`;
  const limits = { calendar, minTs, maxTs, kickoffMs };
  const problem = custom === null ? null : timeProblem(custom, limits);
  const added = custom !== null && picked.includes(custom);
  const canAdd = !full && !added && custom !== null && !problem;
  const normalized = normalizeRescheduleNote(note);
  const unchanged = !!previous && existing.length === picked.length &&
    existing.every((t, i) => picked[i] === t) &&
    (!editing || ("note" in normalized && normalized.note === previous.note));
  const selected = picked.map((ts) => ({
    ts, issue: timeProblem(ts, limits), conflicts: coverClashes(ts, calendar),
  }));
  const invalid = selected.some((s) => s.issue);
  const quickPicks = suggestions.filter(s => !overlaps?.options.some(o => o.ts === s.ts));

  const toggle = (ts: number) =>
    setPicked((current) =>
      current.includes(ts)
        ? current.filter((t) => t !== ts)
        : current.length >= MAX_RESCHEDULE_OPTIONS
          ? current
          : [...current, ts].sort((a, b) => a - b),
    );

  return (
    <ActionForm
      action={proposeReschedule}
      hidden={{
        matchId,
        scheduleRevision: String(scheduleRevision),
        expectedRequestId: previous?.requestId ?? "",
      }}
      className="@container space-y-4"
    >
      {picked.map((ts) => (
        <input key={ts} type="hidden" name="optionTs" value={String(ts)} />
      ))}

      <OverlapPicks overlaps={overlaps} picked={picked} toggle={toggle} select={setPicked} />

      {quickPicks.length > 0 ? (
        <fieldset className="min-w-0 space-y-2">
          <legend className="text-xs font-semibold uppercase tracking-wide text-muted">
            Quick picks <span className="font-normal normal-case">· your time</span>
          </legend>
          <div className="grid grid-cols-2 gap-2 @md:grid-cols-3">
            {quickPicks.map(({ ts, parts, offset }) => {
              const on = picked.includes(ts);
              return (
                <button
                  key={ts}
                  type="button"
                  aria-pressed={on}
                  disabled={!on && full}
                  onClick={() => toggle(ts)}
                  className={cn(
                    "relative min-w-0 rounded-lg border px-2 py-2 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-40 @md:px-3",
                    on
                      ? "border-accent bg-accent/15"
                      : "border-line bg-surface-2/50 hover:border-muted/60",
                  )}
                >
                  <TimeStack ts={ts} initial={parts} />
                  {offset ? (
                    <span className="mt-0.5 block text-xs text-muted">
                      {offset}
                    </span>
                  ) : null}
                  {coverClashes(ts, calendar).length ? (
                    <span className="block text-xs text-accent">Standin clash</span>
                  ) : null}
                  {on ? (
                    <span
                      aria-hidden
                      className="ready-pop absolute -right-1 -top-1 flex size-4 items-center justify-center rounded-full bg-accent text-xs font-bold text-black @md:right-2 @md:top-2 @md:size-5"
                    >
                      ✓
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
        </fieldset>
      ) : null}

      <div className="min-w-0 space-y-1.5">
        <label
          htmlFor={customId}
          className="block text-xs font-semibold uppercase tracking-wide text-muted"
        >
          {suggestions.length || overlaps?.options.length ? "Or any time" : "Pick a time"}{" "}
          <span className="font-normal normal-case">· your time</span>
        </label>
        <div className="flex max-w-full flex-wrap items-center gap-2"
          onKeyDown={(event) => {
            if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
              event.preventDefault();
              if (canAdd) toggle(custom);
            }
          }}
        >
          <LocalDatetimeField
            id={customId}
            name="customTime"
            tsName="customTs"
            defaultTs={customTimePrefill(kickoffMs, minTs, maxTs)}
            minTs={minTs}
            maxTs={maxTs}
            describedBy={hintId}
            onTsChange={setCustom}
            className="h-11 w-full min-w-0 max-w-full flex-auto rounded-md border border-line bg-surface-2/50 px-2 text-base text-fg sm:text-sm @sm:w-auto"
          />
          <button
            type="button"
            onClick={() => { if (canAdd) toggle(custom); }}
            disabled={!canAdd}
            className={buttonClasses("secondary", "md", "w-full @sm:w-auto")}
          >
            + Add time
          </button>
        </div>
        <div id={hintId} aria-live="polite" className="text-xs leading-relaxed text-muted">
          {added ? <span className="text-success">✓ Added to your options.</span>
            : full ? "Remove a time below to add another."
            : custom === kickoffMs && custom !== null ? "Change the current kickoff to add a time."
            : problem ? <span className="text-accent">{problem}</span>
            : custom !== null ? <>
              Use + Add time to include this option.
              <LeagueClock ts={custom} />
            </> : "Enter a date and time to add a custom option."}
          {deadline ? (
            <> Choose a time before{" "}
              <LocalTime ts={deadline.ts} variant="full" initial={deadline.label} />.
            </>
          ) : null}
        </div>
      </div>

      <div className="min-w-0 space-y-2">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted" aria-live="polite">
          Your options{" "}
          <span className="tabular-nums">
            ({picked.length}/{MAX_RESCHEDULE_OPTIONS})
          </span>
        </p>
        {picked.length === 0 ? (
          <p className="rounded-lg border border-dashed border-line px-3 py-3 text-sm text-muted">
            Tap up to {MAX_RESCHEDULE_OPTIONS} times. More options, better odds
            everyone can make one.
          </p>
        ) : (
          <ul className="space-y-1.5">
            {selected.map(({ ts, issue, conflicts }) => (
              <li
                key={ts}
                className="flex min-w-0 items-center gap-2 rounded-lg border border-accent/40 bg-accent/5 pl-3 text-sm"
              >
                <div id={`picked-${matchId}-${ts}`} className="min-w-0 flex-1 py-1.5 [overflow-wrap:anywhere]">
                  <LocalTime
                    ts={ts}
                    variant="full"
                    initial={formatLeagueMatchTime(new Date(ts), "full")}
                  />
                  <LeagueClock ts={ts} />
                  {issue ? <p className="text-xs text-danger-soft">{issue} Remove this option.</p> : null}
                  {conflicts.length ? (
                    <p className="text-xs text-accent">Standin clash · {conflicts.join(", ")} booked elsewhere.</p>
                  ) : null}
                </div>
                <button
                  type="button"
                  onClick={() => toggle(ts)}
                  aria-label="Remove this time"
                  aria-describedby={`picked-${matchId}-${ts}`}
                  className="flex size-11 shrink-0 items-center justify-center rounded-lg text-xl text-muted hover:bg-surface-2 hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  <span aria-hidden>×</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {picked.length > 0 && !invalid ? (
          <CopyTimes key={picked.join()} draft={discordTimeDraft(picked, kickoffMs)} />
        ) : null}
      </div>

      <div className="min-w-0 space-y-1.5">
        <label
          htmlFor={`propose-note-${matchId}`}
          className="block text-xs font-semibold uppercase tracking-wide text-muted"
        >
          Note <span className="font-normal normal-case">· optional, shared with both teams{discord === "off" ? "" : " and Discord"}</span>
        </label>
        <input
          id={`propose-note-${matchId}`}
          name="note"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          maxLength={RESCHEDULE_NOTE_MAX}
          placeholder="Why the move?"
          className="h-11 w-full min-w-0 rounded-md border border-line bg-surface-2/50 px-3 text-base text-fg placeholder:text-muted/70 sm:text-sm"
        />
        <p className="text-right text-xs tabular-nums text-muted">
          {note.length}/{RESCHEDULE_NOTE_MAX}
        </p>
      </div>

      <div className="space-y-1.5 text-xs leading-relaxed text-muted [overflow-wrap:anywhere]">
        <p><strong className="text-fg">Sending marks you in.</strong>{" "}
          A time locks when both captains and full lineups agree. Once both captains agree, either can lock it early.</p>
        {standins.length > 0 ? (
          <p>Standins stay booked · {standins.join(", ")}. Confirm they can play.</p>
        ) : null}
        <p><strong className="text-fg">Discord</strong> ·{" "}
          {discord === "off" ? "Announcements are off. Share the ready check link after sending."
            : discord === "unknown" ? "Couldn’t check announcements. Verify the result after sending."
            : discord.mutedUntil ? (
              <>Only the other captain can get a mention until{" "}
                <LocalTime
                  ts={discord.mutedUntil}
                  variant="full"
                  initial={formatLeagueMatchTime(new Date(discord.mutedUntil), "full")}
                />. The post still goes to the channel.</>
            ) : (
              <>The post can mention the other captain and both lineups.
                Lineup mentions are limited to once every {READY_CHECK_ROSTER_PING_SECONDS / 3600} hours for this kickoff.</>
            )}
        </p>
        {unchanged && picked.length > 0 ? (
          <p className="text-accent">These times are already open. Keep the current answers or change the offer.</p>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <SubmitButton
          variant="accent"
          disabled={!picked.length || unchanged || invalid}
          className="w-full @sm:w-auto"
          formNoValidate
          confirm={previous
            ? "Replace this ready check? Everyone will need to answer again." +
              (discord === "off" ? "" : " This can send a new Discord post.")
            : undefined}
        >
          {submitLabel}
          {picked.length > 1 ? ` (${picked.length} times)` : ""}
        </SubmitButton>
        {onCancel ? (
          <button
            type="button"
            onClick={onCancel}
            className={buttonClasses("ghost", "md")}
          >
            Never mind
          </button>
        ) : null}
      </div>
    </ActionForm>
  );
}

function CopyTimes({ draft }: { draft: string }) {
  const [manual, setManual] = useState(false);
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
      <button
        type="button"
        className={buttonClasses("secondary", "sm", "min-h-10")}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(draft);
            setManual(false);
            pushToast("success", "Times copied for Discord. Nothing sent.");
          } catch {
            setManual(true);
          }
        }}
      >
        Copy times for Discord
      </button>
      <span className="min-w-0 flex-1 basis-40 text-xs text-muted">
        Ask privately first. Times display on each person’s clock. Copying sends nothing.
      </span>
      {manual ? (
        <label className="w-full text-sm">
          Select and copy this draft
          <textarea
            readOnly
            value={draft}
            rows={5}
            onFocus={(event) => event.currentTarget.select()}
            onClick={(event) => event.currentTarget.select()}
            className="mt-1 block w-full rounded-lg border border-line bg-bg p-2 text-base"
          />
        </label>
      ) : null}
    </div>
  );
}
