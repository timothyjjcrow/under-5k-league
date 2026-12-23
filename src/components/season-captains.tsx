import Link from "@/components/app-link";
import { Avatar, Card, CardBody, CardHeader, LinkArrow, textLink } from "@/components/ui";
import type { CareerView } from "@/lib/career-data";
import { prisma } from "@/lib/prisma";
import { rivalPath, type RivalPeer, type RivalSide } from "@/lib/rivalries";
import { seasonCaptains } from "@/lib/season-captains";

const person = { select: { id: true, name: true, avatar: true } } as const;

function RecordLine({ label, side }: { label: string; side: RivalSide }) {
  if (!side.games) return null;
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm tabular-nums">
      <dt>{label} · {side.games} {side.games === 1 ? "game" : "games"}</dt>
      <dd className="font-semibold">{side.wins}W {side.games - side.wins}L</dd>
    </div>
  );
}

export async function SeasonCaptains({ view, peers }: { view: CareerView; peers: RivalPeer[] }) {
  const ids = view.teams.flatMap(team => team.teamId && team.games > 0 ? [team.teamId] : []);
  if (!ids.length) return null;
  const teams = await prisma.team.findMany({
    where: { id: { in: ids } },
    select: {
      id: true, seasonId: true, captain: person,
      rosterTenures: {
        where: { isCaptainAtJoin: true },
        select: { teamId: true, seasonId: true, endReason: true, isCaptainAtJoin: true, user: person },
      },
    },
  });
  const entries = seasonCaptains(view, peers, teams);
  if (!entries.length) return null;
  return (
    <Card id="captains" data-season-captains="" className="min-w-0 scroll-mt-28 [overflow-wrap:anywhere]">
      <CardHeader title="Team captains" headingLevel={2}
        subtitle={"Captains of teams " + view.player.name + " played for. Results count all their shared games in this view, even when someone else was captain."} />
      <CardBody>
        <ul className="grid gap-3 [grid-template-columns:repeat(auto-fit,minmax(min(100%,17rem),1fr))]">
          {entries.map(({ captain, teams, peer, laterMeeting }) => (
            <li key={captain.id} data-season-captain={captain.id}
              className="flex min-w-0 flex-col rounded-lg border border-line-soft bg-surface-2/40 px-3 py-2">
              <Link href={"/players/" + encodeURIComponent(captain.id)}
                className="flex min-h-11 items-center gap-2 font-semibold hover:text-info">
                <Avatar name={captain.name} src={captain.avatar} size={32} />
                <span className="min-w-0">{captain.name}</span>
              </Link>
              <ul className="mb-2">
                {teams.map(team => (
                  <li key={team.id}>
                    <Link href={"/teams/" + encodeURIComponent(team.id)}
                      className={textLink("my-0 flex min-h-11 flex-col justify-center py-1 text-sm")}>
                      <span>{team.name}</span>
                      <span className="text-xs text-muted">{team.season} · {team.earlier ? "Earlier captain" : "Listed captain"}</span>
                    </Link>
                  </li>
                ))}
              </ul>
              {peer ? (
                <div className="mt-auto border-t border-line-soft pt-2">
                  <dl className="space-y-1">
                    <RecordLine label="Together" side={peer.with} />
                    <RecordLine label="Against" side={peer.against} />
                  </dl>
                  {laterMeeting && (
                    <Link href={"/matches/" + encodeURIComponent(laterMeeting.matchId) + "#game-" + encodeURIComponent(laterMeeting.gameId)}
                      className={textLink("my-0 flex min-h-11 items-center text-sm")}>
                      Faced off after teaming up →
                    </Link>
                  )}
                  <Link data-captain-meetings="" href={rivalPath(view.player.id, view.seasonId, captain.id) + "#meetings"}
                    className={textLink("my-0 inline-flex min-h-11 items-center gap-1 text-sm")}>
                    Shared games <span className="sr-only">with {captain.name}</span><LinkArrow />
                  </Link>
                </div>
              ) : (
                <p className="mt-auto border-t border-line-soft py-2 text-sm text-muted">No shared games recorded.</p>
              )}
            </li>
          ))}
        </ul>
      </CardBody>
    </Card>
  );
}
