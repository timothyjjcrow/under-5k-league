import { REGISTRATION_STATUS, REGISTRATION_TYPE } from "@/lib/constants";
import type { LeagueDirectory } from "@/lib/league-search";
import { limitPublicGet } from "@/lib/public-get-limit";
import { prisma } from "@/lib/prisma";
import { getActiveSeason } from "@/lib/season";
import { teamsExist } from "@/lib/site-nav";

// Only requested when search opens. The search string stays in the browser.
// Match the public player pool plus public rosters (e.g. a midseason signing
// with no registration). Querying users keeps each player in the list once.
export async function GET(request: Request) {
  const limited = limitPublicGet(request, "directory", Date.now());
  if (limited) return limited;
  const season = await getActiveSeason();
  const directory: LeagueDirectory = { teams: [], players: [] };
  if (season) {
    const teamPages = teamsExist({ phase: season.status });
    const [players, teams] = await Promise.all([
      prisma.user.findMany({
        where: {
          OR: [
            {
              registrations: {
                some: {
                  seasonId: season.id,
                  status: REGISTRATION_STATUS.ACTIVE,
                  type: {
                    in: [REGISTRATION_TYPE.PLAYER, REGISTRATION_TYPE.STANDIN],
                  },
                },
              },
            },
            ...(teamPages
              ? [
                  {
                    teamMemberships: {
                      some: { team: { seasonId: season.id } },
                    },
                  },
                ]
              : []),
          ],
        },
        select: { id: true, name: true, avatar: true },
      }),
      teamPages
        ? prisma.team.findMany({
            where: { seasonId: season.id },
            select: { id: true, name: true, logoUrl: true },
          })
        : [],
    ]);
    directory.players = players;
    directory.teams = teams;
  }
  return Response.json(directory, {
    headers: { "Cache-Control": "private, no-store" },
  });
}
