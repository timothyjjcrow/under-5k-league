"use client";

import { useState, useTransition } from "react";
import { savePlayTimes } from "@/app/actions/play-times";
import { Button, Card } from "@/components/ui";
import { PlayTimeEditor } from "@/components/play-time-editor";
import { useUnsavedChanges } from "@/components/use-unsaved-changes";
import { LEAGUE_CONFIG } from "@/lib/league-config";
import { emptyPlayTimes, hasCurrentPlayTimes, parsePlayTimes } from "@/lib/play-times";
import type { MyHours } from "@/lib/play-time-service";
import { epochToZonedDatetimeLocal } from "@/lib/zoned-time";
import { SeriesPreview } from "./series-preview";

export function ScheduleEditor({ saved, now }: { saved: MyHours; now: number }) {
  const [base, setBase] = useState(saved);
  const [value, change] = useState(saved.times ?? emptyPlayTimes(LEAGUE_CONFIG.timeZone));
  const [message, updateMessage] = useState("");
  const [stale, markStale] = useState(false);
  const [pending, start] = useTransition();
  const parsed = parsePlayTimes(value);
  const playable = parsed && hasCurrentPlayTimes(parsed, now);
  const dirty = JSON.stringify(base.times ?? emptyPlayTimes(LEAGUE_CONFIG.timeZone)) !== JSON.stringify(value);
  const today = epochToZonedDatetimeLocal(now, value.zone).slice(0, 10);
  useUnsavedChanges(dirty, "Leave and discard your unsaved availability changes?");

  function save(remove = false) {
    if (pending || stale) return;
    if (remove && !window.confirm("Delete your usual hours and all date exceptions?")) return;
    start(async () => {
      updateMessage("");
      try {
        const result = await savePlayTimes(base.revision, remove ? null : JSON.stringify(value));
        if (!result.ok) {
          markStale(!!result.stale);
          updateMessage(result.message);
          return;
        }
        setBase(result.data);
        change(result.data.times ?? emptyPlayTimes(LEAGUE_CONFIG.timeZone));
        updateMessage(remove ? "Availability deleted. Sharing is off." : "Your availability is saved.");
      } catch { updateMessage("Connection interrupted. Retry or reload to check your saved hours."); }
    });
  }
  return (
    <div className="space-y-4" data-hours-state={base.revision ? "enabled" : "off"}>
      <fieldset className="min-w-0" disabled={pending}>
        <PlayTimeEditor value={value} today={today} onChange={next => { change(next); if (!stale) updateMessage(""); }} />
      </fieldset>
      {playable && <SeriesPreview hours={value} />}
      <Card className="space-y-3 p-4">
        <p className="text-sm text-muted">
          {!base.revision ? "Sharing is off until you save your hours."
            : base.times && hasCurrentPlayTimes(base.times, now) ? "Saved hours are included in suggestions."
              : "You have no upcoming hours. Add a day to rejoin suggestions or delete your schedule."}
          {dirty && " You have unsaved changes."}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" disabled={pending || stale || !dirty || !playable}
            data-hours-save onClick={() => save()}>{pending ? "Saving…" : "Save availability"}</Button>
          {dirty && !stale && <Button type="button" variant="secondary" disabled={pending} onClick={() => {
            change(base.times ?? emptyPlayTimes(LEAGUE_CONFIG.timeZone)); updateMessage("");
          }}>Reset changes</Button>}
          {!!base.revision && !stale && <Button type="button" variant="danger" disabled={pending}
            data-hours-clear onClick={() => save(true)}>Delete and stop sharing</Button>}
          {stale && <Button type="button" variant="secondary" onClick={() => {
            window.location.reload();
          }}>Reload latest</Button>}
        </div>
        <p role="status" data-hours-message className="text-sm text-accent">
          {message || (!parsed ? "Resolve the invalid ranges before saving." : dirty && !playable
            ? "Add a time when you can play or stop sharing." : "")}
        </p>
      </Card>
    </div>
  );
}
