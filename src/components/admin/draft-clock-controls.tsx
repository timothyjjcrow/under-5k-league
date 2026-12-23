"use client";

import { useState } from "react";
import { ActionForm, SubmitButton, type ActionResult } from "@/components/action-form";

type ClockAction = (prev: ActionResult, fd: FormData) => Promise<ActionResult>;

export function DraftClockControls({
  seasonId, paused, pauseAction, resumeAction, disabled = false, channel,
}: {
  seasonId: string;
  paused: boolean;
  pauseAction: ClockAction;
  resumeAction: ClockAction;
  disabled?: boolean;
  channel: boolean;
}) {
  // Keep the same choice across a pause and its resume on this page. A
  // different admin (or a new session) should always see the default.
  const [quiet, setQuiet] = useState(false);
  return (
    <ActionForm
      key={paused ? "resume" : "pause"}
      action={paused ? resumeAction : pauseAction}
      className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1"
      hidden={{ expectedActiveSeasonId: seasonId, notice: !channel || quiet ? "quiet" : "channel" }}
    >
      <SubmitButton variant={paused ? "accent" : "secondary"} size="sm" className="min-h-11" disabled={disabled}>
        {paused ? "Resume auction" : "Pause auction"}
      </SubmitButton>
      {channel ? (
        <label
          className="flex min-h-11 cursor-pointer items-center gap-2 text-xs text-fg"
          title="Pause and resume normally post without mentions. Check this for a brief interruption."
        >
          <input
            type="checkbox"
            checked={quiet}
            onChange={event => setQuiet(event.currentTarget.checked)}
            className="size-4 shrink-0 accent-accent"
          />
          <span>No Discord post
            <span className="block text-muted">{quiet ? "Room only" : "For short breaks"}</span>
          </span>
        </label>
      ) : (
        <span className="text-xs text-muted">Discord off</span>
      )}
    </ActionForm>
  );
}
