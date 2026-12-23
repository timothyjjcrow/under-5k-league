import Link from "@/components/app-link";
import { buttonClasses } from "@/components/ui";
import { careerPath, careerProfilePath, type ProfileCareerScope } from "@/lib/career-links";
import { rivalPath } from "@/lib/rivalries";
import { wrappedPath } from "@/lib/wrapped";

/** Use the same scope next to the player name and at the career section.
 * No season in the URL means career totals and the latest playable story. */
export function ProfileCareerLinks({ playerId, scope, compact = false }: {
  playerId: string; scope: ProfileCareerScope; compact?: boolean;
}) {
  const { played, selected } = scope;
  const season = selected?.seasonId;
  const style = "min-h-11 min-w-0 grow px-2 text-center [text-shadow:none] sm:grow-0";
  return (
    <nav data-profile-stats={compact ? "shortcuts" : "career"} aria-label={compact ? "Player stats and stories" : "Career details"}
      className="col-span-full min-w-0 space-y-1.5 [overflow-wrap:anywhere]">
      {selected && <p className="text-xs text-muted">
        {selected.seasonName}{!played && " · No imported games"}
      </p>}
      <div className="flex flex-wrap items-center gap-1.5">
        <Link href={careerPath(playerId, season)} className={buttonClasses("secondary", "sm", style)}>
          {compact ? "Player card" : selected ? "Season stats & card" : "Career stats & player card"}
        </Link>
        {played ? <>
          <Link href={rivalPath(playerId, season)} className={buttonClasses("secondary", "sm", style)}>
            {compact ? "Rivals" : "Teammates and rivals"}
          </Link>
          <Link href={season ? wrappedPath(playerId, season) : careerProfilePath(playerId) + "/wrapped"}
            className={buttonClasses("accent", "sm", style)}>
            {compact ? "Wrapped" : "Season Wrapped"}
          </Link>
        </> : selected && (
          <Link href={careerProfilePath(playerId)} className={buttonClasses("secondary", "sm", style)}>All seasons</Link>
        )}
      </div>
    </nav>
  );
}
