"use client";

import { useState } from "react";
import { buttonClasses } from "@/components/ui";

/** A pasteable note for absent captains. Do not put player-provided text
 * into Discord markdown or ask Discord to resolve any mentions. */
export function DraftInvite({ draftAt }: { draftAt: number | null }) {
  const [origin, setOrigin] = useState("");
  const [result, setResult] = useState("");
  const time = draftAt ? ` <t:${Math.floor(draftAt / 1000)}:F>` : "";
  const note = `Draft room${time}\nCaptains, join before the auction starts. Keep this page open to bid.\n<${origin}/draft>` +
    (draftAt ? `\nPlayers, confirm the time on <${origin}/me>.` : "");
  return (
    <details
      className="min-w-0 max-w-full text-left text-sm"
      onToggle={event => {
        if (event.currentTarget.open) setOrigin(window.location.origin);
        setResult("");
      }}
    >
      <summary className="min-h-11 cursor-pointer content-center font-medium text-info">Draft invite for Discord</summary>
      <p className="mb-2 text-xs text-muted">
        Paste this into a chat to reach missing captains. No mentions or automatic post.
        {draftAt ? " Discord shows the time in each reader’s zone." : ""}
      </p>
      <textarea
        readOnly value={origin ? note : ""} aria-label="Draft invitation" rows={5}
        className="block w-full min-w-0 rounded-md border border-line bg-bg p-3 text-base text-fg sm:text-sm"
        onFocus={event => event.currentTarget.select()}
      />
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button
          type="button" disabled={!origin} className={buttonClasses("secondary", "sm", "min-h-11")}
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(note);
              setResult("Invite copied. Paste it into Discord.");
            } catch {
              setResult("Clipboard unavailable. Select and copy the invitation above.");
            }
          }}
        >
          Copy invite
        </button>
        <span role="status" className="text-xs text-muted">{result}</span>
      </div>
    </details>
  );
}
