"use client";

import { useState } from "react";
import { Avatar, Badge, PlayerLink } from "@/components/ui";
import { LeaderRank, SideGameList } from "@/components/side-game-list";
import { cn } from "@/lib/utils";

type Pick = { userId: string; name: string; points: number; games: number };
type Manager = {
  id: string;
  name: string;
  avatar: string | null;
  rank: number;
  points: number;
  isViewer: boolean;
  picks: Pick[];
};

/** Only locked lineups reach this component. Shared picks earn the same
 * points for both managers, so the remaining picks explain the margin. */
export function compareLineups(left: Pick[], right: Pick[]) {
  const shared = left.filter(pick => right.some(other => pick.userId === other.userId));
  const only = (picks: Pick[]) => picks.filter(pick =>
    !shared.some(other => other.userId === pick.userId));
  return { shared, left: only(left), right: only(right) };
}

export function FantasyStandings({ managers }: { managers: Manager[] }) {
  const own = managers.find(m => m.isViewer);
  const rows = managers.map(manager => ({
    ...manager,
    keywords: manager.picks.map(pick => pick.name).join(" "),
  }));
  return (
    <SideGameList
      label="Search fantasy standings"
      placeholder="Manager or player"
      rows={rows}
      noun="managers"
      renderRow={manager => (
        <li key={manager.id} className={cn(
          "px-3 py-2 text-sm sm:px-4",
          manager.rank === 1 && "bg-accent/[0.04]",
          manager.isViewer && "bg-info/[0.07]",
        )}>
          <ManagerRow manager={manager} managers={managers} own={own} />
        </li>
      )}
    />
  );
}

function ManagerRow({ manager, managers, own }: { manager: Manager; managers: Manager[]; own?: Manager }) {
  const [open, setOpen] = useState(false);
  const [compare, setCompare] = useState("");
  const rival = own && !manager.isViewer ? own : managers[0];
  const other = compare ? managers.find(m => m.id === compare) : undefined;
  const diff = other && compareLineups(manager.picks, other.picks);
  const max = Math.max(0, manager.picks[0]?.points ?? 0, other?.picks[0]?.points ?? 0);
  const gap = Math.round((managers[0].points - manager.points) * 10) / 10;
  return (
    <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] gap-x-2.5">
      <div className="flex items-center gap-2">
        <LeaderRank rank={manager.rank} />
        <Avatar name={manager.name} src={manager.avatar} size={28} />
      </div>
      <div className="flex min-w-0 items-center gap-1.5">
        <PlayerLink userId={manager.id} className="min-w-6 truncate font-semibold">{manager.name}</PlayerLink>
        {manager.isViewer && <Badge tone="info" className="shrink-0 px-1.5">You</Badge>}
      </div>
      <div className={cn("self-center font-display text-xl font-semibold tabular-nums", manager.rank === 1 && "text-accent")}>
        {manager.points} <span className="font-sans text-xs font-normal text-muted">pts</span>
      </div>
      <details className="group col-span-3" onToggle={event => setOpen(event.currentTarget.open)}>
        <summary className="flex min-h-9 cursor-pointer list-none items-center justify-between gap-2 text-xs text-info group-open:text-info-soft hover:underline min-[420px]:pl-[4.375rem] [&::-webkit-details-marker]:hidden">
          <span className="flex items-center gap-1 font-medium">
            <span aria-hidden className="inline-block group-open:rotate-90">▸</span>
            <span>View fantasy five</span>
          </span>
          <span className="tabular-nums text-muted">{gap ? `${gap} behind` : "In the lead"}</span>
        </summary>
        <div className="mb-2 space-y-3 rounded-lg border border-line bg-bg/45 p-2.5">
          {open && managers.length > 1 && (
            <div className="flex flex-wrap items-end gap-2">
              {rival.id !== manager.id && (
                <button type="button"
                  className="min-h-11 rounded-lg border border-line bg-surface-2 px-3 text-xs font-semibold text-info hover:border-info aria-pressed:border-accent aria-pressed:text-accent"
                  aria-pressed={rival === other}
                  onClick={() => setCompare(rival === other ? "" : rival.id)}>
                  {rival.isViewer ? "Compare with my five" : "Compare with first place"}
                </button>
              )}
              <label className="flex min-w-0 flex-1 basis-48 flex-wrap items-center gap-2 text-xs font-medium text-muted">
                Compare with
                <select
                  aria-label={`Compare ${manager.name} with`}
                  className="min-h-11 min-w-0 flex-1 basis-36 truncate rounded-lg border border-line bg-surface-2 px-2 text-base text-fg sm:text-sm"
                  value={other?.id ?? ""}
                  onChange={event => setCompare(event.target.value)}
                >
                  <option value="">Just this five</option>
                  {managers.filter(m => m.id !== manager.id).map(m =>
                    <option key={m.id} value={m.id}>#{m.rank} · {m.name}{m.isViewer ? " (you)" : ""}</option>
                  )}
                </select>
              </label>
            </div>
          )}
          {other && diff ? (
            <>
              <p className="text-sm font-medium [overflow-wrap:anywhere]" role="status">
                {manager.points === other.points
                  ? `Tied at ${manager.points} pts`
                  : `${(manager.points > other.points ? manager : other).name} leads by ${Math.abs(manager.points - other.points).toFixed(1)} pts`}
                <span className="text-muted"> · {diff.shared.length} shared</span>
              </p>
              {diff.left.length + diff.right.length > 0 && (
                <div className="grid gap-3 min-[500px]:grid-cols-2">
                  <Contributions title={manager.name} picks={diff.left} max={max} />
                  <Contributions title={other.name} picks={diff.right} max={max} />
                </div>
              )}
              {diff.shared.length > 0 && <Contributions title="Shared picks" picks={diff.shared} max={max} />}
            </>
          ) : <Contributions picks={manager.picks} max={max} />}
        </div>
      </details>
    </div>
  );
}

function Contributions({ picks, max, title }: { picks: Pick[]; max: number; title?: string }) {
  return (
    <div className="min-w-0">
      {title && <div className="mb-1.5 text-xs font-semibold text-accent [overflow-wrap:anywhere]">{title}</div>}
      <ul className="space-y-1.5">
        {picks.map(pick => (
          <li key={pick.userId}>
            <div className="flex items-center justify-between gap-2 text-xs">
              <PlayerLink userId={pick.userId} className="truncate py-1">{pick.name}</PlayerLink>
              {!title && <span className="ml-auto shrink-0 text-muted">{pick.games} {pick.games === 1 ? "game" : "games"}</span>}
              <span className="shrink-0 font-semibold tabular-nums">{pick.points} pts</span>
            </div>
            <div aria-hidden className="h-1 overflow-hidden rounded-full bg-line">
              <div className="h-full rounded-full bg-info" style={{ width: `${max ? Math.max(0, pick.points / max * 100) : 0}%` }} />
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
