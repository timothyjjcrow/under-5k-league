import Link from "@/components/app-link";
import { tvPath } from "@/lib/tv-discovery";
import { textLink, PlayerLink } from "@/components/ui";
import type { TvFixture, TvGuide } from "@/lib/tv-guide";
import type { SeriesContext } from "./series-context";

const action = textLink("inline-flex min-h-11 items-center text-sm");

export function SeriesLinks({ id, submit = false, hidden }: { id: string; submit?: boolean; hidden: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4">
      {submit ? <Link className={action} href={tvPath(id) + "&clip=1#tv-clip"}>Submit a clip</Link>
        : <Link className={action} href={"/matches/" + id + "#highlights"}>Clips on the match page</Link>}
      <Link href={"/highlights?match=" + id} className={action}>Series highlights</Link>
      <Link href={"/watch/archive?match=" + id} className={action}>Replay archive</Link>
      <Link href={"/matches/" + id} className={action}>{hidden ? "Match page (scores)" : "Match details"} →</Link>
    </div>
  );
}

export function SeriesDetails({ fixture, guide, context, hidden }: {
  fixture: TvFixture; guide: TvGuide; context: SeriesContext; hidden: boolean;
}) {
  const { history } = context;
  const meetings = history.wins + history.draws + history.losses;
  return (
    <details className="rounded-lg border border-line-soft px-3 text-sm">
      <summary className="cursor-pointer py-3 font-medium">
        {fixture.round} · Team rosters{!hidden && " and season records"}
      </summary>
      <div className="grid gap-3 pb-3 sm:grid-cols-2">
        {(["home", "away"] as const).map(side => {
          const team = fixture[side];
          const group = guide.groups.find(g => g.rows.some(r => r.id === team.id));
          const row = group?.rows.find(r => r.id === team.id);
          return (
            <div key={team.id}>
              <Link className={action} href={"/teams/" + team.id}>{team.name} →</Link>
              {!hidden && row && group && (
                <p className="mb-2 text-xs text-muted">
                  {group.label} · {row.place} · {row.wins}W {row.draws}D {row.losses}L
                  {guide.rootingHref && !!group.playoffCut && " · Top " + group.playoffCut + " qualify"}
                </p>
              )}
              <ul className="flex flex-wrap items-center gap-x-2">
                {context[side].map(member => (
                  <li key={member.id}>
                    <PlayerLink userId={member.id} className="inline-flex min-h-11 items-center gap-1 rounded-lg bg-surface-2 px-2 text-xs">
                      {member.name}{member.captain && " (C)"}
                    </PlayerLink>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
      {!hidden && meetings > 0 && <p className="mb-2 text-muted">
        Head to head this season · {fixture.home.name} {history.wins}W {history.draws}D {history.losses}L
      </p>}
      <p className="text-xs text-muted">Season rosters shown. Stand-ins may play.</p>
      {!hidden && guide.rootingHref && (
        <div className="flex flex-wrap gap-x-4">
          <Link className={action} href={"/rooting?team=" + fixture.home.id}>Rooting guide</Link>
          <Link className={action} href={"/simulator?team=" + fixture.home.id}>Simulate this result</Link>
        </div>
      )}
      <SeriesLinks id={fixture.id} submit hidden={hidden} />
    </details>
  );
}
