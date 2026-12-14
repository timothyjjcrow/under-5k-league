import Link from "@/components/app-link";
import { cn } from "@/lib/utils";
import { weekWrapPath } from "@/lib/week-wrap";

type WeekProgress = { week: number; completed: number; total: number };

/** Use the actual regular fixture weeks, including gaps and doubleheaders.
 * A partial week can have a result without all its honors being settled. */
export function seasonWeeks(rows: { week: number; status: string; count?: number }[]) {
  const weeks = new Map<number, WeekProgress>();
  for (const row of rows) {
    const week = weeks.get(row.week) ?? { week: row.week, completed: 0, total: 0 };
    week.total += row.count ?? 1;
    if (row.status === "COMPLETED") week.completed += row.count ?? 1;
    weeks.set(row.week, week);
  }
  return [...weeks.values()].sort((a, b) => a.week - b.week);
}

export function WeekLinks({ seasonId, weeks, selected, label }: {
  seasonId: string;
  weeks: WeekProgress[];
  selected?: number;
  label: string;
}) {
  return (
    <nav aria-label={label} className="grid grid-cols-[repeat(auto-fit,minmax(2.875rem,1fr))] gap-1 sm:gap-1.5 sm:grid-cols-[repeat(auto-fit,minmax(4.75rem,1fr))]">
      {weeks.map(({ week, completed, total }) => {
        const active = week === selected;
        const done = completed === total;
        const width = total ? 100 * completed / total : 0;
        return (
          <Link key={week} href={weekWrapPath(seasonId, week)} prefetch={false}
            aria-current={active ? "page" : undefined}
            aria-label={`Week ${week}, ${completed} of ${total} series final`}
            className={cn(
              "group flex min-h-14 min-w-0 flex-col items-center rounded-lg border px-1 py-1.5 text-xs font-semibold tabular-nums transition-colors hover:border-info sm:text-sm",
              active ? "border-accent bg-accent/10 text-accent" : "border-line bg-surface-2/60 hover:bg-surface-2",
            )}>
            <span>W<span className="hidden sm:inline">eek </span>{week}</span>
            <span className={cn("text-xs font-normal", done ? "text-success" : "text-muted")}>
              {completed}/{total}<span className="hidden sm:inline"> final</span>
            </span>
            <span className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-line" aria-hidden>
              <span className={cn("block h-full rounded-full", done ? "bg-success" : "bg-accent")} style={{ width: width + "%" }} />
            </span>
          </Link>
        );
      })}
    </nav>
  );
}
