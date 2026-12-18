import Link from "@/components/app-link";
import { FollowControl } from "@/components/follow-control";
import { textLink } from "@/components/ui";
import { followSettings } from "@/lib/follow-service";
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
