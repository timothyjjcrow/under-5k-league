import { redirect } from "next/navigation";
import Link from "@/components/app-link";
import { Card, LinkArrow, textLink } from "@/components/ui";
import { SiteResult } from "@/components/tv-spoilers";
import { LocalTime } from "@/components/local-time";
import { getSessionUser } from "@/lib/auth";
import { signInHref } from "@/lib/sign-in";
import { formatLeagueMatchTime } from "@/lib/match-time";
import { InboxBellSync } from "@/components/notification-bell";
import { AccountHeader } from "@/components/account-tabs";
import { feedPreview, notificationFeed, readPreferences } from "@/lib/notification-service";
import { groupLabels, type NotificationItem } from "@/lib/notification-types";
import { InboxAction, RefreshInbox } from "../following/controls";
import { LEAGUE_CONFIG } from "@/lib/league-config";
import { listPhones, phoneAlertPublicKey } from "@/lib/phone-alert-service";
import { thisPhoneId } from "@/lib/phone-cookie";
import { PhoneAlerts } from "./phone-alerts";
import { PreferenceEditor } from "./settings/preference-editor";

export const metadata = { title: "Alerts", robots: { index: false, follow: false, nocache: true } };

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
  const [feed, preferences, phones, phoneId, publicKey] = await Promise.all([
    notificationFeed(user.id), readPreferences(user.id),
    listPhones(user.id), thisPhoneId(), phoneAlertPublicKey(),
  ]);
  const phone = phones.find(p => p.id === phoneId) ?? null;
  const { items } = feed;
  const unread = items.filter(i => !i.read).map(i => i.key);
  return (
    <div className="space-y-5 [overflow-wrap:anywhere]" data-notifications>
      <InboxBellSync preview={feedPreview(user.id, feed)} />
      <AccountHeader active="alerts" title="Alerts"
        subtitle={<span role="status">{unread.length ? `${unread.length} unread` : "You’re all caught up."}</span>}>
        <div className="flex flex-wrap items-center gap-2">
          <a href="#settings" className={textLink("my-0 mr-2 inline-flex min-h-11 items-center text-sm lg:not-focus:sr-only")}>Alert settings ↓</a>
          {!!unread.length && <InboxAction all keys={unread} notifications viewerId={user.id} />}
          <RefreshInbox syncsBell />
        </div>
      </AccountHeader>
      <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
      <div className="min-w-0 space-y-4">
      <Section label="Needs your attention" items={items.filter(i => i.action)} userId={user.id} />
      <Section label="Recent" items={items.filter(i => !i.action)} userId={user.id} />
      {!items.length && (
        <Card className="p-5">
          <h2 className="font-display text-xl font-semibold">No updates yet</h2>
          <p className="mt-1 text-sm text-muted">When there’s news about your team, matches or follows, you’ll find it here.</p>
        </Card>
      )}
      </div>
      <section id="settings" aria-labelledby="alert-settings" tabIndex={-1} className="min-w-0 scroll-mt-24 focus-visible:outline-accent">
        <h2 id="alert-settings" className="font-display text-xl font-semibold">Alert settings</h2>
        <p className="mt-1 text-sm text-muted">Choose what appears in your bell and this list, on every device. Discord is separate.</p>
        <PhoneAlerts key={`${user.id}:${phone?.id}`} appName={LEAGUE_CONFIG.name} publicKey={publicKey}
          thisPhone={phone && { matchFound: phone.matchFound, matches: phone.matches, results: phone.results, following: phone.following }}
          others={phones.filter(p => p !== phone).map(p => ({
            id: p.id, label: p.label,
            added: p.createdAt.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: LEAGUE_CONFIG.timeZone }),
          }))} />
        <PreferenceEditor key={user.id} userId={user.id} initial={preferences} />
      </section>
      </div>
    </div>
  );
}
