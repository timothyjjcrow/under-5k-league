"use client";

import { useState, useTransition } from "react";
import { savePlayTimes } from "@/app/actions/play-times";
import { Button, Card } from "@/components/ui";
import { PlayTimeEditor } from "@/components/play-time-editor";
import { useUnsavedChanges } from "@/components/use-unsaved-changes";
import { LEAGUE_CONFIG } from "@/lib/league-config";
import { emptyPlayTimes, hasCurrentPlayTimes, parsePlayTimes } from "@/lib/play-times";
import { reviewHours } from "@/lib/play-time-edits";
import type { PlayTimes } from "@/lib/play-time-types";
import type { MyHours } from "@/lib/play-time-service";
import { epochToZonedDatetimeLocal } from "@/lib/zoned-time";
import { SeriesPreview } from "./series-preview";

function HoursConflict({ base, draft, latest, dirty, choose }: {
  base: MyHours; draft: PlayTimes; latest: MyHours; dirty: boolean; choose: (value: PlayTimes | null) => void;
}) {
  const review = latest.times && reviewHours(base.times, draft, latest.times);
  const merged = review?.merged;
  return (
    <div className="space-y-3 rounded-lg border border-accent/50 p-3 text-sm" data-hours-conflict>
      <h2 className="font-semibold">Your availability changed in another tab</h2>
      {!latest.revision && <p>The saved schedule was deleted. Sharing is off.</p>}
      {review && <ul className="max-h-64 divide-y divide-line-soft overflow-y-auto">
        {review.differences.map(([label, mine, saved]) => (
          <li key={label} className="py-2">
            <strong>{label}</strong>
            <p>Your draft · {mine}</p>
            <p className="text-muted">Latest save · {saved}</p>
          </li>
        ))}
      </ul>}
      {dirty && <p>Review your choice in the editor before saving. Reset changes restores the latest save.</p>}
      <div className="flex flex-wrap gap-2">
        {dirty && merged && JSON.stringify(merged) !== JSON.stringify(latest.times) &&
          JSON.stringify(merged) !== JSON.stringify(draft) && (
            <Button type="button" data-hours-combine onClick={() => choose(merged)}>Combine days</Button>
          )}
        <Button type="button" variant="secondary" onClick={() => {
          if (!dirty || window.confirm("Discard your edits and use the latest save?")) choose(latest.times);
        }}>Use latest</Button>
        {dirty && <Button type="button" variant="secondary" onClick={() => choose(draft)}>Keep my draft</Button>}
      </div>
    </div>
  );
}

export function ScheduleEditor({ viewerId, saved, now }: { viewerId: string; saved: MyHours; now: number }) {
  const [base, setBase] = useState(saved);
  const [value, change] = useState(saved.times ?? emptyPlayTimes(LEAGUE_CONFIG.timeZone));
  const [message, updateMessage] = useState("");
  const [latest, setLatest] = useState<MyHours | null>(null);
  const [switched, setSwitched] = useState(false);
  const [pending, start] = useTransition();
  const parsed = parsePlayTimes(value);
  const playable = parsed && hasCurrentPlayTimes(parsed, now);
  const dirty = JSON.stringify(base.times ?? emptyPlayTimes(LEAGUE_CONFIG.timeZone)) !== JSON.stringify(value);
  const today = epochToZonedDatetimeLocal(now, value.zone).slice(0, 10);
  useUnsavedChanges(!switched && dirty, "Leave and discard your unsaved availability changes?");

  function save(remove = false) {
    if (pending || latest || switched) return;
    if (remove && !window.confirm("Delete your usual hours and all date exceptions?")) return;
    start(async () => {
      updateMessage("");
      try {
        const raw = remove ? null : JSON.stringify(value);
        const result = await savePlayTimes(viewerId, base.revision, raw);
        // A retry after a lost response can discover the exact version we sent.
        const current = result.ok ? result.data : result.latest;
        if (!result.ok && (!current || (remove ? !!current.revision : JSON.stringify(current.times) !== raw))) {
          if (result.switched) setSwitched(true);
          if (current) setLatest(current);
          else updateMessage(result.message);
          return;
        }
        if (!current) return;
        setBase(current);
        change(current.times ?? emptyPlayTimes(LEAGUE_CONFIG.timeZone));
        updateMessage(remove ? "Availability deleted. Sharing is off." : "Your availability is saved.");
      } catch { updateMessage("Connection interrupted. Retry or reload to check your saved hours."); }
    });
  }
  if (switched) return (
    <Card className="space-y-3 p-4">
      <p role="alert">{message}</p>
      <Button type="button" onClick={() => window.location.reload()}>Reload</Button>
    </Card>
  );
  return (
    <div className="space-y-4" data-hours-state={base.revision ? "enabled" : "off"}>
      <fieldset className="min-w-0" disabled={pending || !!latest}>
        <PlayTimeEditor value={value} today={today} onChange={next => { change(next); updateMessage(""); }} />
      </fieldset>
      {playable && <SeriesPreview hours={value} />}
      <Card className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 p-4">
        {latest ? <HoursConflict base={base} draft={value} latest={latest} dirty={dirty} choose={choice => {
          setBase(latest);
          change(choice ?? emptyPlayTimes(LEAGUE_CONFIG.timeZone));
          setLatest(null);
          updateMessage(JSON.stringify(choice) === JSON.stringify(latest.times)
            ? "Showing the latest save." : "Review your hours, then save to share the changes.");
        }} /> : <p className="min-w-0 flex-1 basis-64 text-sm text-muted">
          {!base.revision ? "Sharing is off until you save your hours."
            : base.times && hasCurrentPlayTimes(base.times, now) ? "Saved hours are included in suggestions."
              : "You have no upcoming hours. Add a day to rejoin suggestions or delete your schedule."}
          {dirty && " You have unsaved changes."}
        </p>}
        {!latest && <div className="flex flex-wrap items-center gap-2">
          <Button type="button" disabled={pending || !dirty || !playable}
            data-hours-save onClick={() => save()}>{pending ? "Saving…" : "Save availability"}</Button>
          {dirty && <Button type="button" variant="secondary" disabled={pending} onClick={() => {
            change(base.times ?? emptyPlayTimes(LEAGUE_CONFIG.timeZone)); updateMessage("");
          }}>Reset changes</Button>}
          {!!base.revision && <Button type="button" variant="danger" disabled={pending}
            data-hours-clear onClick={() => save(true)}>Delete and stop sharing</Button>}
        </div>}
        <p role="status" data-hours-message className="basis-full text-sm text-accent empty:hidden">
          {message || (!parsed ? "Resolve the invalid ranges before saving." : dirty && !playable
            ? "Add a time when you can play or stop sharing." : "")}
        </p>
      </Card>
    </div>
  );
}
