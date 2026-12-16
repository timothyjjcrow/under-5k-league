import Link from "@/components/app-link";
import { FollowControl } from "@/components/follow-control";
import { Card, textLink } from "@/components/ui";
import { followInbox, followSettings } from "@/lib/follow-service";
import type { FollowTarget } from "@/lib/follow-types";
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

export async function FollowingStrip({ userId }: { userId: string }) {
  const { rules } = await followSettings(userId);
  if (!rules.length) return null;
  const items = await followInbox(userId);
  const unread = items.filter(item => !item.read);
  return (
    <Card className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2 text-sm" data-follow-strip>
      <Link href="/me/following" className={textLink("inline-flex min-h-11 items-center font-medium")}>
        Following · {unread.length ? unread.length + " unread" : rules.length + " saved"}
      </Link>
      {unread.length > 0 && <Link href={unread[0].href}
        className="min-w-0 flex-1 basis-52 py-2 [overflow-wrap:anywhere] hover:underline">
        {unread[0].title} →
      </Link>}
    </Card>
  );
}
