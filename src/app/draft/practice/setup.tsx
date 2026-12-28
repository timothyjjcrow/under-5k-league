"use client";

import { useState } from "react";
import { Button, Card } from "@/components/ui";
import type { PracticeData } from "@/lib/practice-data";
import { candidates, configure, defaultPlan, type Plan } from "@/lib/practice-session";
import { styles, type PracticeStyle } from "@/lib/practice-types";

export const field = "block mt-1 w-full min-w-0 min-h-11 border border-line rounded-lg bg-surface-2 px-2 text-base text-fg";
const explanations = {
  snapshot: "Opening budgets and eligible signups from draft night. Withdrawn and removed players are excluded.",
  projected: "Projected budgets and eligible players from current signups.",
  reconstructed: "Reconstructed from this season’s teams and signups. The original auction was not recorded.",
};
const strategyKeys = Object.keys(styles) as PracticeStyle[];

export function Setup({ data, initial, start, cancel }: {
  data: PracticeData; initial: Plan; start: (plan: Plan) => void; cancel?: () => void;
}) {
  const [plan, setPlan] = useState(initial);
  const [showTeams, setShowTeams] = useState(false);
  const people = candidates(data);
  const teams = configure(data, plan)?.teams ?? [];
  const cap = Math.min(Math.max(32, data.teams.length), people.length - 1);
  const open = people.length - plan.captains.length;
  const need = (data.teamSize - 1) * plan.captains.length;
  const custom = plan.custom;
  const choices = [...new Map(people.map(p => [p.id, p])).values()];
  function resize(count: number) {
    const captains = plan.captains.slice(0, count);
    for (const p of people) {
      if (captains.length === count) break;
      if (!captains.includes(p.id)) captains.push(p.id);
    }
    setPlan({ ...plan, custom: true, captains, seat: Math.min(plan.seat, captains.length - 1),
      tactics: captains.map((_, i) => plan.tactics[i] ?? strategyKeys[i % strategyKeys.length]) });
  }
  function pick(index: number, id: string) {
    const captains = [...plan.captains];
    const from = captains.indexOf(id);
    if (from >= 0) captains[from] = captains[index];
    captains[index] = id;
    setPlan({ ...plan, captains });
  }
  return (
    <Card className="space-y-4 p-4 sm:p-5" data-practice-setup>
      <div>
        <h2 className="text-xl font-semibold">{data.selected.name} · Set up your auction</h2>
        <p className="mt-1 text-sm leading-relaxed text-muted">{explanations[data.source]}
          {!!data.excluded && " Outside the draft pool · " + data.excluded}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {data.pool.length > 0 && data.teams.length >= 2 && <Button type="button" variant={custom ? "secondary" : "selected"}
          aria-pressed={!custom} onClick={() => setPlan(defaultPlan(data))}>League captains</Button>}
        <Button type="button" data-practice-custom variant={custom ? "selected" : "secondary"}
          aria-pressed={custom} onClick={() => {
            resize(Math.min(plan.captains.length, cap));
            setShowTeams(true);
          }}>Choose captains</Button>
      </div>
      <div className="grid grid-cols-2 gap-3 text-sm text-muted sm:grid-cols-3">
        <label className="col-span-2 min-w-0 sm:col-span-1">Your seat
          <select className={field} data-practice-seat value={plan.seat} onChange={e => setPlan({ ...plan, seat: Number(e.target.value) })}>
            {plan.captains.map((id, i) => <option key={id} value={i}>
              {i + 1} · {teams[i]?.name ?? people.find(p => p.id === id)?.name}
            </option>)}
          </select>
        </label>
        {custom && <label className="min-w-0">Teams
          <select data-practice-count className={field} value={plan.captains.length} onChange={e => resize(Number(e.target.value))}>
            {Array.from({ length: cap - 1 }, (_, i) => <option key={i} value={i + 2}>{i + 2}</option>)}
          </select>
        </label>}
        <label className="min-w-0">Simulation seed
          <input className={field} value={plan.seed || ""} type="number" min={1} max={999999}
            onChange={e => setPlan({ ...plan, seed: Number(e.target.value) })} />
        </label>
        <Button type="button" className="self-end" variant="secondary" onClick={() =>
          setPlan({ ...plan, seed: 1 + crypto.getRandomValues(new Uint32Array(1))[0] % 999999 })}>New seed</Button>
      </div>
      <p className="text-sm text-muted">Change the seed to vary bids. Repeat it to compare strategies against the same captains.
        Your strategy applies when you hand control to the simulator.</p>
      <details open={showTeams} onToggle={e => setShowTeams(e.currentTarget.open)} className="rounded-lg border border-line-soft px-3">
        <summary className="cursor-pointer py-3 text-sm font-medium text-info">Captain order, budgets and strategies</summary>
        <ol className="divide-y divide-line-soft">
          {plan.captains.map((id, i) => (
            <li key={i} className="grid min-w-0 items-center gap-2 py-3 sm:grid-cols-[1fr_6rem_1fr]">
              <div className="min-w-0 text-sm">
                <span className="text-muted">#{i + 1}{plan.seat === i && " · Your team"}</span>
                {custom ? <select className={field} data-practice-captain={i} aria-label={"Captain " + (i + 1)}
                  value={id} onChange={e => pick(i, e.target.value)}>
                  {choices.map(p => <option value={p.id} key={p.id}>{p.name} · {p.mmr ?? "—"} MMR</option>)}
                </select> : <p>{data.teams[i]?.name} · {data.teams[i]?.captain.name}</p>}
              </div>
              <span className="text-sm tabular-nums text-accent">{teams[i]?.budget ?? "—"} gold</span>
              <select className={field} aria-label={"Strategy " + (i + 1)} data-practice-style={i}
                value={plan.tactics[i]} onChange={e => setPlan({ ...plan,
                  tactics: plan.tactics.map((s, n) => n === i ? e.target.value as PracticeStyle : s) })}>
                {strategyKeys.map(k => <option key={k} value={k}>{styles[k]}</option>)}
              </select>
            </li>
          ))}
        </ol>
        {custom && <p className="pb-3 text-xs text-muted">Choosing another captain swaps seats. Budgets use this season’s MMR weighting.</p>}
      </details>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line-soft pt-4">
        <div className="text-sm">
          <p>{plan.captains.length} teams · {data.teamSize} per roster · {open} players for {need} seats</p>
          {open < need && <p className="text-accent">The auction will end with {need - open} open {need - open === 1 ? "seat" : "seats"}.</p>}
          {!teams.length && <p role="alert">Use a seed from 1 to 999999 and leave at least one player in the pool.</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          {cancel && <Button variant="secondary" type="button" onClick={cancel}>Keep current run</Button>}
          <Button type="button" disabled={!teams.length} data-practice-start onClick={() => start(plan)}>
            {cancel ? "Start new run" : "Start practice"}
          </Button>
        </div>
      </div>
    </Card>
  );
}
