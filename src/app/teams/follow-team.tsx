"use client";

import { useTeamPins } from "@/components/team-pins";
import { pushToast } from "@/components/toaster";
import { cn } from "@/lib/utils";

export function FollowTeam({ seasonId, teamId, name, iconOnly = false }: {
  seasonId: string;
  teamId: string;
  name: string;
  iconOnly?: boolean;
}) {
  const { pinned, togglePin } = useTeamPins(seasonId);
  const isPinned = pinned.includes(teamId);
  return (
    <button
      type="button"
      aria-label={`Pin ${name} in this browser`}
      aria-pressed={isPinned}
      title={isPinned ? `Unpin ${name} from this browser` : `Pin ${name} in this browser`}
      onClick={() => {
        togglePin(teamId);
        pushToast("info", isPinned
          ? `Unpinned ${name} from this browser.`
          : `Pinned ${name} in this browser.`);
      }}
      className={cn(
        "relative inline-flex min-h-11 shrink-0 items-center justify-center gap-1.5 rounded-lg text-sm font-medium transition-colors hover:bg-surface-3/60 hover:text-accent focus-visible:-outline-offset-2",
        iconOnly ? "w-11 self-center" : "px-1.5",
        isPinned ? "text-accent" : "text-muted",
      )}
    >
      <svg
        aria-hidden viewBox="0 0 24 24" strokeWidth="1.7" strokeLinejoin="round"
        stroke="currentColor" fill={isPinned ? "currentColor" : "none"}
        className="size-5"
      >
        <path d="M12 2.5l3 6.1 6.7 1-4.85 4.7L18 21l-6-3.16L6 21l1.15-6.7-4.85-4.7 6.7-1z" />
      </svg>
      {!iconOnly ? (isPinned ? "Pinned" : "Pin in this browser") : null}
    </button>
  );
}
