"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "@/components/app-link";
import { Button, Card, textLink } from "@/components/ui";
import { refreshBell } from "@/components/notification-bell";
import { pushToast } from "@/components/toaster";
import { changeNotifications } from "@/app/actions/notifications";
import { defaultKinds, notificationGroups, notificationKinds, type NotificationPreferences } from "@/lib/notification-types";

export function PreferenceEditor({ userId, initial }: { userId: string; initial: NotificationPreferences }) {
  const router = useRouter();
  const [saved, setSaved] = useState(initial);
  const [chosen, setChosen] = useState(initial.enabled);
  const [pending, start] = useTransition();
  const [error, setError] = useState("");
  const dirty = notificationKinds.some(kind => chosen.includes(kind) !== saved.enabled.includes(kind));

  function save() {
    if (!dirty || pending) return;
    setError("");
    start(async () => {
      try {
        const result = await changeNotifications(userId, { enabled: chosen, revision: saved.revision });
        if (!result) {
          setError("These settings couldn’t be saved. Reload to check for changes and try again.");
          return;
        }
        setSaved(result);
        refreshBell();
        router.refresh();
        pushToast("success", "Notification settings saved.");
      } catch {
        setError("Couldn’t save your settings. Check your connection and try again.");
      }
    });
  }

  return (
    <form onSubmit={e => { e.preventDefault(); save(); }} className="mt-4 space-y-3" aria-busy={pending}>
      <fieldset disabled={pending} className="min-w-0">
        <legend className="sr-only">Website notifications</legend>
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
          <Button type="button" variant="secondary" onClick={() => setChosen([])} disabled={!chosen.length}>Mute all</Button>
          <Button type="button" variant="ghost" onClick={() => setChosen(defaultKinds)}>Restore defaults</Button>
        </div>
        <Card className="divide-y divide-line-soft">
          {notificationGroups.map(group => {
            const count = group.options.filter(([kind]) => chosen.includes(kind)).length;
            return (
              <details key={group.label} className="group">
                <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 rounded-lg px-4 py-3 hover:bg-surface-2 focus-visible:outline-accent [&::-webkit-details-marker]:hidden">
                  <span className="flex-1 font-medium">{group.label}</span>
                  <span className="text-xs text-muted">{count ? `${count} of ${group.options.length} on` : "Off"}</span>
                  <svg aria-hidden width="16" height="16" viewBox="0 0 16 16" className="text-muted group-open:rotate-180">
                    <path d="m3 6 5 5 5-5" fill="none" stroke="currentColor" strokeWidth="1.7" />
                  </svg>
                </summary>
                <div className="px-4 pb-3">
                  {group.label === "Personal highlights" && (
                    <p className="py-2 text-sm text-muted">These updates can reveal match outcomes.</p>
                  )}
                  {group.options.map(([kind, label]) => (
                    <label key={kind} className="flex min-h-11 cursor-pointer items-center justify-between gap-4 py-2 text-sm">
                      {label}
                      <input type="checkbox" name={kind} checked={chosen.includes(kind)}
                        className="size-5 shrink-0 accent-brand"
                        onChange={e => setChosen(e.target.checked ? [...chosen, kind] : chosen.filter(k => k !== kind))} />
                    </label>
                  ))}
                  {group.label === "Following" && (
                    <p className="text-sm text-muted">
                      Muting the bell keeps your private Following feed and Discord preferences intact.
                      {" "}<Link className={textLink()} href="/me/following#settings">Manage follows and Discord DMs</Link>
                    </p>
                  )}
                </div>
              </details>
            );
          })}
        </Card>
      </fieldset>
      <div className="sticky bottom-[var(--mobile-dock-height)] z-10 flex flex-wrap items-center justify-end gap-2 border-t border-line bg-bg/95 py-3 backdrop-blur-lg">
        {error && <p role="alert" className="basis-full text-sm text-accent">{error}</p>}
        {dirty && <Button type="button" variant="ghost" disabled={pending}
          onClick={() => { setChosen(saved.enabled); setError(""); }}>Discard</Button>}
        <Button type="submit" disabled={pending || !dirty}>{pending ? "Saving…" : "Save changes"}</Button>
      </div>
    </form>
  );
}
