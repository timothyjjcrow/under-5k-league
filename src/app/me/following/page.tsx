import { redirect } from "next/navigation";
import Link from "@/components/app-link";
import { Badge, Card, LinkArrow, textLink } from "@/components/ui";
import { FollowControl } from "@/components/follow-control";
import { getSessionUser } from "@/lib/auth";
import { followSettings, followInbox } from "@/lib/follow-service";
import { followHref, followLabels } from "@/lib/follow-types";
import { signInHref } from "@/lib/sign-in";
import { formatLeagueMatchTime } from "@/lib/match-time";
import { LocalTime } from "@/components/local-time";
import { InboxAction, RefreshInbox } from "./controls";

export const metadata = { title: "Following", robots: { index: false, follow: false, nocache: true } };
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
  const [{ rules, allowDiscord }, events] = await Promise.all([followSettings(user.id), followInbox(user.id)]);
  const unread = events.filter(e => !e.read).map(e => e.key);
  return (
    <div className="grid items-start gap-5 [overflow-wrap:anywhere] lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]" data-following>
      <header className="col-span-full flex flex-wrap items-center justify-between gap-x-4">
        <div>
          <h1 className="font-display text-3xl font-semibold">Following</h1>
          <p className="mt-1 text-sm text-muted">Your private league updates{unread.length > 0 && ` · ${unread.length} unread`}</p>
        </div>
        <div className="flex flex-wrap gap-x-5">
          {rules.length > 0 && <a href="#settings" className={jump}>
            My follows ({rules.length})
          </a>}
          <Link href="/me" className={link}>My account <LinkArrow /></Link>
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
          <Card id="updates" tabIndex={-1} className="min-w-0 scroll-mt-24 focus-visible:outline-accent">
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
            {events.length ? <ul>
              {events.map(item => (
                <li key={item.key} data-follow-event={item.category} data-read={item.read}
                  className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 border-t border-line-soft px-4 py-3">
                  <div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
                      {!item.read && <Badge tone="accent">New</Badge>}{followLabels[item.category]}
                      <LocalTime ts={item.at} variant="full" initial={formatLeagueMatchTime(new Date(item.at), "full")} />
                    </div>
                    {item.followedPlayers.length > 0 && (
                      <p className="mt-1 text-sm font-medium">{item.followedPlayers.join(", ")}</p>
                    )}
                  </div>
                  <div className="col-span-full sm:col-span-1 sm:col-start-1">
                    <Link href={item.href} className={link}>{item.title} <LinkArrow /></Link>
                    {item.outcome === "closed" && <p className="text-xs text-accent">Discord couldn’t deliver this DM. Check server privacy settings.</p>}
                    {item.outcome === "failed" && <p className="text-xs text-accent">Discord delivery unconfirmed.</p>}
                  </div>
                  {!item.read && (
                    <div className="col-start-2 row-start-1 sm:row-span-2 sm:row-start-1">
                      <InboxAction keys={[item.key]} />
                    </div>
                  )}
                </li>
              ))}
            </ul> : <p className="px-4 pb-5 text-sm text-muted">No updates yet. Alerts start when you save a follow or change its settings.</p>}
          </Card>
          <Card id="settings" tabIndex={-1} className="min-w-0 scroll-mt-24 focus-visible:outline-accent">
            <div className="flex flex-wrap items-center justify-between gap-x-3 p-4">
              <h2 className="flex min-h-11 items-center text-lg font-semibold">My follows · {rules.length}/50</h2>
              <a href="#updates" className={jump}>Back to updates</a>
              {rules.some(r => r.discord) && <InboxAction />}
            </div>
            {rules.map(r => (
              <div key={r.id} className="flex flex-wrap items-start justify-between gap-3 border-t border-line-soft px-4 py-3">
                <div className="min-w-0 flex-1 basis-32">
                  <p className="text-xs capitalize text-muted">{r.kind} · {r.discord ? "Website + Discord" : "Website only"}</p>
                  <Link className={link} href={followHref(r)}>{r.label} <LinkArrow /></Link>
                  <p className="text-xs text-muted">{r.categories.map(c => followLabels[c]).join(" · ")}</p>
                </div>
                <FollowControl kind={r.kind} subjectId={r.subjectId} label={r.label} initial={r} allowDiscord={allowDiscord} />
              </div>
            ))}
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
