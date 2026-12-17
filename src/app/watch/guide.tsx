import Link from "@/components/app-link";
import { LocalTime } from "@/components/local-time";
import { Card, LinkArrow, SectionTitle, TeamCrest, textLink } from "@/components/ui";
import { formatLeagueMatchTime } from "@/lib/match-time";
import type { CastListing } from "@/lib/cast-planning";
import { streamKindLabel } from "@/lib/match-stream";
import type { TvFixture, TvGuide } from "@/lib/tv-guide";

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

export function Fixtures({ fixtures, plans }: { fixtures: TvFixture[]; plans: Record<string, CastListing> }) {
  if (!fixtures.length) return null;
  return (
    <section id="tv-schedule" className="min-w-0 scroll-mt-24 space-y-3">
      <SectionTitle aside={<Link className={textLink()} href="/schedule">Full schedule <LinkArrow /></Link>}>
        On the schedule
      </SectionTitle>
      {fixtures.some(({ id }) => plans[id]) && (
        <p className="text-sm text-muted">
          Choose <strong className="text-fg">Cast or follow</strong> to plan a stream.
          Home will show your league name and stream type alongside the match.
        </p>
      )}
      <Card className="divide-y divide-line-soft overflow-hidden">
        {fixtures.slice(0, 6).map(({ home, away, scheduledAt, round, id, bestOf }) => {
          const plan = plans[id];
          return (
            <div key={id} className="px-3 py-2 hover:bg-surface-2 sm:px-4">
              <Link href={`/matches/${id}`} className="block space-y-2 py-2">
                <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs text-muted">
                  <LocalTime ts={Date.parse(scheduledAt)} variant="full" initial={formatLeagueMatchTime(new Date(scheduledAt), "full")} />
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
                    {plan.casters.length
                      ? "Planned · " + plan.casters.map((caster) => caster.name + " (" + streamKindLabel(caster.kind) + ")").join(", ")
                      : "Open for casting"}
                    {plan.interested > 0 && " · " + plan.interested + " interested"}
                  </span>
                  <span className={textLink("inline-flex items-center gap-1")}>
                    {plan.ownKind ? "My cast" : plan.reminder ? "Reminder on" : plan.watching ? "Following" : "Cast or follow"}
                    <LinkArrow />
                  </span>
                </Link>
              )}
            </div>
          );
        })}
      </Card>
    </section>
  );
}
