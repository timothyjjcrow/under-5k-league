"use client";

import { useId, useState } from "react";
import Link from "@/components/app-link";
import { TeamCrest } from "@/components/ui";
import { ListExpansion } from "@/components/side-game-list";

type Team = { id: string; name: string; logo: string | null; score: number };
type Row = {
  id: string; round: string; winner: Team; loser: Team;
  total: number; called: number; upset: boolean;
};

export function CrowdBoard({ rows }: { rows: Row[] }) {
  const listId = useId();
  const [round, setRound] = useState("");
  const [upsets, setUpsets] = useState(false);
  const [all, setAll] = useState(false);
  const rounds = [...new Set(rows.map(row => row.round))];
  const selected = rounds.includes(round) ? round : "";
  const matches = selected ? rows.filter(row => row.round === selected) : rows;
  const surprises = matches.filter(row => row.upset);
  const onlyUpsets = upsets && surprises.length > 0;
  const visible = onlyUpsets ? surprises : matches;
  const preview = 6;
  return (
    <>
      <div className="flex flex-wrap items-center gap-2 border-b border-line-soft p-3">
        <select value={selected} aria-label="Community picks by round"
          onChange={event => { setRound(event.target.value); setAll(false); setUpsets(false); }}
          className="h-11 min-w-0 max-w-xs flex-1 rounded-lg border border-line bg-surface-2 px-2 text-base sm:text-sm">
          <option value="">All rounds ({rows.length})</option>
          {rounds.map(label => <option key={label}>{label}</option>)}
        </select>
        <button type="button" aria-pressed={onlyUpsets} disabled={!surprises.length}
          onClick={() => { setUpsets(!onlyUpsets); setAll(false); }}
          className="min-h-11 rounded-lg border border-line px-3 text-sm font-medium text-info hover:bg-surface-2 disabled:text-muted aria-pressed:border-accent aria-pressed:bg-accent/10 aria-pressed:text-accent">
          Upsets ({surprises.length})
        </button>
      </div>
      <ol id={listId} className="grid scroll-mt-40 grid-cols-[repeat(auto-fit,minmax(min(100%,24rem),1fr))] gap-px bg-line-soft">
        {(all ? visible : visible.slice(0, preview)).map(row => {
          const pct = Math.round(100 * row.called / row.total);
          return (
            <li key={row.id} className="bg-surface">
              <Link href={`/matches/${row.id}`} prefetch={false}
                className="block h-full space-y-1.5 px-3 py-3 text-sm hover:bg-surface-2/60 sm:px-4">
                <span className="flex flex-wrap items-center gap-x-2 text-xs text-muted">
                  {row.round}
                  {row.upset && <span className="font-medium text-accent">Upset</span>}
                  <span className="ml-auto">{row.called} of {row.total} correct →</span>
                </span>
                {[row.winner, row.loser].map((team, i) => (
                  <span key={team.id} className="flex items-center gap-2">
                    <TeamCrest seed={team.id} name={team.name} logoUrl={team.logo} size={22} />
                    <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{team.name}</span>
                    <span className="shrink-0 tabular-nums text-muted">{i ? 100 - pct : pct}%<span className="sr-only"> picked</span></span>
                    <span className={i ? "w-7 text-center text-muted" : "w-7 rounded bg-success/10 text-center font-bold text-success"}>
                      {!i && <span className="sr-only">Winner </span>}{team.score}
                    </span>
                  </span>
                ))}
                <span aria-hidden className="flex h-1.5 overflow-hidden rounded-full bg-info/55">
                  <span className="bg-success" style={{ width: pct + "%" }} />
                </span>
              </Link>
            </li>
          );
        })}
      </ol>
      {visible.length > preview && <ListExpansion
        listId={listId} expanded={all} setExpanded={setAll} previewCount={preview}
        collapseLabel={`Show latest ${preview} results`} expandLabel={`Show all ${visible.length} results`}
      />}
      <p className="border-t border-line-soft px-4 py-3 text-xs text-muted">An upset means fewer than half picked the winner. Draws are excluded.</p>
    </>
  );
}
