import Link from "@/components/app-link";
import { LocalTime } from "@/components/local-time";
import { Card, LinkArrow, SectionTitle, TeamCrest, textLink } from "@/components/ui";
import { formatLeagueMatchTime } from "@/lib/match-time";
import type { TvFixture, TvGuide } from "@/lib/tv-guide";

export function Standings({ groups }: Pick<TvGuide, "groups">) {
  if (!groups.length) return null;
  return (
    <section data-tv-standings className="min-w-0 space-y-3">
      <SectionTitle>Standings</SectionTitle>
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

export function Fixtures({ fixtures }: { fixtures: TvFixture[] }) {
  if (!fixtures.length) return null;
  return (
    <section className="min-w-0 space-y-3">
      <SectionTitle aside={<Link className={textLink()} href="/schedule">Full schedule <LinkArrow /></Link>}>
        On the schedule
      </SectionTitle>
      <Card className="divide-y divide-line-soft overflow-hidden">
        {fixtures.slice(0, 6).map(({ home, away, scheduledAt, round, id, bestOf }) => (
          <Link key={id} href={`/matches/${id}`} className="block space-y-2 p-3 hover:bg-surface-2 sm:p-4">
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
        ))}
      </Card>
    </section>
  );
}
