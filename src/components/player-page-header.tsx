import type { ReactNode } from "react";
import Link from "@/components/app-link";
import { LandscapeHeader } from "@/components/landscape/landscape-header";
import { PageTabs } from "@/components/page-tabs";
import { buttonClasses } from "@/components/ui";
import { playerTabs, type PlayerTab } from "@/lib/career-links";
import { wrappedPath } from "@/lib/wrapped";

/** One player's pages as one bar. The chosen season stays on every tab, so
 * moving from Games to Career never changes what is being read. */
export function PlayerTabs({ playerId, active, seasonId }: {
  playerId: string; active: PlayerTab; seasonId?: string | null;
}) {
  return <PageTabs label="Player pages" active={active} tabs={playerTabs(playerId, seasonId)} />;
}

/** The short header Games, Heroes & pubs, Career and Rivals share: the name
 * and what the tab shows, plus the Wrapped story on Career. Overview keeps the
 * full one. `tabs` is off for a player with no league games, who has only
 * the overview and a team history. */
export function PlayerPageHeader({ player, active, subtitle, seasonId, story, tabs = true, children }: {
  player: { id: string; name: string };
  active: PlayerTab;
  subtitle: string;
  seasonId?: string | null;
  /** The season whose story the Wrapped button opens. */
  story?: { id: string; name: string } | null;
  tabs?: boolean;
  children?: ReactNode;
}) {
  return (
    <>
      <LandscapeHeader scene="grove" detail title={player.name} subtitle={subtitle}
        action={story || children ? (
          <div className="flex flex-wrap items-start gap-2 [&_button]:min-h-11">
            {children}
            {story && (
              <Link href={wrappedPath(player.id, story.id)} data-wrapped-entry=""
                aria-label={"Season Wrapped, " + story.name} className={buttonClasses("accent", "sm", "min-h-11")}>
                Wrapped
              </Link>
            )}
          </div>
        ) : undefined} />
      {tabs && <PlayerTabs playerId={player.id} active={active} seasonId={seasonId} />}
    </>
  );
}
