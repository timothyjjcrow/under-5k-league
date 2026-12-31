import { MATCH_PHASE } from "./constants";
import { evaluateHonorWeeks } from "./honors-readiness";
import { prisma } from "./prisma";

/**
 * One authoritative DB shape shared by the public UI and Discord service.
 * Discord supplies a week so its pre-send recheck does not reload a season's
 * entire box-score history; public pages omit it to build the complete rollup.
 * Site pages also pass `settle`, so a week doesn't wait forever for a box
 * score that never came; anything posted to Discord leaves it out.
 */
export async function getSeasonHonorReadiness(
  seasonId: string,
  week?: number,
  { settle = false }: { settle?: boolean } = {},
) {
  const matches = await prisma.match.findMany({
    where: {
      seasonId,
      phase: MATCH_PHASE.REGULAR,
      ...(week == null ? {} : { week }),
    },
    select: {
      id: true,
      week: true,
      phase: true,
      status: true,
      homeTeamId: true,
      awayTeamId: true,
      homeScore: true,
      awayScore: true,
      forfeit: true,
      completedAt: true,
      games: {
        select: {
          id: true,
          radiantWin: true,
          radiantTeamId: true,
          direTeamId: true,
          winnerTeamId: true,
          players: true,
        },
      },
    },
  });
  return evaluateHonorWeeks(matches, settle ? Date.now() : null);
}
