"use client";

import { cn } from "@/lib/utils";
import type { InhouseState } from "@/lib/inhouse-service";

const ROOM_STAGES = [
  { status: null, label: "Queue" },
  { status: "READY_CHECK", label: "Accept" },
  { status: "CAPTAIN_VOTE", label: "Captains" },
  { status: "DRAFTING", label: "Draft" },
  { status: "READY", label: "Set up" },
  { status: "IN_PROGRESS", label: "Play" },
] as const;

/** The strip's name for a lobby phase ("Draft"), for one-line summaries. */
export function roomStageLabel(status: string): string {
  return ROOM_STAGES.find((stage) => stage.status === status)?.label ?? status;
}

/**
 * A shared orientation strip, with no new state machine or extra polling. It
 * shares one row with the room's connection dot and Sound button (the room
 * header), so each stage is at least its label's width: a row too narrow
 * wraps the strip onto a line of its own instead of crushing a label.
 */
export function RoomStages({
  lobby,
  className,
}: {
  lobby: InhouseState["lobby"];
  className?: string;
}) {
  const current = ROOM_STAGES.findIndex(
    (stage) => stage.status === (lobby?.status ?? null),
  );
  return (
    <ol
      aria-label="Inhouse progress"
      className={cn(
        "grid grid-cols-[repeat(6,minmax(max-content,1fr))] gap-1 sm:gap-2",
        className,
      )}
    >
      {ROOM_STAGES.map((stage, i) => (
        <li
          key={stage.label}
          aria-current={i === current ? "step" : undefined}
          className={cn(
            // A continuous track distinguishes these steps from the section
            // links above. Keep the same 12px above each label at every size.
            // The carving runs behind them, so each label brings its own dark edge.
            "relative min-w-0 pt-3 text-center text-[10px] font-medium [text-shadow:0_0_3px_var(--color-bg),0_1px_2px_var(--color-bg),0_0_10px_var(--color-bg)] sm:text-xs",
            "before:absolute before:-inset-x-1 before:top-1 before:h-px before:bg-line first:before:left-1/2 last:before:right-1/2",
            i === current ? "text-accent" : "text-muted",
          )}
        >
          <span
            aria-hidden
            className={cn(
              "absolute left-1/2 top-1 -translate-x-1/2 -translate-y-1/2 ring-2 ring-bg",
              i === current
                ? "size-2 rotate-45 rounded-[2px] bg-accent shadow-[0_0_10px_#ffbb5066]"
                : i < current
                  ? "size-1.5 rounded-full bg-success"
                  : "size-1.5 rounded-full border border-muted/60 bg-bg",
            )}
          />
          <span className="mr-1 hidden tabular-nums lg:inline" aria-hidden>
            {i < current ? "✓" : String(i + 1).padStart(2, "0")}
          </span>
          {stage.label}
        </li>
      ))}
    </ol>
  );
}
