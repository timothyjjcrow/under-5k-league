"use client";

import { useState } from "react";
import { convertToGroups, saveDoubleEliminationSettings } from "@/app/actions/admin-group-conversion";
import { ActionForm, SubmitButton } from "@/components/action-form";
import { DangerSubmit } from "@/components/danger-submit";
import { DoubleEliminationControls } from "@/components/admin/double-elimination-controls";
import { validDoubleSettings, type DoubleEliminationSettings } from "@/lib/double-elimination";
import { compactNightProblem, defaultDoubleSettings } from "@/lib/season-format";
import { formatLeagueTime } from "@/lib/zoned-time";

type Draw = {
  claim: string;
  a: string;
  b: string;
  averageA: number | null;
  averageB: number | null;
  blocked: string[];
  picks: number;
  checkins: number;
  moves: { id: string; label: string; week: number; scheduledAt: Date }[];
};

export function GroupConversion({
  season, draws, initial,
}: {
  season: { id: string; name: string; updatedAt: string; expectedFormat: string; firstNight: Date | null };
  draws?: Draw[];
  initial?: DoubleEliminationSettings;
}) {
  const [selected, setSelected] = useState("");
  const [reviewed, setReviewed] = useState("");
  const [settings, setSettings] = useState(() => initial ?? defaultDoubleSettings(season.firstNight));
  const problem = validDoubleSettings(settings)
    ? compactNightProblem(settings, season.firstNight)
    : "Choose a valid lower semifinal kickoff before saving.";
  const hidden = {
    expectedActiveSeasonId: season.id,
    expectedSeasonUpdatedAt: season.updatedAt,
    expectedFormat: season.expectedFormat,
    doubleElimination: JSON.stringify(settings),
  };
  const fields = (
    <>
      <DoubleEliminationControls settings={settings} onChange={setSettings} />
      {problem && <p className="text-danger-soft">{problem}</p>}
    </>
  );
  const card = "space-y-3 rounded-lg border border-line bg-surface-2/30 p-3 text-sm";
  if (initial) return (
    <ActionForm action={saveDoubleEliminationSettings} hidden={hidden} className={card}>
      <h3 className="font-semibold">Double-elimination playoffs</h3>
      <p className="text-xs text-muted">
        These settings stay open until the first tiebreaker or playoff fixture. The groups, matches and results stay in place.
      </p>
      {fields}
      <SubmitButton disabled={!!problem}>Save playoff settings</SubmitButton>
    </ActionForm>
  );
  const draw = draws?.find(d => d.claim === selected) ?? draws?.[0];
  if (!draw || !draws) return null;
  const losses = [
    ...(draw.picks ? [`${draw.picks} picks on cancelled pairings will be deleted. All other picks stay.`] : []),
    ...(draw.checkins ? [`${draw.checkins} check-ins on cancelled or moved kickoffs will be cleared.`] : []),
  ];
  return (
    <ActionForm action={convertToGroups} hidden={{ ...hidden, conversionClaim: draw.claim }} className={card}>
      <h3 className="font-semibold">Two groups of four · keep Week 1</h3>
      <p className="text-xs text-muted">
        Keep every opening match, check-in, pick and standin. Teams play once within their group over three weeks.
        All eight enter the double-elimination playoffs.
        {draws[0].averageA != null && draws[0].averageB != null && !draws[0].blocked.length &&
          " The first option preserves the most check-ins, then picks, then balances average roster MMR."}
      </p>
      <label className="block">
        <span className="mb-1 block font-medium">Group A · choose two opening pairings</span>
        <select className="w-full min-w-0 rounded-md border border-line bg-surface-2 p-2"
          value={draw.claim} onChange={e => { setSelected(e.target.value); setReviewed(""); }}>
          {draws.map((d, i) => (
            <option key={d.claim} value={d.claim}>
              {i + 1}. {d.a}{d.blocked.length ? " (blocked)" : ""}
            </option>
          ))}
        </select>
      </label>
      <div className="grid gap-2 sm:grid-cols-2" aria-live="polite">
        {(["A", "B"] as const).map(key => {
          const avg = key === "A" ? draw.averageA : draw.averageB;
          return (
            <div key={key} className="min-w-0 rounded-md border border-line bg-surface p-2">
              <strong>Group {key}</strong>
              {avg != null && <span className="text-xs text-muted"> · {Math.round(avg)} avg MMR</span>}
              <p className="mt-1 [overflow-wrap:anywhere]">{key === "A" ? draw.a : draw.b}</p>
            </div>
          );
        })}
      </div>
      {draw.blocked.length ? (
        <div className="space-y-1 text-xs text-danger-soft" role="alert">
          <p>This draw would affect fixtures with player activity or revised kickoffs. Try another pairing.</p>
          {draw.blocked.map(label => <p key={label}>{label}</p>)}
        </div>
      ) : (
        <details className="text-xs text-muted">
          <summary className="cursor-pointer py-2">
            {draw.moves.length} kickoff changes · 16 cross-group fixtures removed
          </summary>
          {draw.moves.map(m => (
            <div key={m.id} className="border-t border-line py-2">
              {m.label} → Week {m.week} · {formatLeagueTime(m.scheduledAt)}
            </div>
          ))}
        </details>
      )}
      {losses.length > 0 && !draw.blocked.length && (
        <label className="flex cursor-pointer items-start gap-2 text-danger-soft">
          <input type="checkbox" name="clearActivity" value="yes" className="mt-1"
            checked={reviewed === draw.claim} onChange={e => setReviewed(e.target.checked ? draw.claim : "")} />
          <span>{losses.join(" ")} I confirm these changes.</span>
        </label>
      )}
      {fields}
      <DangerSubmit
        key={draw.claim}
        token={season.name}
        title="Convert this season to two groups?"
        disabled={!!problem || draw.blocked.length > 0 || (losses.length > 0 && reviewed !== draw.claim)}
        consequences={[
          `Group A · ${draw.a}`,
          `Group B · ${draw.b}`,
          `Week 1 stays intact. ${draw.moves.length} kickoffs move to weeks 2 and 3.`,
          "16 fixtures between groups and their links are removed permanently.",
          ...losses,
          "This change sends no Discord announcements.",
        ]}
      >
        Convert to two groups
      </DangerSubmit>
    </ActionForm>
  );
}
