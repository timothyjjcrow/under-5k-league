import type { ReactNode } from "react";
import Link from "@/components/app-link";
import { cn } from "@/lib/utils";
import { getSessionUser } from "@/lib/auth";
import { getPublicLeagueContent } from "@/lib/public-navigation";
import { getActiveSeason } from "@/lib/season";
import { seasonStatsListed } from "@/lib/site-nav";
import { LinkArrow, textLink } from "@/components/ui";

export type StatsSection = "leaders" | "meta" | "records" | "compare";

const icons: Record<StatsSection, string> = {
  leaders: "M3 20V10h6v10m0 0V4h6v16m0 0v-7h6v7M2 20h20",
  meta: "M12 2 3 6v6c0 5 5 8 9 10 4-2 9-5 9-10V6ZM12 7v9m-4-6 4 3 4-3",
  records: "M6 3h12v5q0 7-6 7T6 8ZM6 6H2q0 6 5 6m11-6h4q0 6-5 6m-5 3v5m-5 1h10",
  compare: "M3 7h17m-4-4 4 4-4 4M21 17H4m4-4-4 4 4 4",
};

/**
 * Compact cross-navigation for the league's four public statistics views.
 * All four fill from imported games, so before the league's first game the
 * bar is left out: it only linked one empty page to three more. Leaders and
 * Hero meta open on the active season, so they wait for it to reach the
 * regular season, by the menus' own rule (seasonStatsListed in
 * src/lib/site-nav.ts). Two exceptions: a selected past season (`seasonId`)
 * has boards to show, and the page being viewed always keeps its tab.
 * `season` is the page's season picker: it shares the tabs' row from `lg` and
 * sits right under them below, instead of a bar of its own.
 */
export async function StatsNav({
  active,
  seasonId,
  season: seasonPicker,
}: {
  active: StatsSection;
  /** Keep a selected season when moving between the season-scoped boards. */
  seasonId?: string;
  /** The page's <SeasonSwitcher inline>; it may render nothing. */
  season?: ReactNode;
}) {
  const [{ hasGames }, season] = await Promise.all([
    getPublicLeagueContent(null),
    getActiveSeason(),
  ]);
  if (!hasGames) return seasonPicker ?? null;
  const seasonBoards =
    seasonId !== undefined ||
    seasonStatsListed({ phase: season?.status ?? null, hasGames });
  const query = seasonId
    ? `?${new URLSearchParams({ season: seasonId }).toString()}`
    : "";
  const items = (
    [
      { key: "leaders", href: `/leaders${query}`, label: "Leaders", seasonBoard: true },
      { key: "meta", href: `/meta${query}`, label: "Hero meta", seasonBoard: true },
      { key: "records", href: `/records${query}`, label: "Record book", seasonBoard: false },
      { key: "compare", href: "/players/compare", label: "Compare players", seasonBoard: false },
    ] satisfies { key: StatsSection; href: string; label: string; seasonBoard: boolean }[]
  ).filter((item) => !item.seasonBoard || seasonBoards || item.key === active);

  return (
    <div className="mb-6 flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between lg:gap-4">
    <nav aria-label="Statistics" className="min-w-0 lg:shrink-0">
      {/* One row at every width: on a phone the four tabs share it and a
          long label ("Compare players") takes two short lines, where a 2x2
          grid spent a second 44px row on the same four links. */}
      <div className="grid auto-cols-fr grid-flow-col gap-1 rounded-xl border border-line bg-surface p-1 sm:flex sm:flex-wrap">
        {items.map((item) => (
          <Link
            key={item.key}
            href={item.href}
            aria-current={item.key === active ? "page" : undefined}
            className={cn(
              "inline-flex min-h-11 min-w-0 flex-1 items-center justify-center gap-2 rounded-lg px-1 py-1 text-center text-[13px] font-medium leading-tight transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60 max-[355px]:text-xs sm:min-h-10 sm:flex-none sm:px-3 sm:py-2 sm:text-sm",
              item.key === active
                ? "bg-accent/10 text-accent ring-1 ring-inset ring-accent/50"
                : "text-muted hover:bg-surface-2/70 hover:text-fg",
            )}
          >
            <svg aria-hidden="true" viewBox="0 0 24 24" className="hidden size-4 sm:block" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8">
              <path d={icons[item.key]} />
            </svg>
            {item.label}
          </Link>
        ))}
      </div>
    </nav>
    {seasonPicker}
    </div>
  );
}

type StatsDataNoticeProps = Parameters<typeof StatsDataNoticeBody>[0];

/**
 * The repair steps (remove, re-import, update the hero catalogue) are admin
 * work, so admins get them at the top of the page, with a link to the
 * data-quality page. Players get one line at the foot (StatsDataFootnote):
 * nothing in it is theirs to act on. Pages render both, each for its reader.
 */
export async function StatsDataNotice(
  props: Omit<StatsDataNoticeProps, "isAdmin">,
) {
  const viewer = await getSessionUser();
  return viewer?.role === "ADMIN" ? <StatsDataNoticeBody {...props} isAdmin /> : null;
}

/** The players' half of StatsDataNotice, for the foot of a page. */
export async function StatsDataFootnote(
  props: Omit<StatsDataNoticeProps, "isAdmin">,
) {
  const viewer = await getSessionUser();
  return viewer?.role === "ADMIN" ? null : <StatsDataNoticeBody {...props} />;
}

export function StatsDataNoticeBody({
  isAdmin = false,
  invalidLines,
  malformedGames,
  unusableGames = 0,
  unknownHeroLines = 0,
  unmappedLines = 0,
  invalidGameMetrics = 0,
}: {
  isAdmin?: boolean;
  invalidLines: number;
  malformedGames: number;
  /** Valid JSON that is empty, partial, or violates 5v5 uniqueness. */
  unusableGames?: number;
  /** Complete lines whose hero is absent from the bundled Dota catalog. */
  unknownHeroLines?: number;
  /** Structurally valid lines that are not linked to a league user. */
  unmappedLines?: number;
  /** Games with an unsafe duration or kill score in stored columns. */
  invalidGameMetrics?: number;
}) {
  if (
    invalidLines === 0 &&
    malformedGames === 0 &&
    unusableGames === 0 &&
    unknownHeroLines === 0 &&
    unmappedLines === 0 &&
    invalidGameMetrics === 0
  )
    return null;
  if (!isAdmin) {
    return (
      <p className="text-xs text-muted">
        {/* Nothing re-checks these on its own: they stay out of the stats
            until an admin repairs or re-imports them, so the copy must not
            promise a delay that clears itself. */}
        Some imported games are incomplete, so a few stats are missing until
        an admin fixes them.
      </p>
    );
  }
  const details = [
    malformedGames > 0
      ? `${malformedGames} game${malformedGames === 1 ? " has" : "s have"} unreadable player data`
      : null,
    invalidLines > 0
      ? `${invalidLines} invalid player line${invalidLines === 1 ? "" : "s"}`
      : null,
    unusableGames > 0
      ? `${unusableGames} incomplete or duplicated 5v5 box score${unusableGames === 1 ? "" : "s"}`
      : null,
    unknownHeroLines > 0
      ? `${unknownHeroLines} player line${unknownHeroLines === 1 ? " uses" : "s use"} an unknown hero id`
      : null,
    unmappedLines > 0
      ? `${unmappedLines} player line${unmappedLines === 1 ? " is" : "s are"} not linked to a league account`
      : null,
    invalidGameMetrics > 0
      ? `${invalidGameMetrics} game${invalidGameMetrics === 1 ? " has" : "s have"} an unsafe duration or kill score`
      : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const hasReimportableIssue =
    invalidLines > 0 ||
    malformedGames > 0 ||
    unusableGames > 0 ||
    unmappedLines > 0 ||
    invalidGameMetrics > 0;
  return (
    <div className="mb-6 rounded-xl border border-accent/35 bg-accent/10 px-4 py-3 text-sm text-fg">
      <p className="font-medium">Some stored game data needs attention.</p>
      <p className="mt-0.5 text-xs text-muted">
        Valid results are still shown. {details}.{" "}
        {hasReimportableIssue
          ? "Administrators should inspect the affected match, remove the bad import, and import that game again. "
          : ""}
        {unknownHeroLines > 0
          ? "Unknown hero IDs require an update to the bundled hero catalogue. "
          : ""}
        <Link href="/admin/data-quality" className={textLink("text-xs")}>
          Open data quality <LinkArrow />
        </Link>
      </p>
      <p className="mt-1 text-xs text-muted">Only admins see these details.</p>
    </div>
  );
}
