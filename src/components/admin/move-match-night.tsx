"use client";

import { useState } from "react";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { LocalDatetimeField } from "@/components/local-datetime-field";
import { setWeekNight } from "@/app/actions/admin-schedule-results";
import { LEAGUE_CONFIG } from "@/lib/league-config";
import { formatLeagueTime } from "@/lib/zoned-time";
import { weekBaseline, weekMoves } from "@/lib/admin-fixture-review";

type NightFixture = {
  id: string;
  name: string;
  scheduledAt: Date | null;
  scheduleRevision: number;
  week: number;
  checkins: number;
  covers: number;
  proposals: number;
};

export function MoveMatchNight({ matches, seasonId }: {
  matches: NightFixture[];
  seasonId: string;
}) {
  const weeks = [...new Set(matches.map(m => m.week))].sort((a, b) => a - b);
  const [selected, setSelected] = useState(weeks[0]);
  const [night, setNight] = useState<number | null>(null);
  const [cascade, setCascade] = useState(false);
  const week = weeks.includes(selected) ? selected : weeks[0];
  const current = matches.filter(m => m.week === week);
  const baseline = weekBaseline(current);
  const later = matches.filter(m => m.week > week && m.scheduledAt);
  const canCascade = baseline != null && later.length > 0;
  const plan = night == null ? null : weekMoves(
    current, cascade && canCascade ? later : [], baseline, new Date(night),
  );
  const changes = plan?.moves ?? [];
  const checkins = changes.reduce((n, { match }) => n + match.checkins, 0);
  const covers = changes.reduce((n, { match }) => n + match.covers, 0);
  const proposals = changes.reduce((n, { match }) => n + match.proposals, 0);
  const summary = plan ? `${plan.currentMoves.length} in week ${week} · ${plan.laterMoves.length} in later weeks` : "";
  const impact = `Clears all check-ins and time proposals for these matches (currently ${checkins} check-in${checkins === 1 ? "" : "s"} and ${proposals} proposal${proposals === 1 ? "" : "s"}).${covers ? ` Recheck ${covers} standin booking${covers === 1 ? "" : "s"}.` : ""}`;
  const notice = "Discord sends one update to affected captains and booked standins when connected.";
  return (
    <ActionForm
      action={setWeekNight}
      hidden={{ expectedActiveSeasonId: seasonId, expectedMoves: plan?.revision ?? "" }}
      className="space-y-2 rounded-lg border border-line bg-surface-2/30 p-3 text-xs text-muted"
    >
      <div className="text-sm font-semibold text-fg">Move a match night</div>
      <div className="flex flex-wrap items-end gap-x-3 gap-y-2">
        <label>
          <span className="mb-1 block">Week to move</span>
          <select
            name="week"
            value={week}
            onChange={e => { setSelected(Number(e.target.value)); setCascade(false); }}
            className="h-11 rounded-md border border-line bg-surface-2 px-2 text-sm text-fg"
          >
            {weeks.map(w => <option key={w} value={w}>Week {w}</option>)}
          </select>
        </label>
        <div className="min-w-0">
          <label htmlFor="adm-new-night" className="mb-1 block">New match night</label>
          <LocalDatetimeField
            id="adm-new-night"
            name="night"
            tsName="nightTs"
            required
            timeZone={LEAGUE_CONFIG.timeZone}
            onTsChange={setNight}
            className="h-11 min-w-0 max-w-full rounded-md border border-line bg-surface-2 px-2 text-sm text-fg"
          />
        </div>
        {canCascade ? (
          <label className="flex min-h-11 items-center gap-2 text-fg">
            <input type="checkbox" name="cascade" checked={cascade}
              onChange={e => setCascade(e.target.checked)} className="size-4 accent-[var(--color-brand)]" />
            shift later weeks too
          </label>
        ) : null}
      </div>
      <p>
        {baseline == null ? "Kickoff unset" : `Usual kickoff · ${formatLeagueTime(new Date(baseline))}`}.
        {" "}Live and final series stay put.
        {current.some(m => m.scheduledAt?.getTime() !== baseline)
          ? <strong className="text-accent"> This replaces individual times in week {week} too.</strong>
          : null}
      </p>
      <div aria-live="polite">
        {changes.length ? (
          <div className="space-y-1">
            <strong className="text-fg">{summary}</strong>
            <p>{impact}</p>
          </div>
        ) : plan ? "No times would change." : "Choose a time to preview the affected matches."}
      </div>
      {changes.length ? (
        <ul className="max-h-64 divide-y divide-line overflow-y-auto rounded-md border border-line bg-surface px-2"
          aria-label="Kickoff changes" tabIndex={0}>
          {changes.map(({ match, scheduledAt }) => (
            <li key={match.id} className="grid gap-1 py-2 [overflow-wrap:anywhere] md:grid-cols-[1fr_1.6fr]">
              <span className="text-fg">Wk {match.week} · {match.name}</span>
              <span>
                {match.scheduledAt ? formatLeagueTime(match.scheduledAt) : "Unset"} →{" "}
                <strong className="text-fg">{formatLeagueTime(scheduledAt)}</strong>
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        <SubmitButton
          variant="secondary"
          disabled={!changes.length}
          confirm={`Move week ${week} to ${night == null ? "" : formatLeagueTime(new Date(night))}?\n\n${summary}\n${impact}\n${notice}`}
        >
          Move night
        </SubmitButton>
        <span>{notice}</span>
      </div>
    </ActionForm>
  );
}
