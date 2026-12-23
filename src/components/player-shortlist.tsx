"use client";

import { usePlayerPins } from "./team-pins";
import { cn } from "@/lib/utils";

export function Bookmark({ filled }: { filled: boolean }) {
  return (
    <svg aria-hidden width="16" height="16" viewBox="0 0 24 24"
      fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round">
      <path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4.5L5 21V4a1 1 0 0 1 1-1Z" />
    </svg>
  );
}

export function SavePlayer({ seasonId, id, name, compact }: {
  seasonId: string; id: string; name: string; compact?: boolean;
}) {
  const { pinned, togglePin } = usePlayerPins(seasonId);
  const saved = pinned.includes(id);
  return (
    <button
      type="button"
      aria-label={`Save ${name} to this season’s shortlist`}
      aria-pressed={saved}
      title={saved ? "Remove from saved players on this browser" : "Save for this season on this browser"}
      onClick={() => togglePin(id)}
      className={cn("inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg px-2 text-sm font-medium hover:bg-surface-2 sm:min-h-9",
        saved ? "bg-accent/10 text-accent" : "text-info", compact && "min-w-11")}
    >
      <Bookmark filled={saved} />
      <span className={compact ? "max-[460px]:sr-only" : undefined}>{saved ? "Saved" : "Save"}</span>
    </button>
  );
}
