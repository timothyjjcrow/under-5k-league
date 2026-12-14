"use client";

import { useState } from "react";
import { SubmitButton } from "@/components/action-form";
import {
  freeAgentOverRule,
  freeAgentRuleRefusal,
  freeAgentSeatLabel,
  type FreeAgentBaseline,
} from "@/lib/free-agent-rule";
import { standinMmrLabel } from "@/lib/standin";
import { selectCls } from "./admin-fields";

const fieldClass = `${selectCls} min-h-11 text-base sm:text-sm`;

/** Keep the selected person and their consequences in the same confirmation.
 * Server actions still re-check registration, team and captain ownership. */
export function RosterDecision({ choices, field, label, placeholder, action, question, consequence }: {
  choices: { value: string; name: string; note?: string }[];
  field: "newCaptainUserId" | "userId" | "memberId";
  label: string;
  placeholder: string;
  action: string;
  question: string;
  consequence: string;
}) {
  const [value, setValue] = useState("");
  const selected = choices.find(c => c.value === value);
  return (
    <>
      <select name={field} required aria-label={label}
        className={fieldClass}
        value={selected?.value ?? ""}
        onChange={event => setValue(event.target.value)}
      >
        <option value="" disabled>{placeholder}</option>
        {choices.map(c => (
          <option key={c.value} value={c.value}>
            {c.name}{c.note ? " · " + c.note : ""}
          </option>
        ))}
      </select>
      <SubmitButton
        variant="secondary" size="sm"
        className={field === "memberId" ? "min-h-11 text-danger-soft" : "min-h-11"}
        disabled={!selected}
        confirm={selected && `${question} ${selected.name}?\n\n${selected.note ? selected.note + "\n" : ""}${consequence}`}
      >
        {action}
      </SubmitButton>
    </>
  );
}

type Candidate = { userId: string; user: { name: string }; mmr: number; linked: boolean };
type ShortTeam = { id: string; name: string; size: number; baseline?: FreeAgentBaseline };

export function SignCandidate({ players, teams, teamSize }: {
  players: Candidate[];
  teams: ShortTeam[];
  teamSize: number;
}) {
  const [userId, setUserId] = useState("");
  const [teamId, setTeamId] = useState("");
  const [override, setOverride] = useState("");
  const player = players.find(p => p.userId === userId);
  const team = teams.find(t => t.id === teamId);
  const { baseline } = team ?? {};
  const over = player && team && (!baseline || freeAgentOverRule(player.mmr, baseline));
  const decision = JSON.stringify([userId, player?.mmr, teamId, baseline]);
  const move = player && team
    ? `${player.user.name} joins ${team.name} · ${team.size + 1}/${teamSize} roster spots filled`
    : "";
  return (
    <>
      <select
        name="userId" required aria-label="Free agent to sign"
        className={fieldClass} value={player?.userId ?? ""}
        onChange={event => { setOverride(""); setUserId(event.target.value); }}
      >
        <option value="" disabled>Free agent…</option>
        {players.map(p => (
          <option key={p.userId} value={p.userId}>
            {p.user.name} ({standinMmrLabel(p.mmr)})
          </option>
        ))}
      </select>
      <span className="text-xs text-muted">joins</span>
      <select
        name="teamId" required aria-label="Team with an open seat"
        className={fieldClass} value={team?.id ?? ""}
        onChange={event => { setOverride(""); setTeamId(event.target.value); }}
      >
        <option value="" disabled>Team…</option>
        {teams.map(({ id, name, size, baseline }) => (
          <option key={id} value={id}>
            {name} ({size}/{teamSize})
            {baseline ? ` · ${freeAgentSeatLabel(baseline)}` : ""}
          </option>
        ))}
      </select>
      {player && team ? (
        <div className="basis-full space-y-1 rounded-lg bg-bg/60 p-3 text-sm [overflow-wrap:anywhere]">
          <p className="font-medium" role="status">{move}</p>
          {over ? (
            <>
              <p className="text-accent">
                {baseline
                  ? freeAgentRuleRefusal({ playerName: player.user.name, freeAgentMmr: player.mmr, baseline })
                  : "No seat rating to compare. Check both MMRs before signing."}
                {" "}The Discord announcement includes both ratings for an override.
              </p>
              {/* Consent must never carry to a different person, team or rating. */}
              <label className="flex min-h-11 cursor-pointer items-center gap-2">
                <input
                  checked={override === decision}
                  onChange={event => setOverride(event.target.checked ? decision : "")}
                  type="checkbox" name="overMmrRule" required
                  className="size-4 accent-accent"
                />
                Sign over the 100-MMR rule
              </label>
            </>
          ) : baseline ? (
            <p className="text-success">
              Within the 100-MMR rule · {standinMmrLabel(player.mmr)} · {freeAgentSeatLabel(baseline)}
            </p>
          ) : null}
          {!player.linked ? <p className="text-accent">No Discord link. Contact them directly.</p> : null}
        </div>
      ) : null}
      <SubmitButton variant="secondary" size="sm" className="min-h-11" disabled={!move || (!!over && override !== decision)}
        confirm={`Sign for the rest of the season?\n\n${move}\n${over ? "Override the 100-MMR rule. " : ""}Discord can mention the player and anyone whose cover changes.`}>
        Sign player
      </SubmitButton>
    </>
  );
}
