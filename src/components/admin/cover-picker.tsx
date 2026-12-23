"use client";

import { useState } from "react";
import { SubmitButton } from "@/components/action-form";
import { standinApprovalReason, standinMmrLabel, standinNeedsApproval } from "@/lib/standin";

type Candidate = {
  id: string;
  name: string;
  mmr: number;
  linked: boolean;
  blocked: string | null;
  option: React.ReactNode;
};

export type CoverTarget = {
  id: string;
  team: string;
  label: string;
  emptySeat: boolean;
  baselineMmr: number | null;
  lowerOutName?: string;
};

const inputClass = "h-11 w-full min-w-0 max-w-full rounded-md border border-line bg-surface-2/50 px-2 text-sm text-fg focus:border-accent";

/** The admin assignment is a direct booking, even where a captain would
 * need permission. Show that exception and the actual recipient up front. */
export function CoverPicker({ options, targets, defaultTarget, kickoff }: {
  options: Candidate[];
  targets: CoverTarget[];
  defaultTarget: string;
  kickoff: string;
}) {
  const [search, setSearch] = useState("");
  const [standin, setStandin] = useState("");
  const [seat, setSeat] = useState(defaultTarget);
  const candidate = options.find(o => o.id === standin && !o.blocked);
  const target = targets.find(t => t.id === seat);
  const filtered = options.filter(o => o.name.toLowerCase().includes(search.toLowerCase().trim()));
  const teams = [...new Set(targets.map(t => t.team))];
  const override = candidate && target && standinNeedsApproval(candidate.mmr, target.baselineMmr)
    ? `Admin override required because ${standinApprovalReason({
      standinMmr: candidate.mmr, baselineMmr: target.baselineMmr,
      emptySeat: target.emptySeat, lowerOutName: target.lowerOutName,
    })}. Assigning bypasses captain approval.`
    : null;
  const recipient = candidate?.linked
    ? "Discord can mention the booked standin."
    : "No Discord link for this standin. Contact them directly.";
  const summary = candidate && target
    ? `${candidate.name} (${standinMmrLabel(candidate.mmr)}) → ${target.team} · ${target.label}`
    : null;
  if (!targets.length) return <p className="text-xs text-muted">All seats already have cover or a request.</p>;
  if (!options.length) return <p className="text-xs text-muted">No standins or undrafted players are registered.</p>;
  return (
    <>
      <label className="min-w-0 flex-1 basis-48 text-xs text-muted">
        <span className="mb-1 block">Cover for</span>
        <select
          name="replacingUserId" required value={target?.id ?? ""}
          onChange={e => setSeat(e.target.value)} aria-label="Player being replaced" className={inputClass}
        >
          <option value="" disabled>Player or open seat…</option>
          {teams.map(team => (
            <optgroup key={team} label={team}>
              {targets.filter(t => t.team === team).map(t => <option key={t.id} value={t.id}>{t.label}</option>)}
            </optgroup>
          ))}
        </select>
      </label>
      <div className="min-w-0 flex-1 basis-60 space-y-1 text-xs text-muted">
        {options.length > 8 ? (
          <input type="search" placeholder="Filter standins by name" aria-label="Filter standins by name"
            value={search} className={inputClass}
            onChange={e => { setSearch(e.target.value); setStandin(""); }} />
        ) : <span className="block">Available standin</span>}
        <select
          name="standinUserId" required value={candidate?.id ?? ""}
          onChange={e => setStandin(e.target.value)} aria-label="Standin" className={inputClass}
        >
          <option value="" disabled>{filtered.length ? "Choose standin…" : "No matching standins"}</option>
          {filtered.map(o => o.option)}
        </select>
        {filtered.length > 0 && filtered.every(o => o.blocked) ? (
          <p>All listed players have a booking or pending request. Check the list for details.</p>
        ) : null}
      </div>
      <SubmitButton
        variant="secondary"
        className="min-h-11"
        disabled={!summary}
        confirm={`Book this standin for ${kickoff}?\n\n${summary}\n${override ?? "This books the standin directly."}\n${recipient}`}
      >
        Assign
      </SubmitButton>
      {summary ? (
        <div aria-live="polite" className="w-full space-y-1 rounded-md border border-line bg-surface-2/50 p-2 text-xs [overflow-wrap:anywhere]">
          <strong className="block">{summary}</strong>
          {override ? <p className="text-accent">{override}</p> : null}
          <p className={candidate?.linked ? "text-muted" : "text-accent"}>{recipient}</p>
        </div>
      ) : null}
    </>
  );
}
