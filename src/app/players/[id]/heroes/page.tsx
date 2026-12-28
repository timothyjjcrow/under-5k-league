import { notFound, redirect } from "next/navigation";
import { PlayerActivityBand } from "@/components/player-highlights";
import { PlayerPageHeader } from "@/components/player-page-header";
import { ProfileHeroPool } from "@/components/profile-heroes-records";
import { ProfilePubScouting } from "@/components/profile-pub-scouting";
import { playedSeasons } from "@/lib/career-data";
import { careerProfilePath } from "@/lib/career-links";
import { REGISTRATION_STATUS } from "@/lib/constants";
import { LEAGUE_CONFIG } from "@/lib/league-config";
import { signupActivity } from "@/lib/player-activity";
import { loadProfileFixtures } from "@/lib/player-game-history";
import { prisma } from "@/lib/prisma";
import { profileGameFolds, profileGameRows } from "@/lib/profile-games";
import { profilePubs } from "@/lib/profile-pubs";
import { getActiveSeason } from "@/lib/season";
import { singleSearchParam } from "@/lib/search-params";
import { shareMetadata } from "@/lib/share-metadata";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ season?: string | string[] }> };

async function readPlayer(params: Props["params"]) {
  const { id } = await params;
  const player = await prisma.user.findUnique({
    where: { id }, select: { id: true, name: true, rankTier: true, pubStats: true, pubStatsAt: true },
  });
  if (!player) notFound();
  return player;
}

export async function generateMetadata({ params }: Props) {
  const player = await readPlayer(params);
  return {
    ...shareMetadata(player.name + " · Heroes and pubs", "Heroes in the league and in pubs.",
      careerProfilePath(player.id) + "/heroes"),
    robots: { index: false, follow: true },
  };
}

/** Every hero list and the pub scouting report, in one place. */
export default async function PlayerHeroesPage({ params, searchParams }: Props) {
  const [player, query, season] = await Promise.all([readPlayer(params), searchParams, getActiveSeason()]);
  const { id } = player;
  const seasonParam = singleSearchParam(query.season);
  if (seasonParam === null) notFound();
  const [{ games }, signup] = await Promise.all([
    loadProfileFixtures(id, null),
    season ? prisma.registration.findUnique({
      where: { seasonId_userId: { seasonId: season.id, userId: id } },
      select: { status: true, roles: true, mmr: true, favoriteHeroes: true },
    }) : null,
  ]);
  const gameRows = profileGameRows(id, games);
  // Without league games there are no tabs: the overview holds all of this.
  if (!gameRows.length) redirect(careerProfilePath(id));
  const active = signup?.status === REGISTRATION_STATUS.ACTIVE ? signup : null;
  // eslint-disable-next-line react-hooks/purity -- async server component
  const pubs = profilePubs(player, !!active, Date.now());
  const seasons = playedSeasons(gameRows);
  const selected = seasons.find(s => s.id === seasonParam);
  return (
    <div className="space-y-5">
      <PlayerPageHeader player={player} active="heroes" seasonId={selected?.id}
        subtitle="Heroes and pubs · All seasons" story={selected ?? seasons[0]} />
      <ProfileHeroPool
        leagueHeroes={profileGameFolds(id, gameRows).leagueHeroes}
        selfPickedHeroes={active?.favoriteHeroes}
        pubHeroes={pubs.allTimeHeroes}
        recentPubHeroes={pubs.recentHeroes}
        recentPubLabel={pubs.recentLabel}
        pubCheckedLabel={pubs.checkedLabel}
      />
      {pubs.scout ? (
        <div className="@container">
          <ProfilePubScouting
            scout={pubs.scout}
            context={{ roles: active?.roles, signupMmr: active?.mmr, rankTier: player.rankTier, league: LEAGUE_CONFIG.region }}
            checkedLabel={pubs.checkedLabel}
          />
        </div>
      ) : (
        <PlayerActivityBand playerId={id} activity={{
          pubs: signupActivity(pubs.record, null).pubs, favoriteHeroId: null, inhouse: null, duels: null,
        }} />
      )}
    </div>
  );
}
