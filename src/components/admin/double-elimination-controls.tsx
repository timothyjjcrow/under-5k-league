import { useId } from "react";
import { DateTimeInput } from "@/components/date-time-input";
import type { DoubleEliminationSettings } from "@/lib/double-elimination";
import { LEAGUE_CONFIG } from "@/lib/league-config";
import { zoneLabel } from "@/lib/zone-label";

export function DoubleEliminationControls({ settings, onChange }: {
  settings: DoubleEliminationSettings;
  onChange: (settings: DoubleEliminationSettings) => void;
}) {
  const timeId = useId();
  const hintId = useId();
  const toggle = (key: "reset" | "tiebreakWeek" | "compact", label: string) => (
    <label className="flex cursor-pointer items-start gap-2">
      <input type="checkbox" className="mt-1 shrink-0 accent-[var(--color-brand)]"
        checked={settings[key]} onChange={(e) => onChange({
          ...settings,
          [key]: e.target.checked,
          earlyTime: key === "compact" && !settings.earlyTime ? LEAGUE_CONFIG.lowerSemifinalTime : settings.earlyTime,
        })} />
      <span>{label}</span>
    </label>
  );
  return (
    <fieldset className="min-w-0 space-y-2 rounded-lg border border-line bg-surface/50 p-3 text-sm">
      <legend className="px-1 font-medium">Double elimination settings</legend>
      {toggle("reset", "Play a deciding series if the lower bracket winner wins the grand final")}
      {toggle("tiebreakWeek", "Reserve a week for tiebreakers even if no teams are tied")}
      {toggle("compact", "Play the lower semifinal and lower final on the same day")}
      {settings.compact && (
        <div className="flex flex-wrap items-center gap-2 pl-5 text-xs text-muted">
          <label htmlFor={timeId}>Lower semifinal kickoff ({zoneLabel(LEAGUE_CONFIG.timeZone)})</label>
          <DateTimeInput id={timeId} type="time" required value={settings.earlyTime}
            timeZone={LEAGUE_CONFIG.timeZone} aria-describedby={hintId}
            className="h-11 min-w-0 rounded-md border border-line bg-surface-2 px-2 text-base text-fg sm:text-sm"
            onInput={(e) => onChange({ ...settings, earlyTime: e.currentTarget.value })} />
          <span id={hintId}>Allow at least four hours before the usual kickoff.</span>
        </div>
      )}
    </fieldset>
  );
}
