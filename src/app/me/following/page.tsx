import { redirect } from "next/navigation";
import Link from "@/components/app-link";
import { WatchLink } from "@/components/watch-link";
import { tvPath } from "@/lib/tv-discovery";
import { Card, LinkArrow, textLink } from "@/components/ui";
import { FollowControl } from "@/components/follow-control";
import { getSessionUser } from "@/lib/auth";
import { followSettings, followingFeed } from "@/lib/follow-service";
import { followLabels, type FollowView } from "@/lib/follow-types";
import { twitchConfigured } from "@/lib/twitch";
import { TV_PLANS_PATH } from "@/lib/tv-selection";
import { signInHref } from "@/lib/sign-in";
import { formatLeagueMatchTime } from "@/lib/match-time";
import { InboxAction, Inbox } from "./controls";

export const metadata = { title: "Following", robots: { index: false, follow: false, nocache: true } };
function path(rule: FollowView) {
  return (rule.kind === "team" ? "/teams/" : "/players/") + encodeURIComponent(rule.subjectId);
}
const link = textLink("my-0 inline-flex min-h-11 items-center gap-1 text-sm");
// Keep a keyboard shortcut between the two columns even with a full inbox.
const jump = textLink("my-0 inline-flex min-h-11 items-center text-sm lg:not-focus:sr-only");

function FindFollows() {
  return (
    <nav className="flex flex-wrap gap-x-5" aria-label="Find follows">
      <Link className={link} href="/players">Players <LinkArrow /></Link>
      <Link className={link} href="/teams">Teams <LinkArrow /></Link>
      <Link className={link} href="/watch">Live channels <LinkArrow /></Link>
    </nav>
  );
}

export default async function Following() {
  const user = await getSessionUser();
  if (!user) redirect(signInHref("/me/following"));
  const [{ rules, allowDiscord }, { items: events, liveChannels }] = await Promise.all([
    followSettings(user.id), followingFeed(user.id),
  ]);
  const unread = events.filter(e => !e.read).map(e => e.key);
  return (
    <div className="grid items-start gap-5 [overflow-wrap:anywhere] lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]" data-following>
      <header className="col-span-full flex flex-wrap items-center justify-between gap-x-4">
        <div>
          <h1 className="font-display text-3xl font-semibold">Following</h1>
          <p className="mt-1 text-sm text-muted">Your private league updates{unread.length > 0 && ` · ${unread.length} unread`}</p>
        </div>
        <div className="flex flex-wrap gap-x-5">
          {rules.length > 0 && <Link href="/me/following#settings" className={jump}>
            My follows ({rules.length})
          </Link>}
          {twitchConfigured() && <Link className={link} href={TV_PLANS_PATH}>My casts and reminders <LinkArrow /></Link>}
          <Link href="/me/notifications" className={link}>All notifications <LinkArrow /></Link>
        </div>
      </header>
      {!rules.length ? (
        <Card id="settings" className="col-span-full space-y-2 p-4">
          <h2 className="text-lg font-semibold">Find someone to follow</h2>
          <p className="text-sm text-muted">Choose Follow on a player, a team or a live channel on league TV. Each has its own alerts.
            You can hide scores and clip titles until you open the event.</p>
          <FindFollows />
        </Card>
      ) : (
        <>
          <Inbox key={user.id} viewerId={user.id} events={events.map(item => ({
            ...item, initial: formatLeagueMatchTime(new Date(item.at), "full"),
          }))} />
          <Card id="settings" tabIndex={-1} className="min-w-0 scroll-mt-24 focus-visible:outline-accent">
            <div className="flex flex-wrap items-center justify-between gap-x-3 p-4">
              <h2 className="flex min-h-11 items-center text-lg font-semibold">My follows · {rules.length}/50</h2>
              <Link href="/me/following#updates" className={jump}>Back to updates</Link>
              {rules.some(r => r.discord) && <InboxAction viewerId={user.id} />}
            </div>
            {rules.map(r => {
              const channel = r.kind === "streamer" ? liveChannels.get(r.subjectId) : undefined;
              const label = channel?.login ?? r.label;
              return (
                <div key={r.id} className="flex flex-wrap items-start justify-between gap-3 border-t border-line-soft px-4 py-3">
                  <div className="min-w-0 flex-1 basis-48">
                    <p className="text-xs capitalize text-muted">{r.kind} · {r.discord ? "Website + Discord" : "Website only"}</p>
                    {channel ? (
                      <WatchLink className={link} data-follow-watch href={tvPath(channel.matchId, channel.login)}>
                        Watch {channel.login} live →
                      </WatchLink>
                    ) : r.kind === "streamer" ? (
                      <p className="py-2">{label} <span className="text-xs text-muted">· No live league stream</span></p>
                    ) : <Link className={link} href={path(r)}>{label} →</Link>}
                    <p className="text-xs text-muted">{r.categories.map(c => followLabels[c]).join(" · ")}</p>
                  </div>
                  <FollowControl viewerId={user.id} kind={r.kind} subjectId={r.subjectId} label={label}
                    initial={r} allowDiscord={allowDiscord} />
                </div>
              );
            })}
            <div className="border-t border-line-soft px-4 py-3">
              <h3 className="text-sm font-semibold">Find someone to follow</h3>
              <FindFollows />
              <p className="mt-1 text-sm text-muted">
                {allowDiscord ? "Discord DMs are optional. If follows overlap, you receive one alert with the stricter spoiler setting."
                  : <>For DMs, <Link href="/me#profile-discord" className={textLink()}>link Discord</Link> and check that league messages are enabled.</>}
              </p>
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
