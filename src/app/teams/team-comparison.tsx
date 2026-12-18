"use client";

import { SiteResult } from "@/components/tv-spoilers";
import { PointsChart } from "./points-chart";
import { Fragment } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "@/components/app-link";
import { CopyPostLink } from "@/components/copy-post-link";
import { useTeamPins } from "@/components/team-pins";
import { useInteractive } from "@/components/use-interactive";
import { TeamCrest, buttonClasses, textLink } from "@/components/ui";
import { cn } from "@/lib/utils";
import { SAVE_LIST_CONTEXT_EVENT } from "@/lib/navigation-context";
import { comparisonPath, selectPair, type ComparisonTeam, type WeeklyRecord } from "./compare-data";

type Side = ComparisonTeam & { weeks: WeeklyRecord[] };

export function CompareToggle({ active }: { active: boolean }) {
  const router = useRouter();
  const params = useSearchParams();
  // Copy the directory's current filters so opening a comparison doesn't
  // throw away the roster search or change its layout.
  function target(search: string) {
    const query = new URLSearchParams(search);
    if (active) {
      query.delete("compare");
      query.delete("against");
      query.delete("compareWeek");
    } else query.set("compare", "auto");
    return `/teams${query.size ? "?" + query : ""}${active ? "" : "#compare-teams"}`;
  }
  const href = target(params.toString());
  return (
    <Link
      href={href}
      onNavigate={event => {
        window.dispatchEvent(new Event(SAVE_LIST_CONTEXT_EVENT));
        const current = target(window.location.search);
        if (href !== current) {
          event.preventDefault();
          router.push(current);
        }
      }}
      aria-label={active ? "Close comparison" : "Compare teams"}
      className={active ? textLink("inline-flex min-h-11 items-center px-2 text-sm") : buttonClasses("secondary", "sm", "min-h-11")}
    >
      {active ? "Close" : <><span aria-hidden className="text-lg leading-none">⇄</span>Compare teams</>}
    </Link>
  );
}

const colors = ["text-info", "text-accent"];

export function TeamComparison({ teams, seasonId, viewerTeamId }: {
  teams: Side[]; seasonId: string; viewerTeamId?: string;
}) {
  const params = useSearchParams();
  const { pinned } = useTeamPins(seasonId);
  const interactive = useInteractive();
  const pair = selectPair(teams, params.get("compare"), params.get("against"),
    viewerTeamId ? [viewerTeamId, ...pinned] : pinned);
  if (!pair) return null;
  const [first, second] = pair;
  const weeks = first.weeks;
  const selected = weeks.findIndex(w => String(w.week) === params.get("compareWeek"));
  const index = selected === -1 ? weeks.length - 1 : selected;
  const path = comparisonPath(first.id, second.id, weeks[index]?.week);
  const requested = params.get("compare");
  const missingTeam = (requested && requested !== "auto" && requested !== first.id) ||
    (params.has("against") && params.get("against") !== second.id);
  const missingWeek = params.has("compareWeek") && selected === -1;

  function setWeek(week: number) {
    const url = new URL(window.location.href);
    url.searchParams.set("compareWeek", String(week));
    window.history.replaceState(null, "", url);
  }

  function pick(left: string, right: string) {
    const url = new URL(window.location.href);
    url.searchParams.set("compare", left);
    url.searchParams.set("against", right);
    window.history.replaceState(null, "", url);
  }

  return (
    <section id="compare-teams" aria-label="Team comparison" className="scroll-mt-20 rounded-2xl border border-line bg-surface">
      <div className="flex flex-wrap items-center gap-x-3 border-b border-line px-3 sm:px-5">
        <h2 className="mr-auto py-3 font-display text-lg font-semibold sm:text-xl">Compare teams</h2>
        <CopyPostLink key={path} path={path} title={first.name + " vs " + second.name} />
        <CompareToggle active />
      </div>
      {(missingTeam || missingWeek) && (
        <p role="status" className="px-3 pt-3 text-sm text-accent sm:px-5">
          {missingTeam && "That pairing is unavailable this season. Choose two teams below. "}
          {missingWeek && (weeks.length ? "The requested week has no results. Showing the latest week." : "This season has no results yet.")}
        </p>
      )}
      <div className="grid gap-3 p-3 sm:p-5 lg:grid-cols-2 lg:gap-9">
        <div className="min-w-0">
          <div className="flex items-center gap-1.5">
            {pair.map((team, i) => (
              <Fragment key={i}>
                {i === 1 && (
                  <button type="button" aria-label="Swap teams" title="Swap teams" onClick={() => pick(second.id, first.id)}
                    className="size-11 shrink-0 rounded-lg text-xl text-muted hover:bg-surface-2 hover:text-fg">⇄</button>
                )}
                <div className={cn("min-w-0 flex-1", colors[i])}>
                <select aria-label={i ? "Second team" : "First team"} value={team.id}
                  disabled={!interactive}
                  className="min-h-11 w-full truncate rounded-lg border border-line bg-surface-2 px-1 text-base font-medium sm:px-3"
                  onChange={e => pick(i ? first.id : e.target.value, i ? e.target.value : second.id)}>
                  {teams.map(t => <option key={t.id} value={t.id} disabled={t === pair[1 - i]}>{t.name}</option>)}
                </select>
                </div>
              </Fragment>
            ))}
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2">
            {pair.map((team, i) => (
              <Link key={team.id} href={`/teams/${team.id}`}
                className={cn("flex min-w-0 flex-col items-center gap-2 rounded-xl border px-2 py-2 text-center hover:underline min-[380px]:flex-row min-[380px]:text-left",
                  i ? "border-accent/25 bg-accent/5" : "border-info/25 bg-info/5")}>
                <TeamCrest name={team.name} seed={team.id} logoUrl={team.logoUrl} size={40} fluid className="size-8 text-xs sm:size-10 sm:text-base" />
                <div className="min-w-0">
                  <p className="text-sm font-semibold [overflow-wrap:anywhere]">{team.name}</p>
                  <p className="text-xs text-muted">{team.withdrawn ? "Withdrawn" : team.place ?? "Unranked"}</p>
                </div>
              </Link>
            ))}
          </div>
          <p className="mt-3 text-center text-xs font-medium text-muted">Regular season totals</p>
          <dl className="divide-y divide-line-soft text-sm tabular-nums">
            {[
              ["Series W–D–L", ...pair.map(t => {const r=t.weeks.at(-1);return r ? `${r.wins}–${r.draws}–${r.losses}` : "—";})],
              ["Game diff", ...pair.map(t => {const d=t.weeks.at(-1)?.gameDiff;return d == null ? "—" : d > 0 ? "+" + d : d;})],
              ["Points", ...pair.map(t => t.weeks.at(-1)?.points ?? "—")],
              ["Roster avg MMR", ...pair.map(t => t.mmr ? t.mmr.toLocaleString("en-US") : "—")],
            ].map(([label, a, b]) => (
              <div key={label} className="grid grid-cols-[1fr_auto_1fr] items-center py-1 text-center sm:py-2">
                <dt className="col-start-2 row-start-1 text-xs text-muted">{label}</dt>
                <dd className="col-start-1 row-start-1 font-semibold"><span className="sr-only">{first.name} </span>{a}</dd>
                <dd className="font-semibold"><span className="sr-only">{second.name} </span>{b}</dd>
              </div>
            ))}
          </dl>
        </div>
        {index < 0 ? (
          <p className="self-center text-sm text-muted">Weekly points and match results will appear after the first regular season result.</p>
        ) : (
          <div className="min-w-0">
            <PointsChart sides={pair} index={index} onChange={i => setWeek(weeks[i].week)} />
            <div aria-live="polite" className="mt-2 grid grid-cols-2 gap-2 text-sm">
              {pair.map((team, n) => {
                const record = team.weeks[index];
                return (
                  <div key={team.id} className="min-w-0">
                    <div className={cn("flex flex-wrap items-center gap-x-2 font-semibold",colors[n])}>
                      <span aria-hidden>{n ? "■" : "●"}</span>
                      <span className="min-w-0 flex-1 truncate" title={team.name}>{team.name}</span>
                      <span className="tabular-nums">{record.points} pts</span>
                    </div>
                    {record.series.length ? record.series.map(s => (
                      <Link key={s.id} href={`/matches/${s.id}`}
                        className={textLink("flex min-h-11 flex-wrap items-center gap-x-1 text-xs [overflow-wrap:anywhere]")}>
                        <SiteResult>
                          <strong>{s.score}{s.forfeit ? " · Forfeit" : ""}</strong>
                        </SiteResult>
                        <span>vs {teams.find(t => t.id === s.opponent)?.name} ↗</span>
                      </Link>
                    )) : <p className="mt-1 text-xs text-muted">No final result</p>}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
