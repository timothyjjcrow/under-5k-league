"use client";

import { FoldChevron } from "@/components/ui";
import { useState } from "react";
import { buttonClasses } from "./ui";

export function CaptainBriefCopy({ brief, matchId }: { brief: string; matchId: string }) {
  const [draft, setDraft] = useState("");
  const [result, setResult] = useState("");
  return (
    <details
      className="group/brief min-w-0 text-sm open:basis-full"
      onToggle={({ currentTarget }) => {
        setResult("");
        if (currentTarget.open) setDraft(`${brief}\n<${window.location.origin}/matches/${matchId}>`);
      }}
    >
      <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 font-medium text-info [&::-webkit-details-marker]:hidden">
        Match brief for Discord <FoldChevron className="group-open/brief:rotate-180" />
      </summary>
      <div className="grid gap-2">
        <p className="text-xs leading-relaxed text-muted">
          Discord shows kickoff in each reader’s time zone. Copy and paste into your team chat. Nothing is posted automatically.
        </p>
        <textarea
          value={draft}
          readOnly
          aria-label="Match brief for Discord"
          rows={5}
          onFocus={e => e.currentTarget.select()}
          className="max-h-80 min-h-32 w-full min-w-0 rounded-lg border border-line bg-bg p-3 text-base leading-relaxed [field-sizing:content] sm:text-sm"
        />
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" disabled={!draft} className={buttonClasses("secondary", "sm", "min-h-11")}
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(draft);
                setResult("Copied. Paste it into your team chat.");
              } catch {
                setResult("Clipboard blocked. Select the message above to copy it manually.");
              }
            }}
          >
            Copy match brief
          </button>
          <span role="status" className="text-xs text-muted">{result}</span>
        </div>
      </div>
    </details>
  );
}
