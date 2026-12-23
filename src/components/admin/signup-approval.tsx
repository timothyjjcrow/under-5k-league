"use client";

import { useState } from "react";
import { SubmitButton } from "@/components/action-form";

/** Keep the admin's proposed MMR in the final decision, especially when
 * they change the suggested value or reconsider a declined request. */
export function SignupApproval({ id, name, start, max }: {
  id: string;
  name: string;
  start: number | null;
  max: number;
}) {
  const [value, setValue] = useState(String(start ?? ""));
  const mmr = Number(value);
  const valid = Number.isInteger(mmr) && mmr >= 1 && mmr <= max;
  return (
    <>
      <div className="min-w-0">
        <label htmlFor={id} className="block text-xs font-medium">MMR they play at</label>
        <input
          id={id} name="mmr" type="number" inputMode="numeric" required
          min={1} max={max}
          value={value}
          onChange={event => setValue(event.target.value)}
          aria-invalid={!valid}
          aria-describedby={valid ? undefined : id + "-hint"}
          className="mt-1 h-11 w-28 rounded-lg border border-line bg-surface-2/50 px-3 text-base tabular-nums outline-none focus:border-accent/60 sm:text-sm"
        />
        {!valid && (
          <p className="mt-1 text-xs text-accent" id={id + "-hint"}>
            Enter a whole number from 1 to {max.toLocaleString("en-US")}.
          </p>
        )}
      </div>
      <SubmitButton
        size="sm" className="min-h-11" disabled={!valid}
        confirm={`Approve ${name} at ${mmr.toLocaleString("en-US")} MMR? This applies to new signups and inhouse joins. A linked player may receive a Discord DM.`}
      >
        Approve
      </SubmitButton>
    </>
  );
}
