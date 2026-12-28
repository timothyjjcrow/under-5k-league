import { DeviceFollow, FollowControl } from "@/components/follow-control";
import { followSettings } from "@/lib/follow-service";
import type { FollowTarget } from "@/lib/follow-types";

/**
 * The Follow button for one team, player or caster page. `ownerId` is a
 * channel owner's user id: what a signed-out browser remembers.
 */
export async function FollowLink({ userId, kind, subjectId, label, ownerId }: FollowTarget & {
  userId?: string; label: string; ownerId?: string;
}) {
  if (!userId) {
    return <DeviceFollow kind={kind === "team" ? "teams" : kind === "player" ? "players" : "channels"}
      id={ownerId ?? subjectId} label={label} />;
  }
  const { rules, allowDiscord } = await followSettings(userId);
  const rule = rules.find(r => r.kind === kind && r.subjectId === subjectId);
  return (
    <FollowControl viewerId={userId} kind={kind} label={label} subjectId={subjectId} initial={rule ?? null} allowDiscord={allowDiscord} />
  );
}
