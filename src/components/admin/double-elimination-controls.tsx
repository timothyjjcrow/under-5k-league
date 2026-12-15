import type { DoubleEliminationSettings } from "@/lib/double-elimination";
import { LEAGUE_CONFIG } from "@/lib/league-config";
import { zoneLabel } from "@/lib/zone-label";

export function DoubleEliminationControls({ settings, onChange }: {
  settings: DoubleEliminationSettings;
  onChange: (settings: DoubleEliminationSettings) => void;
}) {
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
        <label className="flex flex-wrap items-center gap-2 pl-5 text-xs text-muted">
          Lower semifinal kickoff ({zoneLabel(LEAGUE_CONFIG.timeZone)})
          <input type="time" required value={settings.earlyTime}
            className="rounded-md border border-line bg-surface-2 px-2 py-1 text-sm text-fg"
            onChange={(e) => onChange({ ...settings, earlyTime: e.target.value })} />
          <span>Allow at least four hours before the usual kickoff.</span>
        </label>
      )}
    </fieldset>
  );
}
