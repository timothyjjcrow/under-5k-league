import Link from "@/components/app-link";
import { FollowControl } from "@/components/follow-control";
import { FollowingMenu } from "@/components/following-menu";
import { LocalTime } from "@/components/local-time";
import { Avatar, LinkArrow, TeamCrest, textLink } from "@/components/ui";
import { followInbox, followSettings } from "@/lib/follow-service";
import { followHref, type FollowTarget } from "@/lib/follow-types";
import { formatLeagueMatchTime } from "@/lib/match-time";
import { signInHref } from "@/lib/sign-in";

export async function FollowLink({ userId, kind, subjectId, label }: FollowTarget & {
  userId?: string; label: string;
}) {
  if (!userId) {
    const path = kind === "team" ? "/teams/" + subjectId : kind === "player" ? "/players/" + subjectId
      : "/watch?channel=" + encodeURIComponent(label);
    return <Link href={signInHref(path)} className={textLink("inline-flex min-h-11 items-center text-sm")}>
      Sign in to follow
    </Link>;
  }
  const { rules, allowDiscord } = await followSettings(userId);
  const rule = rules.find(r => r.kind === kind && r.subjectId === subjectId);
  return (
    <FollowControl viewerId={userId} kind={kind} label={label} subjectId={subjectId} initial={rule ?? null} allowDiscord={allowDiscord} />
  );
}

const shortcut = textLink("my-0 inline-flex min-h-11 items-center gap-1 text-xs font-medium");
const row = "league-menu-item flex min-h-11 items-center gap-3 rounded-lg px-2 py-2";

export async function FollowingPreview({ userId }: { userId: string }) {
  const { rules } = await followSettings(userId);
  if (!rules.length) return null;
  const items = await followInbox(userId);
  const unread = items.filter(item => !item.read);
  // A new alert must still be reachable if a newer one was marked read.
  const preview = (unread.length ? unread : items).slice(0, 3);
  return (
    <FollowingMenu userId={userId} unread={unread.length}>
      <div className="flex flex-wrap items-center justify-between gap-x-2 px-2">
        <div className="flex items-center gap-2">
          <span className="font-display text-xl font-semibold">Following</span>
          {unread.length > 0 && <span className="text-xs font-medium text-accent">{unread.length} unread</span>}
        </div>
        <Link href="/me/following" className={shortcut}>All updates <LinkArrow /></Link>
      </div>
      {preview.length ? (
        <ul>
          {preview.map(item => (
            <li key={item.key}>
              <Link href={item.href} className={row}>
                {!item.read && (
                  <span className="size-1.5 shrink-0 rounded-full bg-accent">
                    <span className="sr-only">Unread</span>
                  </span>
                )}
                <span className="min-w-0">
                  <span className="line-clamp-2 font-medium">{item.title}</span>
                  <span className="mt-0.5 flex items-center gap-2 text-xs text-muted">
                    {item.followedPlayers.length > 0 && (
                      <span className="truncate text-info">{item.followedPlayers.join(", ")}</span>
                    )}
                    <LocalTime ts={item.at} variant="short" initial={formatLeagueMatchTime(new Date(item.at), "short")}
                      className="shrink-0" />
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="px-2 py-2 text-sm text-muted">No recent updates.</p>
      )}
      <div className="mt-2 flex items-center justify-between gap-2 border-t border-line px-2">
        <span className="font-semibold">My follows <span className="ml-1 text-xs text-muted">{rules.length}</span></span>
        <Link href="/me/following#settings" className={shortcut}>
          {rules.length > 4 ? "Manage all" : "Manage"} <LinkArrow />
        </Link>
      </div>
      <ul>
        {rules.slice(0, 4).map(rule => (
          <li key={rule.id}>
            <Link href={followHref(rule)} className={row}>
              {rule.kind === "team" ? (
                <TeamCrest name={rule.label} seed={rule.subjectId} size={28} className="rounded-lg" />
              ) : (
                <span aria-hidden><Avatar name={rule.label} size={28} className="bg-surface-3 text-fg" /></span>
              )}
              <span className="min-w-0 flex-1 truncate font-medium">{rule.label}</span>
              <span className="text-xs capitalize text-muted">{rule.kind === "streamer" ? "Channel" : rule.kind}</span>
            </Link>
          </li>
        ))}
      </ul>
    </FollowingMenu>
  );
}
