"use client";

import { useRef, type ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import Link from "@/components/app-link";
import { useFollows } from "@/components/follows";
import { TeamCrest, textLink } from "@/components/ui";
import { cn } from "@/lib/utils";

type Team = { id: string; name: string; logoUrl: string | null };

type Series = {
  id: string;
  teams: string[];
  group: string | null;
  live: boolean;
  mine: boolean;
  atStake: boolean;
};

// Leave the match cards and their check-in / prediction forms mounted when
// switching groups. Only the visible subset changes.
export function SlateBrowser({
  teams, series, children,
}: {
  teams: Team[];
  series: Series[];
  children: ReactNode[];
}) {
  const { followed, toggle, signedIn } = useFollows("teams");
  const pinned = teams.filter(t => followed.includes(t.id)).map(t => t.id);
  const filter = useSearchParams().get("slate") ?? "all";
  function setFilter(next: string) {
    const url = new URL(window.location.href);
    if (next === "all") url.searchParams.delete("slate");
    else url.searchParams.set("slate", next);
    window.history.replaceState(null, "", url);
  }
  const dialog = useRef<HTMLDialogElement>(null);
  const groups = Array.from(new Set(series.flatMap(m => m.group ? [m.group] : []))).sort();
  const follows = (m: Series) => m.teams.some(id => pinned.includes(id));
  // Always lead with the viewer's own fixture and live series. A pinned
  // fixture sorts first among the remaining games, preserving the forms.
  const priority = (m: Series) => m.mine ? 0 : m.live ? 1 : follows(m) ? 2 : 3;
  const ordered = series.map((m, i) => ({ m, i })).sort((a, b) => priority(a.m) - priority(b.m));
  const filters = [
    { id: "all", label: "All", count: series.length },
    { id: "live", label: "Live", count: series.filter(m => m.live).length },
    { id: "race", label: "Playoff stakes", count: series.filter(m => m.atStake).length },
    ...(groups.length > 1 ? groups.map(group => ({
      id: "group-" + group, label: "Group " + group,
      count: series.filter(m => m.group === group).length,
    })) : []),
    { id: "following", label: "★ Following", count: series.filter(follows).length },
  ].filter(item => item.count > 0 && !(item.id === "race" && item.count === series.length));
  const selected = filters.find(item => item.id === filter) ?? filters[0];
  function visible(m: Series) {
    switch (selected.id) {
      case "all": return true;
      case "live": return m.live;
      case "race": return m.atStake;
      case "following": return follows(m);
      default: return selected.id === "group-" + m.group;
    }
  }
  // An odd tile out takes the whole row: its two sides stay centred in it.
  const last = selected.count % 2 === 1 && selected.count > 1
    ? ordered.findLast(({ m }) => visible(m))?.m.id : null;
  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
        {filters.length > 1 && (
          <>
          <select
            aria-label="Show matches"
            className="h-11 min-w-0 max-w-52 flex-1 rounded-lg border border-line bg-surface-2 px-2 text-base font-medium sm:hidden"
            value={selected.id}
            onChange={event => setFilter(event.target.value)}
          >
            {filters.map(item => (
              <option key={item.id} value={item.id}>
                {item.id === "all" ? "All matches" : item.label} ({item.count})
              </option>
            ))}
          </select>
          <div role="group" aria-label="Show matches" className="hidden flex-wrap gap-1 sm:flex">
            {filters.map(item => (
              <button
                key={item.id}
                type="button"
                aria-pressed={item.id === selected.id}
                onClick={() => setFilter(item.id)}
                className={cn("inline-flex min-h-11 items-center gap-1.5 rounded-lg px-2 font-medium transition-colors sm:min-h-9 sm:px-3",
                  item.id === selected.id ? "bg-accent/15 text-accent" : "text-muted hover:bg-surface-2 hover:text-fg")}
              >
                {item.label}
                <span className="text-xs tabular-nums">{item.count}</span>
              </button>
            ))}
          </div>
          </>
        )}
        <button
          type="button" aria-haspopup="dialog"
          onClick={() => dialog.current?.showModal()}
          className="ml-auto inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-md px-1 text-sm font-medium text-info hover:underline sm:min-h-9"
        >
          <span aria-hidden className="text-lg text-accent">{pinned.length ? "★" : "☆"}</span>
          {pinned.length ? "Teams you follow" : "Follow teams"}
        </button>
      </div>
      <dialog ref={dialog} aria-label="Follow teams"
        className="fixed inset-0 m-auto w-[calc(100%-2rem)] max-w-xl overflow-hidden rounded-2xl border border-line bg-surface p-0 text-fg shadow-2xl backdrop:bg-black/65 backdrop:backdrop-blur-sm"
        onClick={e => { if (e.target === e.currentTarget) dialog.current?.close(); }}
      >
        <div className="flex max-h-[80dvh] flex-col">
          <div className="flex items-center justify-between gap-3 border-b border-line-soft p-4">
            <div>
              <p className="font-display text-xl font-semibold">Follow teams</p>
              <p className="mt-1 text-xs text-muted">Their matches come first here. {signedIn
                ? <>Turn on alerts from a team’s page or <Link href="/me/following#settings" className={textLink()}>Following</Link>.</>
                : "Kept on this device. Sign in to get alerts too."}</p>
            </div>
            <button type="button" onClick={() => dialog.current?.close()} className="min-h-11 rounded-lg bg-accent px-4 font-semibold text-bg hover:bg-amber-300">Done</button>
          </div>
          <div className="grid gap-2 overflow-auto overscroll-contain p-3 sm:grid-cols-2">
            {teams.map(team => {
              const active = pinned.includes(team.id);
              return (
                <button key={team.id} type="button" aria-pressed={active} onClick={() => toggle(team.id, team.name)}
                  className={cn("flex min-h-12 items-center gap-3 rounded-lg border p-2.5 text-left text-sm font-medium hover:bg-surface-2",
                    active ? "border-accent/60 bg-accent/5" : "border-line")}>
                  <TeamCrest seed={team.id} name={team.name} logoUrl={team.logoUrl} size={28} />
                  <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">{team.name}</span>
                  <span aria-hidden className={cn("text-xl", active ? "text-accent" : "text-muted")}>{active ? "★" : "☆"}</span>
                </button>
              );
            })}
          </div>
        </div>
      </dialog>
      <ul data-slate-size={selected.count} className={cn("grid gap-3", selected.count > 1 && "@2xl:grid-cols-2",
        selected.count % 3 === 0 && "@4xl:grid-cols-3")}>
        {ordered.map(({ m, i }) => (
          <li
            key={m.id}
            hidden={!visible(m)}
            className={cn("relative min-w-0 [&>div]:h-full",
              m.id === last && "@2xl:col-span-2", m.id === last && selected.count % 3 === 0 && "@4xl:col-span-1", follows(m) && "[&>div]:border-accent/60")}
          >
            {children[i]}
            {follows(m) && <span className="pointer-events-none absolute right-2.5 top-1 text-base text-accent">
              <span aria-hidden>★</span><span className="sr-only">You follow a team in this match</span>
            </span>}
          </li>
        ))}
      </ul>
    </>
  );
}
