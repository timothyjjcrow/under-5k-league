"use client";

import { useState } from "react";
import type { ReturningPlayers } from "@/lib/returning-players";
import { returningDrafts } from "@/lib/signup-reminders";
import { SignupCopyPreview } from "./admin/signup-copy-preview";

export function ReturningCopy({ players, seasonName, signedUp }: {
  players: ReturningPlayers;
  seasonName: string;
  signedUp: number;
}) {
  const [origin, setOrigin] = useState("");
  const [mention, setMention] = useState(false);
  const linked = players.notBack.filter(p => p.discordId && /^\d{17,20}$/.test(p.discordId));
  const messages = origin ? returningDrafts(players, {
    seasonName, signedUp, signupUrl: origin + "/me",
  }, mention) : [];
  return (
    <details
      className="w-full min-w-0 space-y-2 rounded-lg border border-line bg-surface-2/40 px-3 py-1 text-sm open:pb-3"
      onToggle={event => {
        setMention(false);
        setOrigin(event.currentTarget.open ? window.location.origin : "");
      }}
    >
      <summary className="min-h-11 cursor-pointer content-center font-medium text-info">
        Preview returning-player reminder
      </summary>
      <p className="text-xs text-muted">
        Only players with no signup this season are included. Removed and withdrawn players are skipped.
        Copy and paste into Discord to send.
      </p>
      {linked.length > 0 ? (
        <label className="flex min-h-11 cursor-pointer items-center gap-2">
          <input type="checkbox" checked={mention} className="size-4 accent-accent"
            onChange={event => setMention(event.target.checked)} />
          Mention linked accounts ({linked.length})
        </label>
      ) : null}
      {mention ? (
        <p className="text-xs text-accent [overflow-wrap:anywhere]">
          Pasting can ping {linked.map(p => p.name).join(", ")}.
        </p>
      ) : null}
      <SignupCopyPreview key={origin + mention} messages={messages} label="returning-player reminder" />
    </details>
  );
}
