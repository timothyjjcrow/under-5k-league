"use client";

import { useId, useState, type ReactNode } from "react";
import { Avatar, Badge, PlayerLink, buttonClasses } from "@/components/ui";
import { LeaderRank, ListExpansion, SideGameList } from "@/components/side-game-list";
import { cn } from "@/lib/utils";
import type { PickResult, PickemStanding } from "@/lib/pickem";

export function NextPick({ matchId }: { matchId: string }) {
  return (
    <button
      type="button"
      className={buttonClasses("accent", "sm", "min-h-11")}
      onClick={() => {
        const card = document.getElementById("pick-" + matchId);
        if (!card) return;
        const fold = card.closest("details");
        if (fold) fold.open = true;
        const first = card.querySelector<HTMLButtonElement>("fieldset button:enabled");
        first?.focus({ preventScroll: true });
        card.scrollIntoView({ block: "center" });
      }}
    >
      Next unpicked match ↓
    </button>
  );
}

export function OracleBoard({ rows }: { rows: (PickemStanding & {
  name: string;
  avatar: string | null;
  isViewer: boolean;
})[] }) {
  return (
    <SideGameList
      label="Search oracle board"
      placeholder="Find a player"
      rows={rows.map(row => ({ ...row, id: row.userId }))}
      noun="players"
      renderRow={row => (
        <li key={row.id} className={cn(
          "flex items-center gap-2.5 px-3 py-2.5 text-sm sm:px-4",
          row.place === 1 && "bg-accent/[0.04]",
          row.isViewer && "bg-info/[0.07]",
        )}>
          <LeaderRank rank={row.place} />
          <Avatar name={row.name} src={row.avatar} size={28} />
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5">
              <PlayerLink userId={row.id} className="min-w-6 truncate font-medium">{row.name}</PlayerLink>
              {row.isViewer && <Badge tone="info" className="shrink-0 px-1.5">You</Badge>}
            </div>
            <div className="mt-1 flex items-center gap-2 text-xs tabular-nums text-muted">
              {Math.round(row.accuracy * 100)}% correct
              <span aria-hidden className="h-1 min-w-0 flex-1 overflow-hidden rounded-full bg-line">
                <span className={cn("block h-full rounded-full", row.place === 1 ? "bg-accent" : "bg-info")} style={{ width: `${row.accuracy * 100}%` }} />
              </span>
            </div>
          </div>
          <span className="shrink-0 pl-1 text-right font-display text-xl font-semibold tabular-nums">
            {row.correct}<span className="text-base font-normal text-muted">/{row.graded}</span>
          </span>
        </li>
      )}
    />
  );
}

const resultLabels = {
  locked: "Awaiting result",
  right: "Correct",
  wrong: "Incorrect",
  void: "Void",
};

type ReviewRow = { round: string; result: PickResult | null; content: ReactNode };

export function PickHistory({ rows }: { rows: ReviewRow[] }) {
  const listId = useId();
  const [filter, setFilter] = useState("all");
  const [round, setRound] = useState("");
  const [expanded, setExpanded] = useState(false);
  const rounds = [...new Set(rows.map(row => row.round))];
  const selectedRound = rounds.includes(round) ? round : "";
  const inRound = selectedRound ? rows.filter(row => row.round === selectedRound) : rows;
  const options = Object.entries(resultLabels).map(([key, label]) => ({
    key,
    label,
    count: inRound.filter(row => (row.result ?? "locked") === key).length,
  })).filter(option => option.count);
  const active = options.some(option => option.key === filter) ? filter : "all";
  const matches = active === "all" ? inRound : inRound.filter(row => (row.result ?? "locked") === active);
  const previewCount = 8;
  const visible = expanded ? matches : matches.slice(0, previewCount);
  const selectClass = "min-h-11 min-w-0 max-w-full rounded-lg border border-line bg-surface-2 px-2 text-base sm:text-sm";
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 border-b border-line-soft p-3">
        {rounds.length > 1 && (
          <select
            aria-label="Filter picks by round"
            value={selectedRound}
            onChange={event => {
              setRound(event.target.value);
              setFilter("all");
              setExpanded(false);
            }}
            className={selectClass}
          >
            <option value="">All rounds</option>
            {rounds.map(label => <option key={label}>{label}</option>)}
          </select>
        )}
        {options.length > 1 && (
          <select
            aria-label="Filter picks by result"
            value={active}
            onChange={event => {
              setFilter(event.target.value);
              setExpanded(false);
            }}
            className={selectClass}
          >
            <option value="all">All results ({inRound.length})</option>
            {options.map(option => (
              <option key={option.key} value={option.key}>{option.label} ({option.count})</option>
            ))}
          </select>
        )}
        <span className="ml-auto text-xs text-muted" role="status">
          {matches.length > visible.length ? `${visible.length} of ` : ""}
          {matches.length} {matches.length === 1 ? "pick" : "picks"}
        </span>
      </div>
      <div id={listId} className="scroll-mt-44 divide-y divide-line-soft">
        {visible.map(row => row.content)}
      </div>
      {matches.length > previewCount && (
        <ListExpansion
          listId={listId}
          expanded={expanded}
          setExpanded={setExpanded}
          previewCount={previewCount}
          collapseLabel={`Show latest ${previewCount} picks`}
          expandLabel={`Show all ${matches.length} picks`}
        />
      )}
    </>
  );
}
