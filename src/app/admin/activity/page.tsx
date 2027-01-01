import { notFound, redirect } from "next/navigation";
import Link from "@/components/app-link";
import { AdminTabs } from "@/components/admin/admin-frame";
import { DateTimeInput } from "@/components/date-time-input";
import { LocalTime } from "@/components/local-time";
import { Card, CardBody, PageTitle, buttonClasses, textLink } from "@/components/ui";
import { adminHref } from "@/lib/admin-tabs";
import { getSessionUser } from "@/lib/auth";
import { formatLeagueMatchTime } from "@/lib/match-time";
import { prisma } from "@/lib/prisma";
import { cn } from "@/lib/utils";
import {
  activityFilters, activityHref, activityProblem, activityTitle, activityWhere, topics, type Query,
} from "./activity-query";

export const metadata = { title: "Admin activity" };

const PAGE_SIZE = 40;
const input = "block min-h-11 w-full min-w-0 rounded-lg border border-line bg-surface-2 px-2 text-base text-fg sm:text-sm";
const topicClass = "min-h-11 content-center rounded-lg border px-2 text-center text-xs font-medium sm:px-3 sm:text-sm";

export default async function ActivityPage({ searchParams }: { searchParams: Promise<Query> }) {
  const user = await getSessionUser();
  if (!user) redirect("/login?next=/admin/activity");
  if (user.role !== "ADMIN") notFound();
  const filters = activityFilters(await searchParams);
  const problem = activityProblem(filters);
  const anchor = filters.before || filters.after;
  if (filters.before && filters.after) notFound();
  // Never silently move a reader to an unrelated page after a deleted cursor.
  const cursor = anchor
    ? await prisma.adminAction.findUnique({
        where: { id: anchor },
        select: { id: true, createdAt: true },
      })
    : null;
  if (anchor && !cursor) notFound();

  // Newer pages need the closest entries above the cursor, not the newest
  // entries in the entire log. Restore descending display order afterwards.
  const direction = filters.after ? "asc" : "desc";
  const [results, seasons] = await Promise.all([
    problem ? [] : prisma.adminAction.findMany({
      where: activityWhere(filters, cursor),
      orderBy: [{ createdAt: direction }, { id: direction }],
      select: { id: true, createdAt: true, seasonId: true, actorName: true, actorRole: true, action: true, summary: true },
      take: PAGE_SIZE + 1,
    }),
    prisma.season.findMany({
      select: { id: true, name: true },
      orderBy: { createdAt: "desc" },
    }),
  ]);
  const names = new Map(seasons.map(season => [season.id, season.name]));
  const rows = results.slice(0, PAGE_SIZE);
  if (filters.after) rows.reverse();
  const more = results.length > PAGE_SIZE;
  const older = filters.after || more;
  const newer = filters.before || (filters.after && more);
  const advanced = [filters.season, filters.actor, filters.action, filters.from, filters.to].filter(Boolean).length;
  const filtered = !!(advanced || filters.q || filters.topic);
  return (
    <div className="space-y-4">
      <PageTitle
        title="Admin activity"
        subtitle="Find who changed what and when. Some actions may be missing."
      />
      <AdminTabs active="system" />
      {filters.topic === "draft" ? (
        <Link href={adminHref("adm-draft")} className={textLink("inline-flex min-h-11 items-center text-sm")}>
          ← Active season draft controls
        </Link>
      ) : null}
      <Card id="activity-filters" className="scroll-mt-28">
        <CardBody className="space-y-3 p-3 sm:p-4">
          <form key={activityHref(filters)} method="get" className="space-y-2 text-sm">
            {filters.topic ? <input type="hidden" name="topic" value={filters.topic} /> : null}
            <div className="flex gap-2">
              <input
                type="search" name="q" aria-label="Search actions, summaries or names"
                placeholder="Team, player, admin or action" defaultValue={filters.q}
                maxLength={100} className={cn(input, "flex-1")}
              />
              <button className={buttonClasses("accent", "sm", "min-h-11")} type="submit">Search</button>
            </div>
            <details open={!!advanced}>
              <summary className="min-h-11 cursor-pointer content-center font-medium text-info">
                Season, action, admin &amp; dates{advanced ? ` · ${advanced} applied` : ""}
              </summary>
              <div className="grid min-w-0 grid-cols-2 gap-3 pb-2 text-muted sm:grid-cols-3">
                <label className="col-span-2 min-w-0 space-y-1 sm:col-span-1">
                  <span>Season</span>
                  <select name="season" defaultValue={filters.season} className={input}>
                    <option value="">All seasons</option>
                    <option value="global">Season-independent</option>
                    {filters.season && filters.season !== "global" && !names.has(filters.season)
                      ? <option value={filters.season}>Former season</option> : null}
                    {seasons.map(season => <option key={season.id} value={season.id}>{season.name}</option>)}
                  </select>
                </label>
                <label className="col-span-2 min-w-0 space-y-1 sm:col-span-1">
                  <span>Action contains</span>
                  <input name="action" defaultValue={filters.action} placeholder="Pause draft" maxLength={100} className={input} />
                </label>
                <label className="col-span-2 min-w-0 space-y-1 sm:col-span-1">
                  <span>Actor name contains</span>
                  <input name="actor" defaultValue={filters.actor} maxLength={100} className={input} />
                </label>
                <div className="col-span-2 min-w-0 space-y-1 min-[420px]:col-span-1">
                  <label id="activity-from-label" htmlFor="activity-from" className="block">From (UTC)</label>
                  <DateTimeInput id="activity-from" aria-describedby="activity-from-label"
                    name="from" type="date" timeZone="UTC" defaultValue={filters.from} className={input} />
                </div>
                <div className="col-span-2 min-w-0 space-y-1 min-[420px]:col-span-1">
                  <label id="activity-to-label" htmlFor="activity-to" className="block">Through (UTC)</label>
                  <DateTimeInput id="activity-to" aria-describedby="activity-to-label"
                    name="to" type="date" timeZone="UTC" defaultValue={filters.to} className={input} />
                </div>
                <div className="col-span-2 flex items-end sm:col-span-1">
                  <button className={buttonClasses("secondary", "sm", "min-h-11")} type="submit">Filter activity</button>
                </div>
              </div>
              {problem ? <p role="alert" className="text-danger-soft">{problem}</p> : null}
            </details>
          </form>
          <nav aria-label="Activity shortcuts" className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
            {topics.map(topic => {
              const active = filters.topic === topic.id;
              return (
                <Link
                  key={topic.id} href={activityHref(filters, { topic: active ? "" : topic.id })}
                  aria-current={active ? "true" : undefined}
                  className={cn(topicClass, active
                    ? "border-accent/60 bg-accent/10 text-accent"
                    : "border-line text-muted hover:bg-surface-2 hover:text-fg")}
                >
                  {topic.label}{active ? " ×" : ""}
                </Link>
              );
            })}
          </nav>
          {filters.topic === "discord" ? (
            <p className="text-xs leading-relaxed text-muted">
              These entries show Discord settings and admin actions. Check{" "}
              <Link href={adminHref("adm-discord")} className={textLink("underline underline-offset-4")}>Discord &amp; news</Link>{" "}
              for delivery status.
            </p>
          ) : null}
        </CardBody>
      </Card>
      <div id="activity-results" className="flex scroll-mt-28 flex-wrap items-center justify-between gap-x-3">
        <h2 className="text-sm font-medium">
          {rows.length ? `${rows.length} shown · newest first` : "Recorded changes"}
        </h2>
        <div className="flex flex-wrap items-center gap-x-3 text-sm">
          {anchor ? (
            <Link href={activityHref(filters)} className={textLink("min-h-11 content-center")}>Newest matching actions</Link>
          ) : null}
          {filtered ? (
            <Link href="/admin/activity" className={textLink("min-h-11 content-center")}>Reset filters</Link>
          ) : null}
        </div>
      </div>
      {rows.length ? (
        <Card>
          <ol className="divide-y divide-line">
            {rows.map(row => (
              <li key={row.id} className="grid min-w-0 gap-x-4 gap-y-1 px-3 py-3 text-sm [overflow-wrap:anywhere] sm:grid-cols-[minmax(0,1fr)_auto] sm:px-4">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-baseline gap-x-2">
                    <strong className="text-fg">{activityTitle(row.action)}</strong>
                    <span className="text-muted">
                      by {row.actorName}
                      {row.actorRole === "MODERATOR" ? " (moderator)" : ""}
                    </span>
                  </div>
                  <p className="leading-relaxed">{row.summary}</p>
                </div>
                <div className="min-w-0 space-y-1 text-xs text-muted sm:max-w-56 sm:text-right">
                  <LocalTime
                    ts={row.createdAt.getTime()} variant="full" initial={formatLeagueMatchTime(row.createdAt, "full")}
                    className="block tabular-nums"
                  />
                  {row.seasonId ? (
                    names.has(row.seasonId) ? (
                      <Link href={`/seasons/${row.seasonId}`} className={textLink("inline-block")}>
                        {names.get(row.seasonId)}
                      </Link>
                    ) : "Former season"
                  ) : "Season-independent"}
                </div>
                <details className="min-w-0 text-xs sm:col-span-2">
                  <summary className="min-h-11 cursor-pointer content-center text-info sm:min-h-8">
                    Details &amp; related actions
                  </summary>
                  <div className="rounded-lg bg-surface-2 px-3 py-2">
                    <p className="text-muted">
                      <code className="text-fg">{row.action}</code> · {row.createdAt.toISOString().replace("T", " ").replace("Z", " UTC")}
                    </p>
                    <div className="flex flex-wrap gap-x-4 text-sm">
                      <Link href={activityHref(filters, { action: row.action })} className={textLink("min-h-11 content-center")}>
                        Filter by action
                      </Link>
                      <Link href={activityHref(filters, { actor: row.actorName })} className={textLink("min-h-11 content-center")}>
                        Filter by admin name
                      </Link>
                      <Link href={activityHref(filters, { season: row.seasonId ?? "global" })} className={textLink("min-h-11 content-center")}>
                        Filter by season
                      </Link>
                    </div>
                  </div>
                </details>
              </li>
            ))}
          </ol>
        </Card>
      ) : !problem ? (
        <Card>
          <CardBody className="space-y-1 text-sm">
            <h3 className="font-semibold">
              {filtered || anchor ? "No recorded actions match these filters." : "No admin activity recorded yet."}
            </h3>
            <p className="text-muted">
              {filtered || anchor
                ? "Try a shorter search or widen the UTC date range."
                : "Draft, schedule and roster changes will appear here as admins make them."}
            </p>
          </CardBody>
        </Card>
      ) : null}
      {rows.length ? (
        <nav aria-label="Activity pages" className="flex flex-wrap items-center justify-between gap-2 text-sm">
          {newer ? (
            <Link href={`${activityHref(filters, { after: rows[0].id })}#activity-results`} className={buttonClasses("secondary", "sm", "min-h-11")}>
              ← Newer actions
            </Link>
          ) : null}
          <a href="#activity-filters" className={textLink("min-h-11 content-center")}>Back to filters</a>
          {older ? (
            <Link href={`${activityHref(filters, { before: rows[rows.length - 1].id })}#activity-results`} className={buttonClasses("secondary", "sm", "min-h-11")}>
              Older actions →
            </Link>
          ) : null}
        </nav>
      ) : null}
    </div>
  );
}
