"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { SignupCopyPreview } from "./signup-copy-preview";
import { buttonClasses } from "@/components/ui";
import { rollCallDrafts, type WaitingContact } from "@/lib/roll-call-reminder";

export function RollCallReminder({ people, night }: {
  people: WaitingContact[];
  night: string;
}) {
  const router = useRouter();
  const [refreshing, startRefresh] = useTransition();
  const [origin, setOrigin] = useState("");
  const [onlyCaptains, setOnlyCaptains] = useState(false);
  const [ping, setPing] = useState(false);
  const captains = people.filter(p => p.captain);
  const audience = onlyCaptains ? captains : people;
  const linked = audience.filter(p => p.mention);
  const unlinked = audience.filter(p => !p.mention);
  const messages = rollCallDrafts(audience, night, origin + "/#roll-call", ping);

  return (
    <details
      className="min-w-0 space-y-2 rounded-lg border border-line bg-surface-2/40 px-3 py-1 text-sm open:pb-3"
      onToggle={event => {
        setOrigin(event.currentTarget.open ? window.location.origin : "");
        setPing(false);
      }}
    >
      <summary className="min-h-11 cursor-pointer content-center font-medium text-info">
        Discord reminder · {people.length} waiting{captains.length ? ` · ${captains.length} captain${captains.length === 1 ? "" : "s"}` : ""}
      </summary>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs leading-relaxed text-muted">
          Check for new replies before copying. Paste into Discord to send.
        </p>
        <button type="button" disabled={refreshing} className={buttonClasses("secondary", "sm", "min-h-11")}
          onClick={() => {
            setPing(false);
            startRefresh(() => router.refresh());
          }}>
          {refreshing ? "Checking…" : "Refresh replies"}
        </button>
      </div>
      <div className="flex flex-wrap gap-x-5">
        {captains.length > 0 && captains.length < people.length ? (
          <label className="flex min-h-11 cursor-pointer items-center gap-2">
            <input type="checkbox" checked={onlyCaptains} className="size-4 accent-accent"
              onChange={event => {
                setOnlyCaptains(event.target.checked);
                setPing(false);
              }} />
            Captains only ({captains.length})
          </label>
        ) : null}
        {linked.length ? (
          <label className="flex min-h-11 cursor-pointer items-center gap-2">
            <input type="checkbox" checked={ping} className="size-4 accent-accent"
              onChange={event => { setPing(event.target.checked); }} />
            Mention linked accounts ({linked.length})
          </label>
        ) : null}
      </div>
      <p className="text-xs leading-relaxed text-muted [overflow-wrap:anywhere]" aria-live="polite">
        {ping
          ? <>Mentions {linked.map(p => p.name).join(", ")}. {unlinked.length} names only.</>
          : <>{audience.length} {audience.length === 1 ? "name" : "names"} · No mentions.</>}
      </p>
      {unlinked.length > 0 ? (
        <details className="text-xs text-muted">
          <summary className="min-h-10 cursor-pointer content-center text-info">
            Contact separately ({unlinked.length})
          </summary>
          <p className="[overflow-wrap:anywhere]">
            These players have no verified Discord link. Check any typed handle before messaging.
            {" "}{unlinked.map(p => p.plain.startsWith("@") ? `${p.name} (${p.plain})` : p.name).join(", ")}
          </p>
        </details>
      ) : null}
      <SignupCopyPreview
        key={JSON.stringify([origin, onlyCaptains, ping, refreshing])}
        messages={origin ? messages : []}
        label="reminder"
        id="roll-call-mentions"
        disabled={refreshing}
      />
    </details>
  );
}
