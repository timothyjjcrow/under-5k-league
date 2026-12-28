"use client";

import { SiteResult } from "@/components/tv-spoilers";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { markFollowRead, muteFollowMessages } from "@/app/actions/follows";
import { readNotifications } from "@/app/actions/notifications";
import { refreshBell } from "@/components/notification-bell";
import Link from "@/components/app-link";
import { LocalTime } from "@/components/local-time";
import { followLabels, categoryKeys } from "@/lib/follow-types";
import type { InboxItem } from "@/lib/follow-service";
import { Badge, Button, Card, textLink } from "@/components/ui";
import { pushToast } from "@/components/toaster";

export function InboxAction({ viewerId, keys, all = false, filtered, notifications = false }: {
  viewerId: string; notifications?: boolean; keys?: string[]; all?: boolean; filtered?: boolean;
}) {
  const [pending, start] = useTransition();
  const router = useRouter();
  const [error, setError] = useState("");
  const compact = notifications && !!keys && !all;
  return (
    <div className="min-w-0">
      <Button type="button" data-inbox-action={keys ? all ? "all" : "read" : "mute"}
        title={compact ? "Mark read" : undefined}
        className={compact ? "min-h-11 max-sm:size-11 max-sm:px-0" : "min-h-11"}
        size="sm" variant={compact ? "ghost" : "secondary"} disabled={pending}
        onClick={() => {
          if (!keys && !window.confirm("Turn off all follow DMs? Website updates and individual match reminders will stay on.")) return;
          setError("");
          start(async () => {
            try {
              if (notifications && keys) {
                if (!await readNotifications(viewerId, keys)) {
                  setError("Couldn’t mark as read. Refresh and try again.");
                  return;
                }
                pushToast("success", "Marked as read.");
              } else {
                const result = keys ? await markFollowRead(viewerId, keys) : await muteFollowMessages(viewerId);
                if (!result.ok) { setError(result.message); return; }
                pushToast("success", result.message);
              }
              if (!notifications) refreshBell();
              router.refresh();
            } catch { setError("Couldn’t confirm the change. Please refresh."); }
          });
        }}>
        {compact && <svg aria-hidden width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor"
          strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.7"><path d="m3 10 4.5 4.5L17 5" /></svg>}
        <span className={compact ? "max-sm:sr-only" : undefined}>
          {pending ? "Updating…" : keys ? all ? filtered ? "Mark shown read" : "Mark all read" : "Mark read" : "Turn off follow DMs"}
        </span>
      </Button>
      {error && <p className="mt-1 text-xs text-accent" role="alert">{error}</p>}
    </div>
  );
}

export function RefreshInbox({ syncsBell = false }: { syncsBell?: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return <Button className="min-h-11" type="button" variant="secondary" size="sm" disabled={pending}
    onClick={() => start(() => { if (!syncsBell) refreshBell(); router.refresh(); })}>{pending ? "Refreshing…" : "Refresh"}</Button>;
}

export function Inbox({ viewerId, events }: { viewerId: string; events: (InboxItem & { initial: string })[] }) {
  const [category, setCategory] = useState("");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const visible = events.filter(item => (!unreadOnly || !item.read) && (!category || item.category === category));
  const unread = visible.filter(item => !item.read).map(item => item.key);
  const link = textLink("inline-flex min-h-11 items-center text-sm");
  return (
    <Card id="updates" tabIndex={-1} className="min-w-0 scroll-mt-24 focus-visible:outline-accent">
      <div className="flex flex-wrap items-center justify-between gap-2 p-4">
        <div>
          <h2 className="text-lg font-semibold">Recent updates</h2>
          <p className="text-xs text-muted">Latest 60 · Last seven days · Current season</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!!unread.length && <InboxAction viewerId={viewerId} keys={unread} all filtered={!!category || unreadOnly} />}
          <RefreshInbox />
        </div>
      </div>
      {events.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 pb-3 text-sm">
          <select aria-label="Update type" className="min-h-11 max-w-full rounded-md border border-line bg-surface-2 px-3"
            value={category} onChange={e => setCategory(e.target.value)}>
            <option value="">All updates</option>
            {categoryKeys.map(key => <option key={key} value={key}>{followLabels[key]}</option>)}
          </select>
          <label className="flex min-h-11 items-center gap-2">
            <input type="checkbox" checked={unreadOnly} onChange={e => setUnreadOnly(e.target.checked)} />
            Unread only
          </label>
        </div>
      )}
      {visible.length ? <ul className="divide-y divide-line-soft">
        {visible.map(item => (
          <li key={item.key} data-follow-event={item.category} data-read={item.read}
            className="flex flex-wrap items-center gap-2 border-t border-line-soft px-4 py-3">
            <div className="min-w-0 flex-1 basis-52">
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                {!item.read && <Badge tone="accent">New</Badge>}{followLabels[item.category]} ·{" "}
                <LocalTime ts={item.at} variant="full" initial={item.initial} />
              </div>
              {item.followedPlayers.length > 0 && <p className="mt-1 text-sm font-medium">{item.followedPlayers.join(", ")}</p>}
              <Link href={item.href} className={link}>
                <SiteResult fallback={item.safeTitle}>{item.title}</SiteResult> →
              </Link>
              {item.outcome === "closed" && <p className="text-xs text-accent">Discord couldn’t deliver this DM. Check server privacy settings.</p>}
              {item.outcome === "failed" && <p className="text-xs text-accent">Discord delivery unconfirmed.</p>}
            </div>
            {!item.read && <InboxAction viewerId={viewerId} keys={[item.key]} />}
          </li>
        ))}
      </ul> : events.length ? (
        <p role="status" className="px-4 pb-3 text-sm text-muted">
          No updates match these filters.{" "}
          <button type="button" className={link} onClick={() => { setCategory(""); setUnreadOnly(false); }}>Show all</button>
        </p>
      ) : <p className="px-4 pb-5 text-sm text-muted">No updates yet. News from the people and teams whose alerts are on lands here.</p>}
    </Card>
  );
}
