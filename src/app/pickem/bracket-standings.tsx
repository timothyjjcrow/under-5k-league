"use client";

import { useState } from "react";
import { Avatar, Badge, FoldChevron, PlayerLink } from "@/components/ui";
import { LeaderRank, SideGameList } from "@/components/side-game-list";
import type { BracketPicks, BracketSeries, BracketStanding } from "@/lib/bracket-pickem";
import { cn } from "@/lib/utils";
import { CalledBracket, type BracketTeam } from "./bracket-picker";

type Row = BracketStanding & { id: string; name: string; avatar: string | null; isViewer: boolean; picks: BracketPicks };

/** Everyone's bracket, best first. Only a locked game reaches this. */
export function BracketStandings({ rows, series, teams, results, out }: {
  rows: Row[];
  series: BracketSeries[];
  teams: Record<string, BracketTeam>;
  results: Record<string, string>;
  out: string[];
}) {
  return (
    <SideGameList label="Search brackets" placeholder="Player or champion" noun="brackets"
      rows={rows.map((row) => ({ ...row, keywords: teams[row.championId ?? ""]?.name ?? "" }))}
      renderRow={(row) => (
        <li key={row.id} className={cn("px-3 py-2 text-sm sm:px-4", row.isViewer && "bg-info/[0.07]")}>
          <BracketRow row={row} series={series} teams={teams} results={results} out={out} />
        </li>
      )} />
  );
}

function BracketRow({ row, series, teams, results, out }: {
  row: Row; series: BracketSeries[]; teams: Record<string, BracketTeam>; results: Record<string, string>; out: string[];
}) {
  const [open, setOpen] = useState(false);
  const champion = row.championId;
  const gone = champion !== null && out.includes(champion);
  return (
    <>
      <div className="flex min-w-0 items-center gap-2.5">
        <LeaderRank rank={row.place} />
        <Avatar name={row.name} src={row.avatar} size={28} />
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-1.5">
            <PlayerLink userId={row.userId} className="block min-w-6 truncate font-medium">{row.name}</PlayerLink>
            {row.isViewer ? <Badge tone="info">You</Badge> : null}
          </span>
          <span className="block truncate text-xs text-muted">
            {champion ? <>Champion: <span className={cn(gone && "line-through")}>{teams[champion]?.name ?? "?"}</span>{gone ? " (out)" : ""}</> : "No champion picked"}
          </span>
        </span>
        <span className="shrink-0 text-right tabular-nums">
          <strong className="font-display text-lg leading-none">{row.points}</strong>
          <span className="block text-xs text-muted">{`${row.correct} of ${row.decided} right`}</span>
        </span>
        <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}
          aria-label={`${open ? "Hide" : "Show"} ${row.name}'s bracket`}
          className="grid size-10 shrink-0 place-items-center rounded-md text-muted hover:text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60">
          <FoldChevron className={open ? "rotate-180" : undefined} />
        </button>
      </div>
      {open ? <div className="py-3"><CalledBracket series={series} teams={teams} picks={row.picks} results={results} out={out} /></div> : null}
    </>
  );
}
