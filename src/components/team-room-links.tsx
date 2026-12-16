import Link from "@/components/app-link";
import { textLink } from "@/components/ui";
import { roomPath } from "@/lib/team-room";
import { roomLinks } from "@/lib/team-room-service";

// Restrict fixture links to the sides playing. Coaches can have several
// rooms, including on the account page where there is no team filter.
export async function TeamRoomLinks({
  userId, seasonId, teamIds, scope,
}: {
  userId: string | undefined;
  seasonId: string;
  teamIds?: readonly string[];
  scope?: `match-${string}` | `scrim-${string}`;
}) {
  if (!userId) return null;
  const rooms = (await roomLinks(userId, seasonId)).filter(
    (team) => !teamIds || teamIds.includes(team.id),
  );
  return rooms.map((team) => (
    <Link
      key={team.id}
      data-room-link={team.id}
      href={roomPath(team.id, scope)}
      className={textLink("inline-flex min-h-11 max-w-full items-center gap-1.5 text-sm")}
    >
      <svg aria-hidden width="14" height="14" viewBox="0 0 24 24" fill="none"
        stroke="currentColor" strokeWidth="2" className="shrink-0">
        <rect x="4" y="10" width="16" height="12" rx="2" />
        <path d="M7 10V7a5 5 0 0 1 10 0v3M12 14v4" />
      </svg>
      <span className="[overflow-wrap:anywhere]">
        <span className="sr-only">Private </span>Team room
        <span className={rooms.length === 1 ? "sr-only" : undefined}> · {team.name}</span>
      </span>
    </Link>
  ));
}
