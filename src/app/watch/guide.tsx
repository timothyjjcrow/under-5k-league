"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { signInHref } from "@/lib/sign-in";
import { tvPath } from "@/lib/tv-discovery";
import { TV_PLANS_PATH } from "@/lib/tv-selection";
import { hasPrimary } from "@/lib/tv-plans";
import Link from "@/components/app-link";
import { ViewerActions } from "@/components/viewer-actions";
import { WatchLink } from "@/components/watch-link";
import { LocalTime } from "@/components/local-time";
import { Matchup } from "@/components/matchup";
import { Button, Card, LinkArrow, SectionTitle, TeamCrest, buttonClasses, textLink } from "@/components/ui";
import type { CastListing } from "@/lib/cast-planning";
import { streamKindLabel } from "@/lib/match-stream";
import { upcomingPath } from "./tv-nav";
import type { TvFixture, TvGuide } from "@/lib/tv-guide";
import { TeamOrder, type GuideOrder } from "./guide-order";

export function Standings({ groups, rootingHref }: Pick<TvGuide, "groups" | "rootingHref">) {
  if (!groups.length) return null;
  return (
    <section data-tv-standings className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <SectionTitle>Standings</SectionTitle>
        {rootingHref && (
          <Link href={rootingHref} className={textLink("inline-flex min-h-11 items-center text-sm")}>
            Who should I root for?
          </Link>
        )}
      </div>
      {groups.map(({ label, rows }) => (
        <Card key={label} className="overflow-hidden">
          <table className="w-full text-left text-sm tabular-nums">
            <caption className="bg-surface-2 px-3 py-2 text-left font-semibold">{label}</caption>
            <thead className="text-xs text-muted">
              <tr>
                <th scope="col" className="px-3 py-2">#</th>
                <th scope="col">Team</th>
                <th scope="col" className="whitespace-nowrap px-2 text-center">W–D–L</th>
                <th scope="col" className="pr-3 text-right">Pts</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.id} className="border-t border-line-soft">
                  <td className="px-3 text-muted">{row.place}</td>
                  <th scope="row" className="font-medium">
                    <Link href={`/teams/${row.id}`} className="flex min-h-11 items-center gap-2 py-1 hover:text-accent [overflow-wrap:anywhere]">
                      <TeamCrest name={row.name} seed={row.id} logoUrl={row.logoUrl} size={25} />
                      {row.name}{row.withdrawn ? " (withdrawn)" : ""}
                    </Link>
                  </th>
                  <td className="whitespace-nowrap px-2 text-center text-muted">{row.wins}–{row.draws}–{row.losses}</td>
                  <td className="pr-3 text-right font-semibold">{row.points}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ))}
    </section>
  );
}

const PAGE_SIZE = 6;

export function Fixtures({ fixtures, plans, liveIds, viewerId, enabled, teamOrder }: {
  viewerId?: string; enabled: boolean;
  teamOrder: GuideOrder;
  fixtures: TvFixture[];
  plans: Record<string, CastListing>;
  liveIds: Set<string>;
}) {
  const params = useSearchParams();
  const values = params.getAll("plans");
  const target = params.get("match");
  const filter = enabled && values.length === 1 ? values[0] : "";
  const personal = filter === "mine";
  const [limit, setLimit] = useState(PAGE_SIZE);
  function selectFilter(value: string) {
    const url = new URL(window.location.href);
    if (value) url.searchParams.set("plans", value);
    else {
      url.searchParams.delete("plans");
      if (url.hash !== "#tv-schedule") url.searchParams.set("tab", "upcoming");
    }
    window.history.replaceState(null, "", url.href);
    setLimit(PAGE_SIZE);
  }
  // Channels can go live before kickoff. Keep the viewer's cast and
  // reminder controls reachable until the planning window actually closes.
  const saved = (id: string) => plans[id]?.watching || plans[id]?.ownKind;
  const upcoming = fixtures.filter(({ id }) => !liveIds.has(id) || saved(id));

  const open = upcoming.filter(({ id }) => !liveIds.has(id) && plans[id] && !hasPrimary(plans[id]));
  const wanted = open.filter(({ id }) => plans[id].interested > 0)
    .sort((a, b) => plans[b.id].interested - plans[a.id].interested);
  // Filter the whole loaded schedule before paging. A saved match may be
  // weeks away, and switching filters must not reload a playing stream.
  const tabs = [
    { value: "", label: "All", rows: upcoming },
    { value: "teams", label: "My teams", rows: upcoming.filter(({ id }) => teamOrder.matches.has(id)) },
    { value: "mine", label: "My plans", rows: upcoming.filter(({ id }) => saved(id)) },
    { value: "planned", label: "Planned casts", rows: upcoming.filter(({ id }) => hasPrimary(plans[id])) },
    // Preserve saved caster views without duplicating Studio controls.
    ...(filter === "open" ? [{ value: "open", label: "Open for casting", rows: open }] : []),
    ...(filter === "requested" ? [{ value: "requested", label: "Most requested", rows: wanted }] : []),
  ].filter(tab => !tab.value || tab.rows.length || (personal && tab.value === "mine"));
  const current = tabs.find((tab) => tab.value === filter) ?? tabs[0];
  const rows = current.rows.slice();
  if (teamOrder.enabled && current.value !== "requested") {
    rows.sort((a, b) => Number(teamOrder.matches.has(b.id)) - Number(teamOrder.matches.has(a.id)));
  }
  // A viewer returning from sign-in or Discord should see the same series,
  // even if it's several pages away or their pinned teams moved up.
  if (target) rows.sort((a, b) => Number(b.id === target) - Number(a.id === target));
  return (
    <section id="tv-schedule" className="min-w-0 scroll-mt-24 space-y-3">
      <SectionTitle aside={<Link className={textLink()} href="/schedule">Full schedule <LinkArrow /></Link>}>
        On the schedule
      </SectionTitle>
      {rows.length > 1 && current.value !== "requested" && current.value !== "teams" && <TeamOrder order={teamOrder} />}
      {tabs.length > 1 && (
        <div role="group" aria-label="Filter broadcasts" className="flex flex-wrap gap-2">
          {tabs.map((tab) => (
            <Button key={tab.label} size="sm" className="min-h-11" variant={current === tab ? "selected" : "secondary"}
              aria-pressed={current === tab} onClick={() => selectFilter(tab.value)}>
              {tab.label} ({tab.rows.length})
            </Button>
          ))}
        </div>
      )}
      {!viewerId && current.rows.some(({ id }) => plans[id] && !liveIds.has(id)) && (
        <Link href={signInHref(upcomingPath + "#tv-schedule")} className={textLink("inline-flex min-h-11 items-center text-sm")}>
          Sign in to ask for a stream or get reminders →
        </Link>
      )}
      {!current.rows.length && (
        <Card className="space-y-1 p-4 text-sm text-muted" data-tv-no-plans>
          {!personal ? <p>No upcoming games yet. Check the full schedule for new fixtures.</p> : !viewerId ? (
            <Link href={signInHref(TV_PLANS_PATH)} className={textLink("inline-flex min-h-11 items-center")}>
              Sign in to see your casts and reminders →
            </Link>
          ) : <>
            <h3 className="font-semibold text-fg">No upcoming casts or reminders</h3>
            {upcoming.length ? (
              <button type="button" className={textLink("min-h-11")} onClick={() => selectFilter("")}>
                Browse all upcoming matches →
              </button>
            ) : <p>Check the full schedule for new fixtures.</p>}
          </>}
        </Card>
      )}
      {current.rows.length > 0 && <div className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(24rem,100%),1fr))]">
        {rows.slice(0, limit).map(({ home, away, scheduledAt, scheduledLabel, round, id, bestOf }) => {
          const plan = plans[id]?.scheduledAt === scheduledAt ? plans[id] : undefined;
          const live = liveIds.has(id);
          const needs = !live && plan && !hasPrimary(plan);
          return (
            <article key={id} aria-label={home.name + " vs " + away.name} id={"tv-plan-" + id}
              className="flex min-w-0 scroll-mt-28 flex-col overflow-hidden rounded-[var(--radius)] border border-line-soft bg-surface transition-colors has-[>a:hover]:border-info/50">
              <Link href={`/matches/${id}` + (liveIds.has(id) ? "#streams" : "")}
                className="flex flex-1 flex-col gap-3 px-3 pb-4 pt-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-info/60 sm:px-4">
                <span className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs text-muted">
                  <span>{round} · Bo{bestOf}</span>
                  {teamOrder.matches.has(id) && <span className="text-accent">★ Pinned</span>}
                </span>
                <Matchup home={home} away={away}>
                  <span className="font-display text-xl text-muted">vs</span>
                  <LocalTime ts={Date.parse(scheduledAt)} variant="full" initial={scheduledLabel}
                    className="mt-1 max-w-28 text-balance text-xs leading-snug text-fg" />
                </Matchup>
              </Link>
              {plan ? (
                <div data-tv-plan={id} data-tv-requested={needs && plan.interested ? id : undefined}
                  className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-line-soft bg-surface-2/40 px-3 py-1.5 text-xs text-muted [overflow-wrap:anywhere] sm:px-4">
                  <div className="min-w-0">
                    <p>
                      {live ? "Live coverage started" : !needs
                        ? "Planned · " + plan.casters.map(c => c.name + " (" + streamKindLabel(c.kind) + (c.backup ? ", backup" : "") + ")").join(", ")
                        : "No streamer yet"}
                      {plan.interested > 0 && " · " + plan.interested + " interested"}
                    </p>
                    {needs && !!plan.casters.length && <p>Backup from {plan.casters.map(c => c.name).join(", ")}</p>}
                    {(plan.watching || plan.ownKind) && <p className="font-semibold text-accent">
                      {[plan.ownKind && (plan.ownBackup ? "My backup cast" : "My cast"), plan.watching && "Following",
                        plan.liveReminder && "Live alert on", plan.reminder && "Kickoff reminder on", plan.openingReminder && "Caster reminder on"
                      ].filter(Boolean).join(" · ")}
                    </p>}
                  </div>
                  {live && <WatchLink className={buttonClasses("danger", "sm")} href={tvPath(id)}>Watch live</WatchLink>}
                  <ViewerActions listing={plan} viewerId={viewerId} live={live}
                    signInHere={false}
                    returnTo={"/watch?tab=upcoming&match=" + encodeURIComponent(id) + "#tv-plan-" + encodeURIComponent(id)} />
                </div>
              ) : enabled && (
                <div className="flex flex-wrap items-center justify-between gap-x-4 border-t border-line-soft bg-surface-2/40 px-3 text-xs text-muted sm:px-4">
                  <span>No verified broadcast</span>
                  <Link href={"/watch/studio?match=" + encodeURIComponent(id)} className={textLink("inline-flex min-h-11 items-center")}>
                    Stream this match →
                  </Link>
                </div>
              )}
            </article>
          );
        })}
      </div>}
      {current.rows.length > limit && (
        <Button variant="secondary" size="sm" onClick={() => setLimit(limit + PAGE_SIZE)}>
          Show {Math.min(PAGE_SIZE, current.rows.length - limit)} more
        </Button>
      )}
    </section>
  );
}
