import { redirect } from "next/navigation";
import Link from "@/components/app-link";
import { Badge, Card, textLink } from "@/components/ui";
import { FollowControl } from "@/components/follow-control";
import { getSessionUser } from "@/lib/auth";
import { followSettings, followInbox } from "@/lib/follow-service";
import { followLabels, type FollowView } from "@/lib/follow-types";
import { signInHref } from "@/lib/sign-in";
import { formatLeagueMatchTime } from "@/lib/match-time";
import { LocalTime } from "@/components/local-time";
import { InboxAction, RefreshInbox } from "./controls";

export const metadata = { title: "Following", robots: { index: false, follow: false, nocache: true } };
const link = textLink("inline-flex min-h-11 items-center text-sm");
function path(rule: FollowView) {
  return rule.kind === "streamer" ? "/watch" : (rule.kind === "team" ? "/teams/" : "/players/") + encodeURIComponent(rule.subjectId);
}
export default async function Following() {
  const user = await getSessionUser();
  if (!user) redirect(signInHref("/me/following"));
  const [{ rules, allowDiscord }, events] = await Promise.all([followSettings(user.id), followInbox(user.id)]);
  const unread = events.filter(e => !e.read).map(e => e.key);
  return (
    <div className="space-y-5 [overflow-wrap:anywhere]" data-following>
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h1 className="font-display text-3xl font-semibold">Following</h1>
          <p className="mt-1 text-sm text-muted">Your private league updates · {unread.length} unread</p>
        </div>
        <Link href="/me" className={link}>My account →</Link>
      </header>
      <Card className="space-y-2 p-4">
        <h2 className="text-lg font-semibold">Find someone to follow</h2>
        <p className="text-sm text-muted">Choose Follow on a player, a team or a live channel on league TV. Each has its own alerts.
          You can hide scores and clip titles until you open the event.</p>
        <nav className="flex flex-wrap gap-x-5" aria-label="Find follows">
          <Link className={link} href="/players">Players →</Link>
          <Link className={link} href="/teams">Teams →</Link>
          <Link className={link} href="/watch">Live channels →</Link>
        </nav>
      </Card>
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-2 p-4">
          <div>
            <h2 className="text-lg font-semibold">Recent updates</h2>
            <p className="text-xs text-muted">Latest 60 · Last seven days · Current season</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {!!unread.length && <InboxAction keys={unread} all />}
            <RefreshInbox />
          </div>
        </div>
        {events.length ? <ul className="divide-y divide-line-soft">
          {events.map(item => (
            <li key={item.key} data-follow-event={item.category} data-read={item.read}
              className="flex flex-wrap items-center gap-2 border-t border-line-soft px-4 py-3">
              <div className="min-w-0 flex-1 basis-52">
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted">
                  {!item.read && <Badge tone="accent">New</Badge>}{followLabels[item.category]} ·{" "}
                  <LocalTime ts={item.at} variant="full" initial={formatLeagueMatchTime(new Date(item.at), "full")} />
                </div>
                <Link href={item.href} className={link}>{item.title} →</Link>
                {item.outcome === "closed" && <p className="text-xs text-accent">Discord couldn’t deliver this DM. Check server privacy settings.</p>}
                {item.outcome === "failed" && <p className="text-xs text-accent">Discord delivery unconfirmed.</p>}
              </div>
              {!item.read && <InboxAction keys={[item.key]} />}
            </li>
          ))}
        </ul> : <p className="px-4 pb-5 text-sm text-muted">No updates yet. Alerts start when you save a follow or change its settings.</p>}
      </Card>
      <Card id="settings" className="scroll-mt-28">
        <div className="flex flex-wrap items-center justify-between gap-3 p-4">
          <h2 className="text-lg font-semibold">My follows · {rules.length}/50</h2>
          {rules.some(r => r.discord) && <InboxAction />}
        </div>
        <p className="px-4 pb-3 text-sm text-muted">
          {allowDiscord ? "Discord DMs are optional. If follows overlap, you receive one alert with the stricter spoiler setting."
            : <>For DMs, <Link href="/me#profile-discord" className={textLink()}>link Discord</Link> and check that league messages are enabled.</>}
          {" "}Saving new preferences starts a fresh feed for that follow.
        </p>
        {rules.map(r => (
          <div key={r.id} className="flex flex-wrap items-start justify-between gap-3 border-t border-line-soft px-4 py-3">
            <div className="min-w-0 flex-1 basis-48">
              <p className="text-xs capitalize text-muted">{r.kind} · {r.discord ? "Website + Discord" : "Website only"}</p>
              <Link className={link} href={path(r)}>{r.label} →</Link>
              <p className="text-xs text-muted">{r.categories.map(c => followLabels[c]).join(" · ")}</p>
            </div>
            <FollowControl kind={r.kind} subjectId={r.subjectId} label={r.label} initial={r} allowDiscord={allowDiscord} />
          </div>
        ))}
      </Card>
    </div>
  );
}
