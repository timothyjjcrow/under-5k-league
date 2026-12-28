import { LocalTime } from "@/components/local-time";
import { Card } from "@/components/ui";
import { INHOUSE_STATUS } from "@/lib/constants";
import {
  INHOUSE_BUSY_WEEKS,
  inhouseBusyTimes,
} from "@/lib/inhouse-busy";
import { inhousePlayedAt } from "@/lib/inhouse-history";
import { LEAGUE_CONFIG } from "@/lib/league-config";
import { formatLeagueMatchTime } from "@/lib/match-time";
import { prisma } from "@/lib/prisma";

/**
 * "When games happen": the busiest nights and hours, for someone looking at
 * an empty queue and wondering when to come back (Tim's pick, 2026-12-28).
 * It counts the games of the last twelve weeks and stores nothing; under
 * fifty of them it renders nothing.
 */
export async function InhouseBusyCard() {
  // Async server component: Date.now is request-time state, not render replay.
  // eslint-disable-next-line react-hooks/purity
  const since = new Date(Date.now() - INHOUSE_BUSY_WEEKS * 7 * 86_400_000);
  const rows = await prisma.inhouseLobby.findMany({
    where: { status: INHOUSE_STATUS.COMPLETED, completedAt: { gte: since } },
    select: { matchStartTime: true, startedAt: true, createdAt: true },
  });
  const busy = inhouseBusyTimes(rows.map(inhousePlayedAt), LEAGUE_CONFIG.timeZone);
  if (!busy) return null;
  const most = Math.max(...busy.nights.map((n) => n.games));
  const time = (at: Date) => (
    <LocalTime ts={at.getTime()} variant="time" initial={formatLeagueMatchTime(at, "time")} />
  );
  return (
    <Card
      role="region"
      aria-labelledby="inhouse-busy"
      className="grid grid-cols-1 gap-x-8 gap-y-3 px-4 py-4 md:grid-cols-2 md:items-center"
    >
      <div className="min-w-0">
        <h2 id="inhouse-busy" className="font-display text-xl font-semibold">
          When games happen
        </h2>
        <p className="mt-1 text-sm">
          {busy.busiest ?? "Games run on most nights."}
          {busy.hours ? (
            <>
              {" "}Most start between {time(busy.hours.from)} and {time(busy.hours.to)}.
            </>
          ) : null}
        </p>
        <p className="mt-1 text-xs text-muted">
          {busy.total} games in the last {INHOUSE_BUSY_WEEKS} weeks. A game past
          midnight counts for the night before.
        </p>
      </div>
      <ul className="grid min-w-0 gap-1.5 text-sm" aria-label="Games by night">
        {busy.nights.map(({ day, games }) => (
          <li key={day} className="grid grid-cols-[2.25rem_minmax(0,1fr)_1.75rem] items-center gap-2">
            <span className="text-muted">{day}</span>
            <span aria-hidden className="h-3">
              <span
                className="block h-full min-w-px rounded-r bg-accent"
                style={{ width: `${(100 * games) / most}%` }}
              />
            </span>
            <span className="text-right tabular-nums">
              {games}
              <span className="sr-only"> {games === 1 ? "game" : "games"}</span>
            </span>
          </li>
        ))}
      </ul>
    </Card>
  );
}
