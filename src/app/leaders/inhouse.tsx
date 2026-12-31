import { LandscapeHeader } from "@/components/landscape/landscape-header";
import Link from "@/components/app-link";
import { LeadersExplorer, type LeadersExplorerPlayer } from "@/components/leaders-explorer";
import { StatsNav } from "@/components/stats-nav";
import { EmptyState, LinkArrow, buttonClasses } from "@/components/ui";
import { getSessionUser } from "@/lib/auth";
import { heroById } from "@/lib/heroes";
import { getInhouseLeaders } from "@/lib/inhouse-stats-pages-service";
import { leaderIdentity } from "@/lib/leader-ranking";
import { prisma } from "@/lib/prisma";

/** /leaders?games=inhouse: the same table over every 5v5 inhouse game. */
export async function InhouseLeaders({ stat }: { stat: string | null | undefined }) {
  const [{ games, table }, viewer] = await Promise.all([getInhouseLeaders(), getSessionUser()]);
  const users = await prisma.user.findMany({
    where: { id: { in: table.rows.map((row) => row.id) } },
    select: { id: true, name: true, avatar: true, rankTier: true },
  });
  const userOf = new Map(users.map((user) => [user.id, user]));
  const players: LeadersExplorerPlayer[] = table.rows.map((row) => ({
    id: row.id,
    ...leaderIdentity(userOf.get(row.id)),
    team: null,
    isViewer: viewer?.id === row.id,
    cells: table.stats.map((s) => row.cells[s.key] ?? null),
    heroes: row.heroes.flatMap(({ heroId, games: played, wins }) => {
      const hero = heroById(heroId);
      return hero ? [{ hero, games: played, wins }] : [];
    }),
  }));
  return (
    <div className="space-y-6">
      <LandscapeHeader
        scene="history"
        title="Leaders"
        subtitle={`Inhouse games, all time · ${games} ${games === 1 ? "game" : "games"} with a full box score`}
        action={
          <Link href="/inhouse#inhouse-ladder" className={buttonClasses("secondary", "sm")}>
            Inhouse ladder <LinkArrow />
          </Link>
        }
      />
      <StatsNav active="leaders" games={{ path: "/leaders", show: "inhouse" }} />
      {players.length === 0 ? (
        <EmptyState
          title="No inhouse stats yet"
          description="These rankings fill in once inhouse games have full box scores."
        />
      ) : (
        <section id="rankings" aria-labelledby="rankings-title" className="scroll-mt-24 space-y-3">
          <h2 id="rankings-title" className="sr-only">Rankings</h2>
          <LeadersExplorer
            key="inhouse"
            players={{ stats: table.stats, rows: players }}
            initialStat={Math.max(0, table.stats.findIndex((s) => s.key === stat))}
            compareWith={null}
          />
        </section>
      )}
    </div>
  );
}
