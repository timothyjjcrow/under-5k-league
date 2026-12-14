"use client";

import { useState } from "react";
import { Avatar, Card, CardBody, CardHeader, PlayerLink, RankBadge } from "@/components/ui";
import { LeaderRank, SideGameList } from "@/components/side-game-list";
import { cn } from "@/lib/utils";
import { competitionRanks } from "@/lib/leader-ranking";

export type LeaderBoardRow = {
  id: string;
  name: string;
  hasProfile: boolean;
  avatar: string | null;
  rankTier: number | null;
  team: string | null;
  value: number;
  games: number;
  bonus: string | null;
  pickedPercentage: number | null;
  isViewer: boolean;
  myPick: boolean;
};

type Order = "total" | "average" | "ownership";

/** Rank the complete list by the displayed precision. Filtering happens
 * later and should never turn a 30th-place scorer into a leader. */
export function rankedScorers(rows: LeaderBoardRow[], order: Order) {
  const sorted = rows.map(row => {
    const average = row.games ? (row.value / row.games).toFixed(1) : "0.0";
    const value = order === "total" ? row.value : order === "average" ? Number(average) : row.pickedPercentage ?? 0;
    const hints = [
      `${row.games} ${row.games === 1 ? "game" : "games"}`,
      order === "total" ? `${average} pts/game` : `${row.value} pts`,
      row.bonus ? `${row.bonus} bonus most often` : null,
      order !== "ownership" && row.pickedPercentage != null ? `picked by ${row.pickedPercentage}%` : null,
    ];
    return {
      ...row, value,
      valueLabel: order === "ownership" ? value + "%" : order === "average" ? average + " avg" : value + " pts",
      keywords: row.team ?? "",
      hint: hints.filter(Boolean).join(" · "),
    };
  }).sort((a, b) => b.value - a.value);
  const ranks = competitionRanks(sorted.map(row => row.value));
  return sorted.map((row, index) => ({ ...row, rank: ranks[index] }));
}

export function LeaderBoard({
  id, title, rows, headingLevel = 3,
}: {
  id?: string;
  title: string;
  rows: LeaderBoardRow[];
  headingLevel?: 2 | 3;
}) {
  const [order, setOrder] = useState<Order>("total");
  const [mine, setMine] = useState(false);
  const ranked = rankedScorers(rows, order);
  const showMine = rows.some(row => row.myPick);
  const max = order === "ownership" ? 100 : ranked[0]?.value ?? 0;
  return (
    <Card id={id} className="min-w-0 scroll-mt-24 overflow-hidden">
      <CardHeader
        title={title}
        subtitle={order === "ownership" ? "Share of managers who picked each player." :
          order === "average" ? "Average impact points per game played." : "Total impact points from scored games."}
        headingLevel={headingLevel}
        prominent
        action={showMine && (
          <button type="button" aria-pressed={mine} onClick={() => setMine(!mine)}
            className="min-h-10 rounded-lg border border-line px-3 text-sm font-medium text-info hover:bg-surface-2 aria-pressed:border-accent aria-pressed:bg-accent/10 aria-pressed:text-accent">
            My picks only
          </button>
        )}
      />
      <CardBody className="p-0">
        <SideGameList
          rows={mine && showMine ? ranked.filter(row => row.myPick) : ranked}
          label="Search player scores"
          placeholder="Player or team"
          noun="scorers"
          filters={
            <select
              aria-label="Rank players by"
              className="min-h-11 min-w-0 rounded-lg border border-line bg-surface-2 px-2 text-base text-fg max-[420px]:flex-auto sm:text-sm"
              value={order}
              onChange={event => setOrder(event.target.value as Order)}
            >
              <option value="total">Total points</option>
              <option value="average">Points per game</option>
              {rows.some(row => row.pickedPercentage != null) && <option value="ownership">Most picked</option>}
            </select>
          }
          renderRow={row => <BoardRow key={row.id} row={row} rank={row.rank} max={max} />}
        />
      </CardBody>
    </Card>
  );
}

/**
 * One leader on one line: rank, avatar, name over "team · hint", the value
 * on the right, and the bar under the name. The bar and the hint used to take
 * two more lines each (about 118px a row, now about 64px).
 */
function BoardRow({
  row: r,
  rank,
  max,
}: {
  row: ReturnType<typeof rankedScorers>[number];
  rank: number;
  max: number;
}) {
  const pct = max > 0 ? Math.max(0, (r.value / max) * 100) : 0;
  return (
    <li
      className={cn(
        "group/leader grid min-w-0 grid-cols-[1.5rem_1.75rem_minmax(0,1fr)_auto] items-center gap-x-2 px-3 py-2.5 sm:px-4 text-sm transition-colors hover:bg-surface-2/45",
        rank === 1 && "bg-accent/[0.035]",
        r.isViewer && "bg-info/[0.07]",
      )}
    >
      <LeaderRank rank={rank} />
      <Avatar name={r.name} src={r.avatar} size={28} />
      <div className="min-w-0">
        <div className="flex min-w-0 flex-wrap items-center gap-x-1.5">
          {r.hasProfile ? (
            <PlayerLink
              userId={r.id}
              className="min-w-6 font-semibold leading-snug [overflow-wrap:anywhere]"
            >
              {r.name}
            </PlayerLink>
          ) : <span className="font-semibold">{r.name}</span>}
          {r.isViewer ? (
            <span className="rounded bg-info/15 px-1.5 py-0.5 text-xs font-semibold uppercase tracking-wide text-info-soft">
              You
            </span>
          ) : null}
          <RankBadge rankTier={r.rankTier} />
        </div>
        {/* "Team · hint", one part per "·" segment. Each part carries its
            dot in its own left padding and the line is pulled left by that
            width and clipped, so a part that starts a line starts clean
            instead of the line above ending in "·". Padding, not an inline
            dot: a part too long for one line wraps inside itself, and its
            second line then starts in the visible area, not under the clip
            (that cut the first letters off "pressure bonus most often"). */}
        <div className="mt-0.5 overflow-hidden text-xs leading-snug text-muted">
          <div className="-ml-3 flex flex-wrap">
            {[r.team, ...r.hint.split(" · ")].map((part, index) =>
              part ? (
                <span
                  key={index}
                  className="relative min-w-0 pl-3 tabular-nums [overflow-wrap:anywhere] before:absolute before:left-0 before:w-3 before:text-center before:content-['·']"
                >
                  {part}
                </span>
              ) : null,
            )}
          </div>
        </div>
      </div>
      <span className="min-w-0 pl-1 text-right">
        <span
          className={cn(
            "font-display text-xl font-semibold leading-none tabular-nums",
            rank === 1 && "text-accent",
          )}
        >
          {r.valueLabel}
        </span>
      </span>
      <div
        className="col-start-3 col-end-5 mt-2 h-1 overflow-hidden rounded-full bg-surface-3/65"
        aria-hidden
      >
        <div
          className={cn(
            "bar-fill h-full rounded-full",
            rank === 1
              ? "bg-gradient-to-r from-accent/60 to-accent"
              : "bg-gradient-to-r from-info/65 to-cyan-300",
          )}
          style={{ width: `${pct}%` }}
        />
      </div>
    </li>
  );
}
