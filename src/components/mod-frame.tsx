import { cache } from "react";
import { redirect } from "next/navigation";
import Link from "@/components/app-link";
import { EmptyState, PageTitle, buttonClasses } from "@/components/ui";
import { getSessionUser } from "@/lib/auth";
import { SEASON_STATUS } from "@/lib/constants";
import { MOD_TABS, type ModTabId } from "@/lib/mod-tabs";
import { getActiveSeason } from "@/lib/season";
import { isStaff } from "@/lib/staff-permissions";
import { loadStaffScope } from "@/lib/staff-scope";
import { cn } from "@/lib/utils";

/**
 * What every moderator page shares: who is looking, their limits and the
 * season. An admin may open these pages too, to see what moderators see, and
 * has no limits on them. Each page checks the gate before reading anything.
 */
export const loadModContext = cache(async () => {
  const user = await getSessionUser();
  if (!user) return { gate: "anonymous" as const };
  if (!isStaff(user.role)) return { gate: "denied" as const };
  const [scope, season] = await Promise.all([loadStaffScope(user), getActiveSeason()]);
  return {
    gate: "staff" as const,
    user,
    scope,
    season,
    seasonOpen: !!season && season.status !== SEASON_STATUS.COMPLETE,
    nowMs: Date.now(),
  };
});

export function ModGateScreen({ gate, path }: { gate: "anonymous" | "denied"; path: string }) {
  // `path` is one of the fixed moderator routes, so it needs no escaping.
  if (gate === "anonymous") redirect(`/login?next=${path}`);
  return (
    <div className="space-y-8">
      <PageTitle title="Moderators only" subtitle="This area is for the league's moderators." />
      <EmptyState
        title="You aren't a moderator here"
        description="Each league site has its own moderators, added by an admin."
        action={
          <Link href="/" className={buttonClasses("secondary")}>
            Return to league home
          </Link>
        }
      />
    </div>
  );
}

/** One moderator page: the title, the tab bar and the page's cards. */
export function ModFrame({ tab, children }: { tab: ModTabId; children: React.ReactNode }) {
  return (
    <div className="space-y-4">
      <div>
        <h1 className="font-display text-3xl font-semibold sm:text-4xl">Moderator</h1>
        <p className="text-sm text-muted">{MOD_TABS.find((t) => t.id === tab)!.subtitle}</p>
      </div>
      <nav aria-label="Moderator sections" className="border-b border-line-soft pb-2">
        <ul className="grid grid-cols-2 gap-1 sm:flex sm:flex-wrap">
          {MOD_TABS.map((t) => (
            <li key={t.id}>
              <Link
                href={t.path}
                aria-current={t.id === tab ? "page" : undefined}
                className={cn(
                  "inline-flex min-h-11 w-full items-center justify-center rounded-lg border px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60",
                  t.id === tab
                    ? "border-accent/60 bg-accent/10 text-fg"
                    : "border-transparent text-muted hover:bg-surface-2 hover:text-fg",
                )}
              >
                {t.label}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      <div className="space-y-5">{children}</div>
    </div>
  );
}
