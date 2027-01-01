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
  field: "newCaptainUserId";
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
        className="min-h-11"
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

/** Sign one free agent: pick the team, see the rating rule, confirm. */
export function SignCandidate({ player, teams, teamSize, overrideAllowed = true }: {
  player: Candidate;
  teams: ShortTeam[];
  teamSize: number;
  /** False for a moderator: only an admin signs over the rule. */
  overrideAllowed?: boolean;
}) {
  const [teamId, setTeamId] = useState("");
  const [override, setOverride] = useState("");
  const team = teams.find(t => t.id === teamId);
  const { baseline } = team ?? {};
  const over = team && (!baseline || freeAgentOverRule(player.mmr, baseline));
  const decision = JSON.stringify([player.userId, player.mmr, teamId, baseline]);
  const move = team
    ? `${player.user.name} joins ${team.name} · ${team.size + 1}/${teamSize} roster spots filled`
    : "";
  return (
    <>
      <input type="hidden" name="userId" value={player.userId} />
      <select
        name="teamId" required aria-label={`Team for ${player.user.name}`}
        className={fieldClass} value={team?.id ?? ""}
        onChange={event => { setOverride(""); setTeamId(event.target.value); }}
      >
        <option value="" disabled>Sign to a team…</option>
        {teams.map(({ id, name, size, baseline }) => (
          <option key={id} value={id}>
            {name} ({size}/{teamSize})
            {baseline ? ` · ${freeAgentSeatLabel(baseline)}` : ""}
          </option>
        ))}
      </select>
      {team ? (
        <div className="basis-full space-y-1 rounded-lg bg-bg/60 p-3 text-sm [overflow-wrap:anywhere]">
          <p className="font-medium" role="status">{move}</p>
          {over ? (
            <>
              <p className="text-accent">
                {baseline
                  ? freeAgentRuleRefusal({ playerName: player.user.name, freeAgentMmr: player.mmr, baseline, adminOnly: !overrideAllowed })
                  : "No seat rating to compare. Check both MMRs before signing."}
                {overrideAllowed ? " The Discord announcement includes both ratings for an override." : ""}
              </p>
              {/* Consent must never carry to a different person, team or rating. */}
              {overrideAllowed ? <label className="flex min-h-11 cursor-pointer items-center gap-2">
                <input
                  checked={override === decision}
                  onChange={event => setOverride(event.target.checked ? decision : "")}
                  type="checkbox" name="overMmrRule" required
                  className="size-4 accent-accent"
                />
                Sign over the 100-MMR rule
              </label> : null}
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
