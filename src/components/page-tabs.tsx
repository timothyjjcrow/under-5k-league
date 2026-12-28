import type { ReactNode } from "react";
import Link from "@/components/app-link";
import { cn } from "@/lib/utils";

export type PageTab = { key: string; href: string; label: string; icon?: string };

/**
 * One bar of links between pages that belong together (the statistics pages,
 * a player's pages, My account's). Each tab is a page with its own address,
 * so links and Back keep working; for views inside one card use ViewTabs.
 *
 * The tabs share one row at every width as equal tracks, and a long label
 * takes two short lines on a phone, so the bar is never a second row.
 */
export function PageTabs({
  label,
  tabs,
  active,
  children,
  fit = false,
  onSelect,
  className,
}: {
  /** The bar's accessible name ("Statistics"). */
  label: string;
  tabs: readonly PageTab[];
  active: string;
  /** Shares the row from `lg` and sits under the tabs below it. */
  children?: ReactNode;
  /**
   * Tabs on a phone are as wide as their words, not equal: for a bar whose
   * longest single word needs more than an equal share.
   */
  fit?: boolean;
  /** From a client page that already holds a tab: true means it switched itself. */
  onSelect?: (href: string) => boolean;
  className?: string;
}) {
  return (
    <div className={cn("mb-6 flex flex-col gap-2 lg:flex-row lg:items-center lg:justify-between lg:gap-4", className)}>
      <nav aria-label={label} className="min-w-0 lg:shrink-0">
        <div className={cn("gap-1 rounded-xl border border-line bg-surface p-1 sm:flex sm:w-fit sm:max-w-full sm:flex-wrap",
          fit ? "flex max-[355px]:gap-0.5" : "grid auto-cols-fr grid-flow-col")}>
          {tabs.map((tab) => (
            <Link
              key={tab.key}
              href={tab.href}
              onNavigate={onSelect && ((event) => { if (onSelect(tab.href)) event.preventDefault(); })}
              aria-current={tab.key === active ? "page" : undefined}
              className={cn(
                "inline-flex min-h-11 items-center [overflow-wrap:normal] justify-center gap-2 rounded-lg px-1 py-1 text-center text-[13px] font-medium leading-tight transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/60 max-[355px]:text-xs sm:min-h-10 sm:flex-none sm:px-3 sm:py-2 sm:text-sm",
                // Shrinks to its longest word, never through it. The narrowest
                // phones give up spacing: fonts differ by a few pixels.
                fit ? "flex-auto max-[355px]:px-0.5" : "min-w-0 flex-1",
                tab.key === active
                  ? "bg-accent/10 text-accent ring-1 ring-inset ring-accent/50"
                  : "text-muted hover:bg-surface-2/70 hover:text-fg",
              )}
            >
              {tab.icon ? (
                <svg aria-hidden="true" viewBox="0 0 24 24" className="hidden size-4 sm:block" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8">
                  <path d={tab.icon} />
                </svg>
              ) : null}
              {tab.label}
            </Link>
          ))}
        </div>
      </nav>
      {children}
    </div>
  );
}
