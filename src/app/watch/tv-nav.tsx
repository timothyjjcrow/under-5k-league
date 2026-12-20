import Link from "@/components/app-link";
import { buttonClasses, textLink } from "@/components/ui";

export const tvField = "block min-h-11 max-w-full rounded-lg border border-line bg-bg px-3 text-base sm:text-sm";
export const upcomingPath = "/watch?tab=upcoming";

export function TvNav({ current, select }: { current: string; select?: (upcoming: boolean) => void }) {
  const studio = current === "/watch/studio";
  const selected = current === "/watch/casters" ? "/watch" : current === "/highlights" ? "/watch/archive" : current;
  return (
    <nav aria-label="TV guide" className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-line-soft">
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 sm:gap-x-7">
        {[["/watch", "Live"], [upcomingPath, "Upcoming"], ["/watch/archive", "Replays"]].map(([href, name]) =>
          <Link key={href} href={href} aria-current={selected === href ? "page" : undefined}
            onNavigate={select && href !== "/watch/archive" ? event => {
              event.preventDefault();
              select(href === upcomingPath);
            } : undefined}
            className="inline-flex min-h-12 items-center border-b-2 border-transparent px-0.5 text-sm font-semibold text-muted hover:text-fg aria-[current=page]:border-accent aria-[current=page]:text-accent sm:text-base">
            {name}
          </Link>)}
      </div>
      <div className="mb-2 flex flex-wrap items-center gap-x-4">
        {(studio || current === "/watch" || current === upcomingPath) && (
          <Link href="/overlay" className={textLink("inline-flex min-h-11 items-center text-sm font-semibold")}>
            OBS graphics
          </Link>
        )}
        <Link href={studio ? "/watch" : "/watch/studio"}
          className={buttonClasses("secondary", "sm", "min-h-11 gap-2 border-accent/40 bg-accent/10 text-accent hover:bg-accent/20 sm:min-h-10")}>
          {studio ? "← Back to TV" : <>
            <svg width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.9" viewBox="0 0 24 24" aria-hidden>
              <rect x="9" y="2" width="6" height="13" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v4M8 22h8" />
            </svg>
            Stream or cast
          </>}
        </Link>
      </div>
    </nav>
  );
}
