import { AdminJump } from "@/components/admin/admin-jump";
import { loadAdminContext } from "./admin-context";
import { ADMIN_PHASE_LABEL } from "@/lib/season-copy";
import { redirect } from "next/navigation";
import Link from "@/components/app-link";
import { EmptyState, PageTitle, buttonClasses } from "@/components/ui";
import { SectionHashReveal } from "@/components/section-nav";
import { cn } from "@/lib/utils";
import {
  ADMIN_SECTION_TAB,
  ADMIN_TABS,
  adminTab,
  type AdminTabId,
} from "@/lib/admin-tabs";

/**
 * What an admin route renders for a viewer who may not see it: the sign-in
 * page (back to `path` afterwards) for nobody, and an access notice for a
 * signed-in non-admin. Every admin tab calls it before reading anything.
 */
export function AdminGateScreen({
  gate,
  path,
}: {
  gate: "anonymous" | "denied";
  path: string;
}) {
  // `path` is one of the fixed admin routes, so it needs no escaping.
  if (gate === "anonymous") redirect(`/login?next=${path}`);
  return (
    <div className="space-y-8">
      <PageTitle
        title="Admin access required"
        subtitle="This area is limited to league administrators."
      />
      <EmptyState
        title="You do not have administrator access"
        description="Your account is signed in, but it is not on the administrator allowlist. Ask a league administrator if you believe this is a mistake."
        action={
          <Link href="/" className={buttonClasses("secondary")}>
            Return to league home
          </Link>
        }
      />
    </div>
  );
}

/**
 * The admin's tabs, in one fixed order on every admin page. Each shows how
 * many to-dos it holds (from Overview's list), so the work is visible from
 * any tab. Wraps onto a second row on a phone rather than hiding tabs off
 * the edge, and pins under the site header from desktop width.
 */
export function AdminTabs({
  active,
  counts = {},
}: {
  active: AdminTabId;
  counts?: Partial<Record<AdminTabId, number>>;
}) {
  return (
    <nav
      aria-label="Admin sections"
      className="min-w-0 border-b border-line-soft pb-2 lg:order-first lg:flex-1 lg:border-none lg:pb-0"
    >
      <ul className="grid grid-cols-4 gap-1 sm:flex sm:flex-wrap lg:flex-nowrap lg:gap-0 xl:gap-1">
        {ADMIN_TABS.map((tab) => {
          const current = tab.id === active;
          const count = counts[tab.id] ?? 0;
          return (
            <li
              key={tab.id}
              className={tab.id === "discord" ? "col-span-2" : undefined}
            >
              <Link
                href={tab.path}
                aria-current={current ? "page" : undefined}
                className={cn(
                  "inline-flex min-h-11 w-full items-center justify-center gap-1 rounded-lg border text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 max-sm:flex-wrap max-sm:content-center max-sm:gap-y-0 max-sm:leading-5 sm:px-2 sm:text-sm lg:min-h-10 lg:whitespace-nowrap xl:px-3",
                  current
                    ? "border-accent/60 bg-accent/10 text-fg"
                    : "border-transparent text-muted hover:bg-surface-2 hover:text-fg",
                )}
              >
                {tab.label}
                {count > 0 ? (
                  <>
                    <span
                      aria-hidden="true"
                      className="min-w-5 rounded-full bg-accent/20 px-1.5 text-center text-xs font-semibold leading-5 text-accent tabular-nums"
                    >
                      {count}
                    </span>
                    {/* The bar's flex gap reads as a space, so the
                        link's name is "People (1 to do)". */}
                    <span className="sr-only">{`(${count} to do)`}</span>
                  </>
                ) : null}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** The anchors of the cards a tab renders (ADMIN_SECTION_TAB). */
function tabAnchors(tab: AdminTabId): string[] {
  return Object.entries(ADMIN_SECTION_TAB)
    .filter(([, owner]) => owner === tab)
    .map(([id]) => id);
}

/**
 * One admin tab: the page title, the tab bar and the tab's cards, 20px
 * apart. A link to one of the tab's cards opens and scrolls to it, folded or
 * not, the way the one-page admin's jump bar did; inside a card only its
 * folded AdminSection opens (`openNested="marked"`), never a danger fold or
 * an edit form.
 */
export async function AdminFrame({
  tab,
  counts,
  sections,
  children,
}: {
  tab: AdminTabId;
  counts: Partial<Record<AdminTabId, number>>;
  sections: ReadonlyMap<string, string>;
  children: React.ReactNode;
}) {
  const ctx = await loadAdminContext();
  const season = ctx.gate === "admin" ? ctx.season : null;
  const groups = [adminTab(tab), ...ADMIN_TABS.filter((t) => t.id !== tab)]
    .map((t) => ({
      label: t.id === tab ? `On this page · ${t.label}` : t.label,
      current: t.id === tab,
      options: tabAnchors(t.id).flatMap((id) => {
        const title = sections.get(id);
        return title ? [{ id, title }] : [];
      }),
    }))
    .filter((g) => g.options.length > 0);
  return (
    <div className="space-y-4">
      <div className="mb-1 flex flex-wrap items-center gap-x-3 gap-y-1">
        <h1 className="font-display text-3xl font-semibold sm:text-4xl">
          Admin
        </h1>
        {season && (
          <>
            <span className="rounded-md border border-accent/30 bg-accent/10 px-2 py-1 text-xs font-semibold text-accent">
              {ADMIN_PHASE_LABEL[season.status]}
            </span>
            <span className="min-w-0 text-sm font-medium text-muted [overflow-wrap:anywhere]">
              {season.name}
            </span>
          </>
        )}
        <p className="sr-only text-sm text-muted sm:not-sr-only sm:w-full">
          {adminTab(tab).subtitle}
        </p>
      </div>
      <div className="contents lg:sticky lg:top-16 lg:z-20 lg:flex lg:min-h-[3.125rem] lg:items-center lg:gap-2 lg:border-b lg:border-line-soft lg:bg-bg/95 lg:backdrop-blur">
        <div className="sticky top-16 z-20 flex min-h-14 items-center gap-2 bg-bg/95 backdrop-blur lg:static lg:min-h-0 lg:shrink-0 lg:bg-transparent">
          <span className="whitespace-nowrap text-sm font-semibold text-fg lg:hidden">
            {adminTab(tab).label}
          </span>
          <AdminJump groups={groups} />
        </div>
        <AdminTabs active={tab} counts={counts} />
      </div>
      <SectionHashReveal ids={tabAnchors(tab)} openNested="marked" />
      <section aria-labelledby="admin-tab-heading" className="space-y-5 max-lg:pt-4">
        <h2 id="admin-tab-heading" className="sr-only">
          {adminTab(tab).label} tools
        </h2>
        {children}
      </section>
    </div>
  );
}
