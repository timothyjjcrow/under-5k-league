"use client";

import { useContext, useState } from "react";
import { PendingContext, SubmitButton } from "@/components/action-form";
import { LocalDatetimeField } from "@/components/local-datetime-field";
import { Badge } from "@/components/ui";
import { finalScoreChoices, scorePreviewError } from "@/lib/admin-fixture-review";
import { LEAGUE_CONFIG } from "@/lib/league-config";
import { formatLeagueTime } from "@/lib/zoned-time";

export function ScoreEditor({
  id, prefix, home, away, bestOf, homeScore, awayScore, playedHome, playedAway,
  imported, completed, forfeit, consequence, winnerRequired, canFinishWithoutStats,
}: {
  id: string;
  prefix: string;
  home: string;
  away: string;
  bestOf: number;
  homeScore: number;
  awayScore: number;
  playedHome: number;
  playedAway: number;
  imported: boolean;
  completed: boolean;
  forfeit: boolean;
  consequence: string;
  winnerRequired: boolean;
  canFinishWithoutStats: boolean;
}) {
  const saving = useContext(PendingContext);
  const [left, setLeft] = useState(String(homeScore));
  const [right, setRight] = useState(String(awayScore));
  const [mode, setMode] = useState<"ruling" | "played" | null>(forfeit ? "ruling" : null);
  const [ticketMissing, setTicketMissing] = useState(false);
  const ruling = mode === "ruling";
  const missingBoxScore = canFinishWithoutStats && mode === "played";
  const converting = missingBoxScore && forfeit;
  const scoreChanged = left !== String(homeScore) || right !== String(awayScore);
  const showTicketReason = missingBoxScore || (!imported && (!completed || forfeit || scoreChanged));
  const played = missingBoxScore || (showTicketReason && ticketMissing);
  const changed = scoreChanged || ruling !== forfeit || played;
  const error = missingBoxScore && (Number(left) < playedHome || Number(right) < playedAway)
    ? "Keep the imported win in the final score."
    : scorePreviewError(bestOf, left === "" ? NaN : Number(left), right === "" ? NaN : Number(right),
        ruling, winnerRequired, playedHome, playedAway);
  const summary = `${home} ${left}–${right} ${away}${ruling ? " (ruling)" : ""}`;
  const fields = [
    { team: home, side: "home", score: left, set: setLeft },
    { team: away, side: "away", score: right, set: setRight },
  ];
  const options = (!imported || (missingBoxScore && !converting)) && bestOf <= 5 ? finalScoreChoices(bestOf)
    .filter(([a, b]) => (!winnerRequired || a !== b) && a >= playedHome && b >= playedAway) : [];
  const playedNote = [
    converting && "This removes the forfeit and keeps the score and winner.",
    ticketMissing && "The match page will explain that the league ticket was missing.",
    imported && "All imported stats stay intact.",
    "Automatic imports stop for this series. Discord can announce the played result.",
    consequence,
  ].filter(Boolean).join(" ");
  return (
    <>
      <div className="grid min-w-0 flex-1 grid-cols-2 gap-3 max-sm:basis-full sm:min-w-64">
        {fields.map(({ team, side, score, set }) => (
          <label key={side} className="flex min-w-0 flex-col justify-end gap-1 first:items-end first:text-right last:items-start sm:flex-row sm:items-center sm:first:items-center sm:last:flex-row-reverse sm:last:items-center">
            <span className="min-w-0 max-w-full font-semibold leading-tight [overflow-wrap:anywhere]">{team}</span>
            <input
              id={`${prefix}${side}-score-${id}`}
              name={`${side}Score`}
              aria-label={`${team} series score`}
              type="number"
              inputMode="numeric"
              min={0}
              max={bestOf}
              required
              value={score}
              readOnly={saving || converting}
              onChange={event => set(event.target.value)}
              className="h-11 w-14 shrink-0 rounded-md border border-line bg-surface-2 px-1 text-center text-base font-semibold tabular-nums"
            />
          </label>
        ))}
      </div>
      {completed ? <Badge tone="success">{forfeit ? "final · forfeit" : "final"}</Badge> : null}
      <div className="flex basis-full flex-wrap items-center gap-x-3 gap-y-1 border-t border-line/70 pt-1.5">
        {options.length ? (
          <div role="group" aria-label="Fill final score" className="flex flex-wrap items-center gap-1">
            <span className="mr-1 text-xs text-muted">Bo{bestOf}</span>
            {options.map(([a, b]) => (
              <button
                key={`${a}-${b}`}
                type="button"
                disabled={saving}
                aria-label={`Fill ${home} ${a}–${b} ${away}`}
                aria-pressed={left === String(a) && right === String(b)}
                onClick={() => { setLeft(String(a)); setRight(String(b)); }}
                className="min-h-11 min-w-11 rounded-md border border-line px-2 text-xs font-semibold tabular-nums hover:bg-surface-2 aria-pressed:border-accent aria-pressed:bg-accent/10 aria-pressed:text-accent"
              >
                {a}–{b}
              </button>
            ))}
          </div>
        ) : <span className="text-xs text-muted">Bo{bestOf}</span>}
        {canFinishWithoutStats ? (
          <label className="flex min-h-11 items-center gap-1.5 text-xs text-fg">
            <input type="checkbox" name="missingBoxScore" disabled={saving} checked={missingBoxScore}
              onChange={e => {
                if (forfeit) {
                  setLeft(String(homeScore));
                  setRight(String(awayScore));
                }
                setTicketMissing(false);
                setMode(e.target.checked ? "played" : forfeit ? "ruling" : null);
              }} className="size-4 accent-[var(--color-brand)]" />
            Played game without stats
          </label>
        ) : null}
        {showTicketReason ? (
          <label className="flex min-h-11 items-center gap-1.5 text-xs text-fg">
            <input type="checkbox" name="ticketMissing" disabled={saving} checked={ticketMissing}
              onChange={e => {
                setTicketMissing(e.target.checked);
                if (ruling) setMode(null);
              }} className="size-4 accent-[var(--color-brand)]" />
            League ticket was missing
          </label>
        ) : null}
        <label className="flex min-h-11 items-center gap-1.5 text-xs text-muted">
          <input type="checkbox" name="forfeit" disabled={saving} checked={ruling} required={imported && !missingBoxScore}
            onChange={e => {
              setTicketMissing(false);
              setMode(e.target.checked ? "ruling" : null);
            }} className="size-4 accent-[var(--color-brand)]" />
          forfeit / ruling
        </label>
        <SubmitButton
          className="min-h-11 grow sm:ml-auto sm:grow-0"
          variant={changed && !error ? "primary" : "secondary"}
          disabled={played && !!error}
          confirm={played
            ? `Save this played result?\n\n${summary}\n\n${playedNote}`
            : `Record this final score?\n\n${summary}\n\n${error ?? "Automatic result imports stop for this series. Discord can announce the result."} ${consequence}${ruling && !imported ? " Booked standins will be told to stand down." : ""}`}
        >
          {played ? "Save played result" : imported ? "Save ruling" : "Save as final"}
        </SubmitButton>
      </div>
      {imported ? (
        <span className="w-full text-xs text-muted">
          The imported games currently account for {playedHome}–{playedAway}.{" "}
          {canFinishWithoutStats
            ? forfeit
              ? "If the full series was played, select Played game without stats to remove the forfeit and keep this score."
              : "Verify the missing results before saving. All imported stats stay intact."
            : "A ruling may add awarded wins, but cannot erase a played win."}
        </span>
      ) : null}
      {saving ? (
        <p role="status" className="w-full text-xs text-muted [overflow-wrap:anywhere]">
          Saving {summary}… Wait for confirmation before leaving this page.
        </p>
      ) : changed ? (
        <p aria-live="polite" className={`w-full text-xs [overflow-wrap:anywhere] ${error ? "text-danger-soft" : "text-accent"}`}>
          {error ?? `${summary} · Unsaved. Saving stops imports and can post the result to Discord. ${consequence}`}
        </p>
      ) : null}
    </>
  );
}

export function KickoffEditor({ id, name, original }: { id: string; name: string; original: number | null }) {
  const [time, setTime] = useState(original);
  // The browser field has minute precision. A prefilled time from an
  // import may have seconds, which must not enable an accidental retime.
  const changed = original == null || time == null
    ? time !== original
    : Math.floor(time / 60_000) !== Math.floor(original / 60_000);
  const impact = "Clears check-ins and pending time proposals. Discord can notify both captains and booked standins.";
  const when = time == null ? "Clear kickoff" : `Set kickoff to ${formatLeagueTime(new Date(time))}`;
  return (
    <>
      <label htmlFor={id}>Kickoff time</label>
      <LocalDatetimeField
        id={id}
        name="scheduledAt"
        tsName="scheduledAtTs"
        defaultTs={original}
        timeZone={LEAGUE_CONFIG.timeZone}
        onTsChange={setTime}
        className="h-11 min-w-0 max-w-full rounded-md border border-line bg-surface-2/50 px-2 text-sm text-fg"
      />
      <SubmitButton
        disabled={!changed}
        variant="secondary"
        confirm={`${when} for ${name}?\n\n${impact}`}
      >
        {original == null ? "Set time" : time == null ? "Clear time" : "Update time"}
      </SubmitButton>
      {changed ? <p aria-live="polite" className="w-full text-accent">{when} · {impact}</p> : null}
    </>
  );
}
