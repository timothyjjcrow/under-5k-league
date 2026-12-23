"use client";

import { useState } from "react";
import type { DiscordReachFunnel } from "@/lib/discord-reach";
import { chaseDrafts, type ReachAudience } from "@/lib/signup-reminders";
import { DISCORD_INVITE_URL } from "@/lib/constants";
import { SignupCopyPreview } from "./admin/signup-copy-preview";

export function ChaseCopy({ reach }: { reach: DiscordReachFunnel }) {
  const [origin, setOrigin] = useState("");
  const [audience, setAudience] = useState<ReachAudience>("all");
  const choices = [
    { id: "unlinked", name: "Link Discord", count: reach.unlinkedNames.length },
    { id: "pending", name: "Accept server rules", count: reach.guild?.pending ?? 0 },
    { id: "missing", name: "Join the server", count: reach.guild?.missing ?? 0 },
  ].filter(c => c.count > 0);
  const missingInvite = !DISCORD_INVITE_URL && reach.guild?.missing &&
    (audience === "all" || audience === "missing");
  const messages = !origin || missingInvite ? [] : chaseDrafts(reach, {
    inviteUrl: DISCORD_INVITE_URL, profileUrl: origin + "/me",
  }, audience);
  return (
    <details
      className="w-full min-w-0 space-y-2 rounded-lg border border-line bg-surface-2/40 px-3 py-1 text-sm open:pb-3"
      onToggle={event => {
        setOrigin(event.currentTarget.open ? window.location.origin : "");
        setAudience("all");
      }}
    >
      <summary className="min-h-11 cursor-pointer content-center font-medium text-info">
        Preview Discord follow-up
      </summary>
      <p className="text-xs text-muted">
        Copy only. Choose who needs help and paste into Discord to send.
        Message anyone outside the server directly.
      </p>
      {choices.length > 1 && (
        <select aria-label="Discord follow-up audience"
          className="min-h-11 max-w-full rounded-lg border border-line bg-bg px-3 text-base sm:text-sm"
          value={audience} onChange={event => setAudience(event.target.value as ReachAudience)}>
          <option value="all">Everyone needing help ({choices.reduce((n, c) => n + c.count, 0)})</option>
          {choices.map(c => <option key={c.id} value={c.id}>{c.name} ({c.count})</option>)}
        </select>
      )}
      {missingInvite ? (
        <p className="text-xs text-accent">Set the league’s Discord invite before copying a join message.</p>
      ) : (
        <SignupCopyPreview key={origin + audience} messages={messages} label="chase message" />
      )}
    </details>
  );
}
