import Link from "@/components/app-link";
import { cn } from "@/lib/utils";

export type StatsGames = "league" | "inhouse";

/**
 * League games or inhouse games, on the Stats pages that have both. Each side
 * is its own address (`?games=inhouse`), and the two are never added together.
 */
export function StatsGamesSwitch({ path, games }: { path: string; games: StatsGames }) {
  return (
    <nav aria-label="Games counted" className="flex w-fit shrink-0 rounded-lg border border-line bg-surface-2/50 p-0.5">
      {([["league", "League", path], ["inhouse", "Inhouse", `${path}?games=inhouse`]] as const).map(([key, label, href]) => (
        <Link
          key={key}
          href={href}
          aria-current={key === games ? "page" : undefined}
          className={cn(
            "inline-flex min-h-11 items-center rounded-md px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60 sm:min-h-9",
            key === games ? "bg-accent/15 text-accent" : "text-muted hover:text-fg",
          )}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}
