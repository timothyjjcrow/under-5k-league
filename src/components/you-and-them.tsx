import Link from "@/components/app-link";
import { LinkArrow, textLink } from "@/components/ui";
import { comparePath, rivalPath, type sharedRecord } from "@/lib/rivalries";

type Shared = NonNullable<ReturnType<typeof sharedRecord>>;

/** One line on another player's profile: the viewer's own league games with
 * and against them, linking to every meeting and to the comparison. */
export function YouAndThem({
  viewerId,
  player,
  record,
}: {
  viewerId: string;
  player: { id: string; name: string };
  record: Shared;
}) {
  const sides = [
    { label: "Together", ...record.with },
    { label: "Against each other, you", ...record.against },
  ].filter((side) => side.wins + side.losses > 0);
  const link = textLink("inline-flex min-h-11 items-center gap-1");
  return (
    <section
      aria-label={`You and ${player.name}`}
      className="mt-3 flex min-w-0 flex-wrap items-center gap-x-5 rounded-[var(--radius)] border border-info/30 bg-info/5 px-4 text-sm sm:px-5"
    >
      <h2 className="min-w-0 py-2 font-semibold [overflow-wrap:anywhere]">You and {player.name}</h2>
      {sides.map((side) => (
        <span key={side.label} className="text-muted">
          {side.label} <b className="tabular-nums text-fg">{side.wins}W {side.losses}L</b>
        </span>
      ))}
      <span className="flex flex-wrap gap-x-5 sm:ml-auto">
        <Link href={rivalPath(viewerId, null, player.id)} className={link}>
          Every game <LinkArrow />
        </Link>
        <Link href={comparePath(viewerId, player.id)} className={link}>
          Compare <LinkArrow />
        </Link>
      </span>
    </section>
  );
}
