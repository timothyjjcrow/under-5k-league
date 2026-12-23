"use client";

import { useState } from "react";
import { standinNeedsApproval, STANDIN_MMR_ALLOWANCE } from "@/lib/standin";
import { TeamCrest } from "@/components/ui";

type Seat = {
  anchor: string;
  teamId: string;
  name: string;
  round: string;
  baseline: number | null;
};

export function SeatCheck({ seats, signupMmr }: { seats: Seat[]; signupMmr: number }) {
  const [rating, setRating] = useState(signupMmr > 0 ? String(signupMmr) : "");
  const mmr = Number(rating.replace(/,/g, ""));
  const quick = seats.filter(s => !standinNeedsApproval(mmr, s.baseline));
  return (
    <details className="rounded-xl border border-line bg-surface px-4">
      <summary className="cursor-pointer py-3 text-sm font-semibold text-info">
        Check the MMR limits
      </summary>
      <div className="mb-2 flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-sm font-medium text-muted">
          Signup MMR
          <input type="text" inputMode="numeric" value={rating} maxLength={7} placeholder="MMR"
            className="h-11 w-24 rounded-lg border border-line bg-surface-2 px-3 text-base text-fg"
            onChange={event => {
              const value = event.target.value;
              if (/^[0-9,]*$/.test(value)) setRating(value);
            }} />
        </label>
        <span role="status" className="text-sm">
          {mmr > 0 ? `${quick.length} of ${seats.length} listings within the limit` : "Unknown MMR requires approval."}
        </span>
      </div>
      <p className="mb-2 text-xs leading-relaxed text-muted">
        The team captain chooses. The other captain also has to agree if your MMR is more than {STANDIN_MMR_ALLOWANCE} above the seat or either rating is unknown. This preview leaves your signup unchanged.
      </p>
      <ul className="divide-y divide-line-soft">
        {seats.map(seat => (
          <li key={seat.anchor}>
            <a href={"#" + seat.anchor} className="flex min-h-14 items-center gap-2 py-2 text-sm hover:text-info">
              <TeamCrest seed={seat.teamId} name={seat.name} size={26} />
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                {seat.name}
                <span className="block text-xs text-muted">
                  {seat.round} · {seat.baseline ? "Up to " + (seat.baseline + STANDIN_MMR_ALLOWANCE).toLocaleString("en-US") : "Unknown"}
                </span>
              </span>
              <span className="max-w-[45%] text-right text-xs font-medium">
                {standinNeedsApproval(mmr, seat.baseline) ?
                  <span className="text-accent">Needs approval</span> : <span className="text-success">Within limit</span>} →
              </span>
            </a>
          </li>
        ))}
      </ul>
    </details>
  );
}
