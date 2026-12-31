"use client";

import { CopyPostLink } from "@/components/copy-post-link";
import { ladderReturnHref } from "./history/history-filters";

import { useId, useLayoutEffect, useRef, useState } from "react";
import Link from "@/components/app-link";
import { Avatar, buttonClasses, FormStrip } from "@/components/ui";
import type { InhouseRecord, InhouseMonthRecord } from "@/lib/inhouse-stats";
import { cn } from "@/lib/utils";

type Entry = InhouseRecord | InhouseMonthRecord;

/** These are rounded readings from the rating calculation, never a
 * reconstruction from win/loss counts or the stored swings. */
export function EloLine({ points, selected }: { points: number[]; selected?: number }) {
  const large = selected != null;
  const low = Math.min(...points);
  const high = Math.max(...points);
  const rise = points[points.length - 1] - points[0];
  const height = large ? 88 : 24;
  const width = large ? 320 : 76;
  const coords = points.map((value, index) => [
    4 + (width - 8) * index / Math.max(1, points.length - 1),
    high === low ? height / 2 : 5 + (height - 10) * (high - value) / (high - low),
  ]);
  return (
    <svg aria-hidden viewBox={`0 0 ${width} ${height}`} className={cn("min-w-0 w-full overflow-visible", rise > 0 ? "text-success" : rise < 0 ? "text-danger-soft" : "text-muted")}>
      {large && [5, height / 2, height - 5].map(y => (
        <path key={y} d={`M4 ${y}H${width - 4}`} stroke="currentColor" strokeDasharray="3 4" opacity=".22" />
      ))}
      <polyline points={coords.join(" ")} stroke="currentColor" fill="none" strokeLinejoin="round" strokeLinecap="round" strokeWidth="2" vectorEffect="non-scaling-stroke" />
      {large && coords.map(([x, y], index) => (
        <circle key={index} cx={x} cy={y} r={selected === index ? 5 : 3.5} fill={selected === index ? "var(--color-accent)" : "currentColor"} stroke="var(--color-bg)" strokeWidth="1.5" />
      ))}
    </svg>
  );
}

function RatingHistory({ points }: { points: number[] }) {
  const keyHelp = useId();
  const [index, select] = useState(points.length - 1);
  const games = points.length - 1;
  const net = points[games] - points[0];
  return (
    <div className="rounded-xl border border-line bg-bg/60 p-3 sm:p-4">
      <div className="mb-3 flex items-baseline justify-between gap-2 text-sm">
        <p className="font-semibold">Elo over {games === 1 ? "one game" : `the last ${games} games`}</p>
        <span className={cn("tabular-nums", net > 0 ? "text-success" : net < 0 ? "text-danger-soft" : "text-muted")}>
          {net > 0 ? "+" : ""}{net}
        </span>
      </div>
      <div className="relative">
        <EloLine points={points} selected={index} />
        <span className="sr-only" id={keyHelp}>
          Use the left and right arrows to move between games. Home and End jump to the start and latest game.
        </span>
        <div
          className="absolute inset-0 flex"
          role="group"
          aria-label="Inspect Elo by game"
          aria-describedby={keyHelp}
        >
          {points.map((value, i) => (
            <button
              key={i} type="button"
              aria-label={`${i ? "After game " + i : "Starting rating"}, ${value} Elo`}
              aria-pressed={i === index}
              tabIndex={i === index ? 0 : -1}
              onKeyDown={e => {
                const target = e.key === "ArrowRight" ? Math.min(i + 1, games)
                  : e.key === "ArrowLeft" ? Math.max(0, i - 1)
                  : e.key === "Home" ? 0
                  : e.key === "End" ? games
                  : null;
                if (target === null) return;
                e.preventDefault();
                e.currentTarget.parentElement?.querySelectorAll("button")[target]?.focus();
              }}
              className={cn("min-w-0 flex-1 rounded-sm first:grow-[0.55] last:grow-[0.55] hover:bg-white/5", i === index && "bg-white/5")}
              onClick={() => select(i)} onFocus={() => select(i)} onPointerEnter={() => select(i)}
            />
          ))}
        </div>
      </div>
      <div className="mt-2 flex justify-between text-xs tabular-nums text-muted">
        <span>Start {points[0]}</span>
        <span aria-live="polite" className="font-medium text-fg">
          {index ? `Game ${index}` : "Start"} · {points[index]} Elo
        </span>
        <span>Now {points[games]}</span>
      </div>
    </div>
  );
}

export function LadderDetail({ row, rank, duel, viewer, progress, past, locate, dismiss }: {
  row: Entry;
  rank: number | null;
  duel: boolean;
  viewer: string | null;
  progress: string;
  past?: { key: string; label: string };
  locate?: () => void;
  dismiss: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  const career = "rating" in row;
  const history = `/inhouse/history${duel ? "/duels" : ""}?player=${encodeURIComponent(row.userId)}${career ? "" : "&ladder=month" + (past ? "&month=" + past.key : "")}`;
  const stats = [
    ["Record", `${row.wins}W · ${row.losses}L`],
    ["Win rate", `${Math.round(row.winRate * 100)}%`],
    ...(career ? [
      ["Peak Elo", row.peak],
      ["Streak", row.streak ? Math.abs(row.streak) + (row.streak > 0 ? "W" : "L") : "—"],
    ] : [["Games", row.games], ["Elo change", row.eloNet == null ? "—" : (row.eloNet > 0 ? "+" : "") + row.eloNet]]),
  ];
  return (
    <dialog ref={ref} aria-label={`Ladder details for ${row.name}`}
      onCancel={dismiss}
      onClick={e => { if (e.target === e.currentTarget) dismiss(); }}
      className="fixed inset-0 m-auto max-h-[90dvh] w-[calc(100%-1.5rem)] max-w-md overscroll-contain rounded-2xl border border-line bg-surface p-0 text-fg shadow-2xl backdrop:bg-black/65 backdrop:backdrop-blur-sm">
      <div className="flex items-center gap-3 border-b border-line bg-surface-2/60 p-4">
        <Avatar name={row.name} src={row.avatar} size={44} />
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium text-accent">{duel ? "1v1 mid" : career ? "5v5 · All time" : `5v5 · ${past?.label ?? "This month"}`} · <span className="whitespace-nowrap">{rank ? "Rank #" + rank : "Unranked"}</span></p>
          <p className="font-display text-2xl font-semibold [overflow-wrap:anywhere]">{row.name}</p>
        </div>
        <button type="button" onClick={dismiss} className={buttonClasses("secondary","sm","min-h-11")}>Close</button>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-x-3 border-b border-line px-4 text-sm">
        <p className="py-2.5 tabular-nums text-muted">
          {career && <span className="font-semibold text-fg">{row.rating} Elo · </span>}
          {progress}
        </p>
        {locate && (
          <button type="button" onClick={locate} className="min-h-11 text-info hover:underline">
            Show on ladder →
          </button>
        )}
      </div>
      <div className="space-y-4 p-4">
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {stats.map(([label, value]) => (
            <div key={label}>
              <dt className="text-xs text-muted">{label}</dt>
              <dd className="font-display text-lg font-medium tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
        {career && row.recentElo && <RatingHistory points={row.recentElo} />}
        {career && (
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <p>Recent games <span className="text-xs text-muted">· newest first</span></p>
            <FormStrip form={row.form} size={5} />
          </div>
        )}
        <div className="flex flex-wrap gap-2 border-t border-line pt-4">
          <Link href={history} className={buttonClasses("accent","md","grow")}>{duel ? "1v1 results" : "All 5v5 games"} →</Link>
          <Link href={`/players/${row.userId}`} className={buttonClasses("secondary","md","grow")}>Player profile</Link>
          {viewer && viewer !== row.userId && (
            <Link href={history + "&mine=1"} className={buttonClasses("ghost","md","grow text-info")}>Games we both played</Link>
          )}
          <div className="flex w-full flex-wrap items-center justify-between gap-x-3">
            <span className="text-xs text-muted">Link to this player on the ladder</span>
            <CopyPostLink path={ladderReturnHref({ player: row.userId, monthly: !career, month: past?.key, q: "", mine: false }, duel)} title={row.name + " on the ladder"} />
          </div>
        </div>
      </div>
    </dialog>
  );
}
