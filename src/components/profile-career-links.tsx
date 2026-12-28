import Link from "@/components/app-link";
import { buttonClasses } from "@/components/ui";
import { careerPath, careerProfilePath, type ProfileCareerScope } from "@/lib/career-links";
import { wrappedPath } from "@/lib/wrapped";

/** Under the player's name: the season being read and its Wrapped story.
 * Career and Rivals are tabs once they have league games; a player with
 * none keeps the one link to their team history here. */
export function ProfileCareerLinks({ playerId, scope }: {
  playerId: string; scope: ProfileCareerScope;
}) {
  const { played, selected } = scope;
  const season = selected?.seasonId;
  const style = "min-h-11 min-w-0 px-3 text-center [text-shadow:none]";
  return (
    <nav data-profile-stats="shortcuts" aria-label="Player stats and stories"
      className="col-span-full min-w-0 space-y-1.5 [overflow-wrap:anywhere]">
      {selected && <p className="text-xs text-muted">
        {selected.seasonName}{!played && " · No imported games"}
      </p>}
      <div className="flex flex-wrap items-center gap-1.5">
        {played ? (
          <Link href={season ? wrappedPath(playerId, season) : careerProfilePath(playerId) + "/wrapped"}
            className={buttonClasses("accent", "sm", style)}>Season Wrapped</Link>
        ) : <>
          <Link href={careerPath(playerId, season)} className={buttonClasses("secondary", "sm", style)}>Player card</Link>
          {selected && (
            <Link href={careerProfilePath(playerId)} className={buttonClasses("secondary", "sm", style)}>All seasons</Link>
          )}
        </>}
      </div>
    </nav>
  );
}
