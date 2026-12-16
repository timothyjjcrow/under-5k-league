import { redirect } from "next/navigation";
import Link from "@/components/app-link";
import { Card, textLink } from "@/components/ui";
import { FollowControl } from "@/components/follow-control";
import { getSessionUser } from "@/lib/auth";
import { followSettings, followInbox } from "@/lib/follow-service";
import { followLabels, type FollowView } from "@/lib/follow-types";
import { signInHref } from "@/lib/sign-in";
import { formatLeagueMatchTime } from "@/lib/match-time";
import { InboxAction, Inbox } from "./controls";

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
        <div className="flex flex-wrap gap-x-4">
          <a href="#settings" className={link}>Manage follows ↓</a>
          <Link href="/me" className={link}>My account →</Link>
        </div>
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
      <Inbox events={events.map(item => ({
        ...item, initial: formatLeagueMatchTime(new Date(item.at), "full"),
      }))} />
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
