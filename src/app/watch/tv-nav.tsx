import type { ReactNode } from "react";
import Link from "@/components/app-link";
import { PageTabs } from "@/components/page-tabs";
import { buttonClasses, textLink } from "@/components/ui";

export const tvField = "block min-h-11 max-w-full rounded-lg border border-line bg-bg px-3 text-base sm:text-sm";
export const upcomingPath = "/watch?tab=upcoming";

export const replaysPath = "/watch/archive";
export const clipsPath = "/watch/archive?type=clips";

/** Everywhere to watch: five tabs, and one door to the streaming pages. */
export function TvNav({ current, select, replays = replaysPath, clips = clipsPath, children }: {
  current: string;
  /** The guide holds both of its lists, so switching is local. */
  select?: (upcoming: boolean) => void;
  /** Replays and Clips keep the team or series someone was looking at. */
  replays?: string;
  clips?: string;
  children?: ReactNode;
}) {
  return (
    <PageTabs label="TV guide" active={current} fit className="mb-4"
      onSelect={select && (href => {
        if (href !== "/watch" && href !== upcomingPath) return false;
        select(href === upcomingPath);
        return true;
      })}
      tabs={[["/watch", "Live"], [upcomingPath, "Upcoming"], [replaysPath, "Replays", replays], [clipsPath, "Clips", clips], ["/watch/casters", "Casters"]]
        .map(([key, label, href = key]) => ({ key, href, label }))}>
      <div className="flex flex-wrap items-center gap-2">
        {children}
        <Link href="/watch/studio"
          className={buttonClasses("secondary", "sm", "min-h-11 gap-2 border-accent/40 bg-accent/10 text-accent hover:bg-accent/20 sm:min-h-10")}>
          <svg width="17" height="17" fill="none" stroke="currentColor" strokeWidth="1.9" viewBox="0 0 24 24" aria-hidden>
            <rect x="9" y="2" width="6" height="13" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v4M8 22h8" />
          </svg>
          Stream a match
        </Link>
      </div>
    </PageTabs>
  );
}

/** Everything for a streamer: going live, and the graphics to put in OBS. */
export function StreamNav({ current, match }: { current: "live" | "graphics"; match?: string }) {
  return (
    <PageTabs label="Stream a match" active={current} className="mb-4"
      tabs={[
        { key: "live", href: "/watch/studio", label: "Go live" },
        { key: "graphics", href: "/overlay" + (match ? "?match=" + encodeURIComponent(match) : ""), label: "OBS graphics" },
      ]}>
      <Link href="/watch" className={textLink("inline-flex min-h-11 items-center self-start text-sm")}>← Back to TV</Link>
    </PageTabs>
  );
}
