"use client";

import { useState } from "react";
import { fantasyScore } from "@/lib/fantasy";

const stats = [
  ["kills", "Kills"], ["deaths", "Deaths"], ["assists", "Assists"],
  ["gpm", "Gold / min"], ["lastHits", "Last hits"], ["denies", "Denies"],
  ["heroDamage", "Hero damage"], ["towerDamage", "Tower damage"], ["heroHealing", "Hero healing"],
] as const;
type Stat = (typeof stats)[number][0];
const example: Record<Stat, string> = {
  kills: "4", deaths: "4", assists: "15", gpm: "340", lastHits: "60", denies: "3",
  heroDamage: "11000", towerDamage: "350", heroHealing: "2500",
};
const bonusLabel = { economy: "Farm", pressure: "Pressure", playmaking: "Playmaking" };

export function ScorePreview() {
  const [fields, setFields] = useState(example);
  const [won, setWon] = useState(true);
  const line = Object.fromEntries(stats.map(([key]) => [key, Number(fields[key])])) as Record<Stat, number>;
  const score = fantasyScore(line, won);
  return (
    <details className="rounded-lg border border-line bg-surface-2/30 px-3 sm:px-4">
      <summary className="cursor-pointer py-3 text-sm font-medium text-info">Try the scoring calculator</summary>
      <div className="mb-4 grid items-center gap-4 lg:grid-cols-[1fr_17rem]">
        <div className="grid grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-3 xl:grid-cols-5">
          {stats.map(([key, label]) => (
            <label key={key} className="flex flex-col justify-end gap-1 text-xs text-muted">
              {label}
              <input type="text" inputMode="numeric" placeholder="0" maxLength={7} value={fields[key]}
                className="min-h-11 min-w-0 rounded border border-line bg-surface px-2 text-base text-fg tabular-nums"
                onChange={event => {
                  const value = event.target.value;
                  if (/^\d*$/.test(value)) setFields({ ...fields, [key]: value });
                }} />
            </label>
          ))}
          <label className="flex min-h-11 items-center gap-2 self-end text-sm">
            <input type="checkbox" checked={won} onChange={event => setWon(event.target.checked)} className="size-5 accent-accent" /> Win
          </label>
        </div>
        <div className="rounded-xl border border-accent/25 bg-accent/5 px-4 py-3 text-sm">
          <div role="status" className="[overflow-wrap:anywhere]">
            <strong className="font-display text-2xl font-semibold tabular-nums text-accent">{score.points} points</strong>
            <div className="text-xs text-muted">Base {score.base} · {score.impact ? bonusLabel[score.impact] : "Bonus"} +{score.bonus}</div>
          </div>
          <button type="button" className="min-h-10 text-info hover:underline" onClick={() => { setFields(example); setWon(true); }}>Reset example</button>
          <p className="text-xs text-muted">One game only. Changing these numbers leaves standings untouched.</p>
        </div>
      </div>
    </details>
  );
}
