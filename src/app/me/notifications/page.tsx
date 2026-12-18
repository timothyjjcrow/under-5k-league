import { redirect } from "next/navigation";
import Link from "@/components/app-link";
import { Card, LinkArrow, textLink } from "@/components/ui";
import { SiteResult } from "@/components/tv-spoilers";
import { LocalTime } from "@/components/local-time";
import { getSessionUser } from "@/lib/auth";
import { signInHref } from "@/lib/sign-in";
import { formatLeagueMatchTime } from "@/lib/match-time";
import { InboxBellSync } from "@/components/notification-bell";
import { feedPreview, notificationFeed } from "@/lib/notification-service";
import { groupLabels, type NotificationItem } from "@/lib/notification-types";
import { InboxAction, RefreshInbox } from "../following/controls";

export const metadata = { title: "Notifications", robots: { index: false, follow: false, nocache: true } };
const link = textLink("my-0 inline-flex min-h-11 items-center gap-1 text-sm");

function Section({ label, items, userId }: { label: string; items: NotificationItem[]; userId: string }) {
  if (!items.length) return null;
  return (
    <Card className="min-w-0">
      <h2 className="px-4 py-3 font-display text-xl font-semibold">{label}</h2>
      <ul>
        {items.map(item => {
          const date = item.time ?? (item.undated ? null : item.at);
          return (
            <li key={item.key} data-notification={item.kind} data-read={item.read}
              className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-1 border-t border-line-soft px-4 py-3 sm:gap-x-4">
              <Link href={item.href} className="group min-w-0 rounded focus-visible:outline-accent">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
                  {!item.read && <span className="inline-flex items-center gap-1 text-accent"><span className="size-1.5 rounded-full bg-accent" />New</span>}
                  <span>{groupLabels[item.kind]}</span>
                  {date != null && (
                    <LocalTime ts={date} variant="full" initial={formatLeagueMatchTime(new Date(date), "full")} />
                  )}
                </div>
                <p className="mt-1 font-medium group-hover:text-info">
                  <SiteResult fallback={item.safeTitle ?? item.title}>{item.title}</SiteResult> <LinkArrow />
                </p>
                {item.detail && (
                  <SiteResult fallback={item.safeTitle ? null : <p className="mt-0.5 text-sm text-muted">{item.detail}</p>}>
                    <p className="mt-0.5 text-sm text-muted">{item.detail}</p>
                  </SiteResult>
                )}
              </Link>
              {!item.read && <InboxAction keys={[item.key]} notifications viewerId={userId} />}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}

export default async function Notifications() {
  const user = await getSessionUser();
  if (!user) redirect(signInHref("/me/notifications"));
  const feed = await notificationFeed(user.id);
  const { items, followingCount } = feed;
  const unread = items.filter(i => !i.read).map(i => i.key);
  return (
    <div className="mx-auto max-w-3xl space-y-4 [overflow-wrap:anywhere]" data-notifications>
      <InboxBellSync preview={feedPreview(user.id, feed)} />
      <header>
        <div className="flex flex-wrap items-center justify-between gap-x-3">
          <h1 className="font-display text-3xl font-semibold">Notifications</h1>
          <nav className="flex flex-wrap items-center gap-x-5" aria-label="Notification options">
            <Link href="/me/following" className={link}>My follows ({followingCount})</Link>
            <Link href="/me/notifications/settings" className={link}>Notification settings <LinkArrow /></Link>
          </nav>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <p className="mr-auto text-sm text-muted" role="status">{unread.length ? `${unread.length} unread` : "You’re all caught up."}</p>
          {!!unread.length && <InboxAction all keys={unread} notifications viewerId={user.id} />}
          <RefreshInbox syncsBell />
        </div>
      </header>
      <Section label="Needs your attention" items={items.filter(i => i.action)} userId={user.id} />
      <Section label="Recent" items={items.filter(i => !i.action)} userId={user.id} />
      {!items.length && (
        <Card className="p-5">
          <h2 className="font-display text-xl font-semibold">No updates yet</h2>
          <p className="mt-1 text-sm text-muted">When there’s news about your team, matches or follows, you’ll find it here.</p>
          <Link href="/me/notifications/settings" className={link}>Choose what to receive <LinkArrow /></Link>
        </Card>
      )}
    </div>
  );
}
