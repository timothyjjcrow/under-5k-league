"use client";

import { useState, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import Link from "@/components/app-link";
import type { CrossCell, CrossTable } from "@/lib/cross-table";
import { cn } from "@/lib/utils";

type Team = { id: string; name: string };

/** The same cells as the matrix, in fixture order, with room for both team
 * names even on phones. Scores are always the selected team's side first. */
export function teamMeetings(teams: Team[], row: Map<string, CrossCell[]>) {
  return teams.flatMap((opponent) =>
    (row.get(opponent.id) ?? []).map((cell) => ({ opponent, cell })),
  ).sort((a, b) => a.cell.week - b.cell.week);
}

type FocusProps = {
  teams: Team[];
  cells: CrossTable["cells"];
  groupTitle?: string;
  children: ReactNode;
};

export function SeasonGridFocus({ remember, ...props }: FocusProps & { remember?: boolean }) {
  const [selected, setSelected] = useState("");
  return remember
    ? <ScheduleGridFocus {...props} />
    : <GridFocus {...props} selected={selected} setSelected={setSelected} />;
}

/** The Schedule return link saves the URL and clicked row. Keep one selection
 * per group there so the row exists again when the viewer returns. */
function ScheduleGridFocus(props: FocusProps) {
  const params = useSearchParams();
  const selected = params.getAll("matchup").find((id) => props.cells.has(id)) ?? "";
  const setSelected = (id: string) => {
    const url = new URL(window.location.href);
    for (const previous of url.searchParams.getAll("matchup")) {
      if (props.cells.has(previous)) url.searchParams.delete("matchup", previous);
    }
    if (id) url.searchParams.append("matchup", id);
    window.history.replaceState(null, "", url.pathname + url.search + "#head-to-head");
  };
  return <GridFocus {...props} selected={selected} setSelected={setSelected} />;
}

function GridFocus({
  teams,
  cells,
  groupTitle,
  children,
  selected,
  setSelected,
}: FocusProps & { selected: string; setSelected: (id: string) => void }) {
  const row = cells.get(selected);
  const team = teams.find((t) => t.id === selected);
  const meetings = row ? teamMeetings(teams, row) : [];
  return (
    <>
      <label className="mb-2 flex items-center gap-3 text-sm text-muted">
        <span className="shrink-0">Matchups</span>
        <select
          aria-label={`${groupTitle ?? "League"} matchups by team`}
          value={team?.id ?? ""}
          onChange={(event) => setSelected(event.target.value)}
          className="min-h-11 min-w-0 flex-1 rounded-lg border border-line bg-surface-2 px-2 text-base text-fg sm:min-h-10 sm:flex-none sm:max-w-64 sm:text-sm"
        >
          <option value="">All teams</option>
          {teams.map((team, index) => (
            <option key={team.id} value={team.id}>#{index + 1} · {team.name}</option>
          ))}
        </select>
      </label>
      {team ? (
        <div>
          <p role="status" className="mb-2 text-sm text-muted [overflow-wrap:anywhere]">
            {meetings.length ? <><b className="text-fg">{team.name}</b> scores shown first</> : `No meetings scheduled for ${team.name}.`}
          </p>
          <ul className="divide-y divide-line-soft">
            {meetings.map(({ opponent, cell }) => (
              <li key={cell.matchId}>
                <Link
                  href={`/matches/${cell.matchId}`}
                  className="flex min-h-12 items-center gap-x-3 rounded-md px-1 py-2 text-sm hover:bg-surface-2"
                >
                  <span className="shrink-0 text-xs text-muted">Week {cell.week}</span>
                  <span className="min-w-0 flex-1 font-medium [overflow-wrap:anywhere]">vs {opponent.name}</span>
                  <span className={cn(
                    "shrink-0 text-right font-semibold tabular-nums",
                    cell.live || cell.result === "L" ? "text-danger-soft"
                      : cell.result === "W" ? "text-success"
                      : cell.result === "D" ? "text-accent" : "text-muted",
                  )}>
                    {cell.live ? "Live " : cell.unfinished ? "Unfinished " : cell.result ? `${cell.result} ` : ""}
                    {cell.score ?? "To play"}
                    {cell.forfeit ? <span className="block text-xs">Forfeit</span> : null}
                  </span>
                  <span aria-hidden className="text-muted">→</span>
                </Link>
              </li>
            ))}
          </ul>
          <button className="min-h-11 text-sm font-medium text-info hover:underline" onClick={() => setSelected("")} type="button">
            Show full grid
          </button>
        </div>
      ) : children}
    </>
  );
}
