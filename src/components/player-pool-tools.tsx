import { useState, type ReactNode } from "react";
import Link from "@/components/app-link";
import { Avatar, HeroList, LinkArrow, RoleBadges, textLink } from "@/components/ui";
import { pubToken, type PoolPageSort, type PoolPlayer, type PoolScoutInfo } from "@/lib/player-pool";
import { pubHasWindow } from "@/lib/pub-stats";
import { parseRoles } from "@/lib/roles";
import { hasText } from "@/lib/utils";
import { parseTeamPins } from "./team-pins";

/** Every player is listed here, the ones "Show all" still hides included.
 * A native select gives keyboard and touch users the same shortcuts. */
export function PoolJump({ shown, sort, onTop, onJump }: {
  shown: PoolPlayer[];
  sort: PoolPageSort;
  onTop: () => void;
  /** Draws every row first, so the chosen one exists to scroll to. */
  onJump: () => void;
}) {
  const size = 15;
  if (shown.length <= size) return null;
  const byMmr = sort === "mmr" || sort === "mmr-low";
  const cue = (p: PoolPlayer) => byMmr && p.mmr > 0 ? String(p.mmr) : p.name.slice(0, 14);
  return (
    <div className="league-select-trigger relative flex h-11 shrink-0 items-center justify-center gap-1 rounded-lg border border-line bg-surface px-1.5 text-xs font-medium text-muted hover:text-fg focus-within:ring-2 focus-within:ring-accent sm:px-3 sm:text-sm">
      <span aria-hidden>Rows<span className="hidden tabular-nums sm:inline"> ({shown.length})</span></span>
      <select
        aria-label="Rows — jump to players or filters"
        title="Jump to a row or return to filters"
        value=""
        className="absolute inset-0 size-full cursor-pointer opacity-0"
        onChange={(event) => {
          const target = event.target.value;
          if (target === "top") return onTop();
          onJump();
          const row = document.getElementById(`pool-row-${target}`);
          row?.scrollIntoView({ block: "start", behavior: "instant" });
          row?.querySelector("a")?.focus({ preventScroll: true });
        }}
      >
        <option disabled value="">Jump to · {shown.length} players</option>
        <option value="top">Search and filters</option>
        <optgroup label={byMmr ? "Rows · Signup MMR" : "Rows · Player names"}>
          {Array.from({ length: Math.ceil(shown.length / size) }, (_, i) => {
            const start = i * size;
            const end = Math.min(start + size, shown.length);
            const first = shown[start];
            const last = shown[end - 1];
            return (
              <option key={first.userId} value={first.userId}>
                {start + 1}{end > start + 1 ? `–${end}` : ""} · {cue(first)}{cue(last) !== cue(first) ? ` – ${cue(last)}` : ""}
              </option>
            );
          })}
        </optgroup>
      </select>
    </div>
  );
}

/** Signup scouting also works before the first league game. Only expose
 * the full career comparison when both rows have public career data. */
export function SavedComparison({ players, scout, careers, now, seasonId }: {
  players: PoolPlayer[];
  scout: PoolScoutInfo;
  careers: Set<string>;
  now: number;
  seasonId: string;
}) {
  // This panel mounts once local bookmarks are available. Keep the pair
  // within this tab so a career comparison returns to the same link,
  // without putting the reader's private shortlist in the directory URL.
  const key = `ggd2l:saved-pair:${seasonId}`;
  const [choice, setChoice] = useState(() => {
    try { return parseTeamPins(sessionStorage.getItem(key)); }
    catch { return []; }
  });
  const first = players.find(p => p.userId === choice[0]) ?? players[0];
  const second = players.find(p => p.userId === choice[1] && p !== first)
    ?? players.find(p => p !== first)!;
  const pair = [first, second];
  function choose(index: number, id: string) {
    const next = pair.map((p, i) => i === index ? id : p.userId);
    setChoice(next);
    try { sessionStorage.setItem(key, JSON.stringify(next)); }
    catch { /* The in-memory choice still works on this page. */ }
  }
  const shared = parseRoles(first.roles).filter(r => parseRoles(second.roles).includes(r));
  const gap = Math.abs(first.mmr - second.mmr);
  const row = (label: string, render: (p: PoolPlayer) => ReactNode) => {
    const values = pair.map(render);
    if (values.every(v => v == null)) return null;
    return (
      <tr className="border-t border-line-soft text-center tabular-nums">
        <td className="px-1 py-2 [overflow-wrap:anywhere]">{values[0] ?? "—"}</td>
        <th scope="row" className="px-1 py-2 font-medium text-muted">{label}</th>
        <td className="px-1 py-2 [overflow-wrap:anywhere]">{values[1] ?? "—"}</td>
      </tr>
    );
  };
  function column(player: PoolPlayer, index: number) {
    return (
      <th scope="col" className="break-words px-1 py-2 [overflow-wrap:anywhere]">
        <span className="flex flex-col items-center gap-2">
          <Avatar name={player.name} src={player.avatar} size={32} className="ring-1 ring-white/20" />
          {players.length > 2 ? (
            <span className="league-select-trigger relative flex min-h-11 w-full max-w-64 items-center justify-center gap-1.5 rounded-lg border border-line bg-surface-2 px-1.5 py-1 text-sm hover:bg-surface-3 focus-within:ring-2 focus-within:ring-accent">
              <span aria-hidden>{player.name}</span>
              <select
                aria-label={`Saved player ${index + 1}`}
                value={player.userId}
                className="absolute inset-0 size-full cursor-pointer text-base opacity-0"
                onChange={e => choose(index, e.target.value)}
              >
                {players.map(p => (
                  <option key={p.userId} value={p.userId} disabled={p === pair[1 - index]}>{p.name}</option>
                ))}
              </select>
            </span>
          ) : <span className="text-sm">{player.name}</span>}
        </span>
      </th>
    );
  }
  return (
    <section aria-label="Saved player comparison" className="rounded-xl border border-line bg-gradient-to-br from-surface-2 to-surface p-2 sm:p-3">
      <div className="flex flex-wrap items-center justify-between gap-x-2 px-1">
        <h3 className="font-display text-lg font-semibold">Side by side</h3>
        {pair.every(p => careers.has(p.userId)) && (
          <Link
            href={`/players/compare?${new URLSearchParams({ a: first.userId, b: second.userId })}`}
            prefetch={false}
            className={textLink("inline-flex min-h-9 items-center gap-1 text-xs font-medium")}
          >
            Compare saved careers <LinkArrow />
          </Link>
        )}
      </div>
      <table aria-label={`${first.name} versus ${second.name}`} className="w-full table-fixed text-xs sm:text-sm">
        <thead>
          <tr>
            {column(first, 0)}
            <th scope="col" className="w-[5rem] text-center font-display text-sm uppercase text-muted sm:w-36">vs</th>
            {column(second, 1)}
          </tr>
        </thead>
        <tbody>
          {row("Signup MMR", p => p.mmr > 0 ? <strong className="font-display text-xl">{p.mmr}</strong> : null)}
          {row("Positions", p => hasText(p.roles) ? <RoleBadges roles={p.roles} labelled className="justify-center" /> : null)}
          {row("Favorites", p => hasText(p.favoriteHeroes) ? <HeroList value={p.favoriteHeroes} size={20} max={3} className="justify-center [overflow-wrap:anywhere]" /> : null)}
          {row("Inhouse", p => {
            const record = scout[p.userId]?.inhouse;
            return record && <span>{record.rank != null ? `${record.rating} · ` : ""}{record.wins}W {record.losses}L</span>;
          })}
          {row("Pubs", p => {
            const pub = scout[p.userId]?.pub;
            return pub && pubHasWindow(pub) ? pubToken(pub, now).replace(/^Pubs /, "") : null;
          })}
        </tbody>
      </table>
      <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-2 border-t border-line-soft py-2 text-xs text-muted">
        {first.mmr > 0 && second.mmr > 0 && <span>{gap ? `${gap} MMR apart` : "Same signup MMR"}</span>}
        {shared.length > 0 && <span className="inline-flex items-center gap-2">Both play <RoleBadges roles={shared.join(",")} labelled /></span>}
      </div>
    </section>
  );
}
