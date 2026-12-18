"use client";

import { useState } from "react";
import { useSearchParams } from "next/navigation";
import { signInHref } from "@/lib/sign-in";
import { TV_PLANS_PATH } from "@/lib/tv-selection";
import { hasPrimary } from "@/lib/tv-plans";
import Link from "@/components/app-link";
import { LocalTime } from "@/components/local-time";
import { Button, Card, LinkArrow, SectionTitle, TeamCrest, textLink } from "@/components/ui";
import type { CastListing } from "@/lib/cast-planning";
import { streamKindLabel } from "@/lib/match-stream";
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
            Rooting guide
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

export function Fixtures({ fixtures, plans, liveIds, signedIn, enabled, teamOrder }: {
  signedIn: boolean; enabled: boolean;
  teamOrder: GuideOrder;
  fixtures: TvFixture[];
  plans: Record<string, CastListing>;
  liveIds: Set<string>;
}) {
  const values = useSearchParams().getAll("plans");
  const filter = enabled && values.length === 1 ? values[0] : "";
  const personal = filter === "mine";
  const [limit, setLimit] = useState(PAGE_SIZE);
  function selectFilter(value: string) {
    const url = new URL(window.location.href);
    if (value) url.searchParams.set("plans", value);
    else url.searchParams.delete("plans");
    window.history.replaceState(null, "", url.href);
    setLimit(PAGE_SIZE);
  }
  // Channels can go live before kickoff. Keep the viewer's cast and
  // reminder controls reachable until the planning window actually closes.
  const saved = (id: string) => plans[id]?.watching || plans[id]?.ownKind;
  const upcoming = fixtures.filter(({ id }) => !liveIds.has(id) || saved(id));
  if (!upcoming.length && !personal) return null;
  const open = upcoming.filter(({ id }) => !liveIds.has(id) && plans[id] && !hasPrimary(plans[id]));
  const wanted = open.filter(({ id }) => plans[id].interested > 0)
    .sort((a, b) => plans[b.id].interested - plans[a.id].interested);
  // Filter the whole loaded schedule before paging. A saved match may be
  // weeks away, and switching filters must not reload a playing stream.
  const tabs = [
    { value: "", label: "All", rows: upcoming },
    { value: "mine", label: "My plans", rows: upcoming.filter(({ id }) => saved(id)) },
    { value: "planned", label: "Planned casts", rows: upcoming.filter(({ id }) => hasPrimary(plans[id])) },
    { value: "open", label: "Open for casting", rows: open },
    { value: "requested", label: "Most requested", rows: wanted },
  ].filter(tab => tab.rows.length || (personal && tab.value === "mine"));
  const current = tabs.find((tab) => tab.value === filter) ?? tabs[0];
  const rows = current.rows.slice();
  if (teamOrder.enabled && current.value !== "requested") {
    rows.sort((a, b) => Number(teamOrder.matches.has(b.id)) - Number(teamOrder.matches.has(a.id)));
  }
  const request = (current.value === "" || current.value === "open") && wanted[0];
  return (
    <section id="tv-schedule" className="min-w-0 scroll-mt-24 space-y-3">
      <SectionTitle aside={<Link className={textLink()} href="/schedule">Full schedule <LinkArrow /></Link>}>
        On the schedule
      </SectionTitle>
      {upcoming.some(({ id }) => plans[id]) && (
        <p className="text-sm text-muted">
          Players provide the streams. Choose <strong className="text-fg">Cast or follow</strong> to volunteer
          or select <strong className="text-fg">I’m interested</strong> to request coverage.
          {current.value === "requested" && " Showing games without a primary caster, most requests first."}
        </p>
      )}
      {request && (
        <div data-tv-requested={request.id} className="flex flex-wrap items-center justify-between gap-x-3 rounded-xl border border-accent/30 bg-accent/5 px-4 py-2 text-sm">
          <div className="min-w-0">
            <p className="text-xs font-semibold text-accent">Primary caster needed · {plans[request.id].interested} interested</p>
            <p className="font-semibold">{request.home.name} vs {request.away.name}</p>
            <p className="text-xs text-muted">
              <LocalTime ts={Date.parse(request.scheduledAt)} variant="full" initial={request.scheduledLabel} />
              {!!plans[request.id].casters.length && " · Backup coverage from " + plans[request.id].casters.map(c => c.name).join(", ")}
            </p>
          </div>
          <Link href={`/matches/${request.id}#cast-plans`} className={textLink("inline-flex min-h-11 items-center")}>
            Volunteer to cast →
          </Link>
        </div>
      )}
      {liveIds.size <= 1 && rows.length > 1 && current.value !== "requested" && <TeamOrder order={teamOrder} />}
      {tabs.length > 1 && (
        <div role="group" aria-label="Filter broadcasts" className="flex flex-wrap gap-2">
          {tabs.map((tab) => (
            <Button key={tab.label} size="sm" className="min-h-11" variant={current === tab ? "primary" : "secondary"}
              aria-pressed={current === tab} onClick={() => selectFilter(tab.value)}>
              {tab.label} ({tab.rows.length})
            </Button>
          ))}
        </div>
      )}
      {!current.rows.length && (
        <Card className="space-y-1 p-4 text-sm text-muted" data-tv-no-plans>
          {!signedIn ? (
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
      {current.rows.length > 0 && <Card className="divide-y divide-line-soft overflow-hidden">
        {rows.slice(0, limit).map(({ home, away, scheduledAt, scheduledLabel, round, id, bestOf }) => {
          const plan = plans[id];
          return (
            <div key={id} className="px-3 py-2 hover:bg-surface-2 sm:px-4">
              <Link href={`/matches/${id}` + (liveIds.has(id) ? "#streams" : "")} className="block space-y-2 py-2">
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-muted">
                  <LocalTime ts={Date.parse(scheduledAt)} variant="full" initial={scheduledLabel} />
                  {teamOrder.matches.has(id) && <span className="text-accent">★ Pinned</span>}
                  <span>{round} · Bo{bestOf}</span>
                </div>
                <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 text-sm font-semibold [overflow-wrap:anywhere]">
                  <span className="flex min-w-0 items-center gap-2">
                    <TeamCrest name={home.name} seed={home.id} logoUrl={home.logoUrl} size={32} />{home.name}
                  </span>
                  <span className="text-xs uppercase text-muted">vs</span>
                  <span className="flex min-w-0 items-center justify-end gap-2 text-right">
                    {away.name}<TeamCrest name={away.name} seed={away.id} logoUrl={away.logoUrl} size={32} />
                  </span>
                </div>
              </Link>
              {plan && (
                <Link href={`/matches/${id}#cast-plans`} data-tv-plan={id}
                  className="flex min-h-11 flex-wrap items-center justify-between gap-x-3 text-xs text-muted [overflow-wrap:anywhere]">
                  <span className="min-w-0">
                    {liveIds.has(id) ? "Live coverage started" : plan.casters.length
                      ? (hasPrimary(plan) ? "Planned · " : "Primary caster needed · ") +
                        plan.casters.map((caster) => caster.name + " (" + streamKindLabel(caster.kind) + (caster.backup ? ", backup" : "") + ")").join(", ")
                      : "Open for casting"}
                    {plan.interested > 0 && " · " + plan.interested + " interested"}
                  </span>
                  <span className={textLink("inline-flex items-center gap-1")}>
                    {[plan.ownKind && (plan.ownBackup ? "My backup cast" : "My cast"), (plan.reminder || plan.liveReminder || plan.openingReminder) && "Reminder on"].filter(Boolean).join(" · ") ||
                      (plan.watching ? "Following" : "Cast or follow")}
                    <LinkArrow />
                  </span>
                </Link>
              )}
            </div>
          );
        })}
      </Card>}
      {current.rows.length > limit && (
        <Button variant="secondary" size="sm" onClick={() => setLimit(limit + PAGE_SIZE)}>
          Show {Math.min(PAGE_SIZE, current.rows.length - limit)} more
        </Button>
      )}
    </section>
  );
}
