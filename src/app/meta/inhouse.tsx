import { LandscapeHeader } from "@/components/landscape/landscape-header";
import { HeroMetaTable, type HeroMetaTableRow } from "@/components/hero-meta-table";
import { StatsNav } from "@/components/stats-nav";
import { EmptyState } from "@/components/ui";
import { HEROES, heroById, inhouseHeroPath } from "@/lib/heroes";
import { getInhouseHeroMeta } from "@/lib/inhouse-stats-pages-service";
import { prisma } from "@/lib/prisma";

/** /meta?games=inhouse: Hero meta's table over every 5v5 inhouse game. */
export async function InhouseHeroMeta() {
  const meta = await getInhouseHeroMeta();
  const users = await prisma.user.findMany({
    where: { id: { in: meta.rows.flatMap((row) => (row.topPlayer ? [row.topPlayer.userId] : [])) } },
    select: { id: true, name: true },
  });
  const nameOf = new Map(users.map((user) => [user.id, user.name]));
  const rows: HeroMetaTableRow[] = meta.rows.flatMap((row) => {
    const hero = heroById(row.heroId);
    if (!hero) return [];
    const top = row.topPlayer;
    return [{
      hero,
      href: inhouseHeroPath(hero),
      picks: row.picks,
      pickRate: row.pickRate,
      kda: row.kda,
      averages: [row.killsPerPick, row.deathsPerPick, row.assistsPerPick],
      players: row.mappedPlayers,
      wins: row.wins,
      losses: row.losses,
      winRate: row.winRate,
      topPlayer: top ? {
        userId: nameOf.has(top.userId) ? top.userId : null,
        name: nameOf.get(top.userId) ?? "Former player",
        games: top.games,
      } : null,
    }];
  });
  return (
    <div className="space-y-6">
      <LandscapeHeader
        scene="heroes"
        title="Hero meta"
        subtitle="Inhouse games, all time · The heroes players pick in inhouses, and who plays them most"
      />
      <StatsNav active="meta" games={{ path: "/meta", show: "inhouse" }} />
      {rows.length === 0 ? (
        <EmptyState
          title="No inhouse heroes yet"
          description="This fills in once inhouse games have full box scores."
        />
      ) : (
        <>
          <p className="text-sm text-muted">
            {`${rows.length} of ${HEROES.length} heroes picked across ${meta.games} complete inhouse ${meta.games === 1 ? "game" : "games"}.`}
          </p>
          <HeroMetaTable rows={rows} inhouse />
          <p className="border-t border-line-soft pt-4 text-xs leading-relaxed text-muted">
            Only complete 5v5 box scores with known heroes count. League games are on the League side.
          </p>
        </>
      )}
    </div>
  );
}
