import { beforeEach, describe, expect, it } from "vitest";
import { fetchSeasonTeam } from "@/lib/cached-queries";
import { prisma } from "@/lib/prisma";
import { makePlayer, makeSeason, makeTeam, resetDb } from "./factories";

beforeEach(resetDb);

/** The season's read: rosters, prices, signups and the stored lanes together. */
describe("fetchSeasonTeam", () => {
  async function season() {
    const row = await makeSeason({ status: "REGULAR_SEASON" });
    const teams = [await makeTeam(row.id, "A", 0), await makeTeam(row.id, "B", 1)];
    const ids: string[] = [];
    for (let i = 0; i < 10; i++) {
      const player = await makePlayer(row.id, `P${i}`, 3000);
      await prisma.teamMember.create({ data: {
        seasonId: row.id, teamId: teams[i < 5 ? 0 : 1].id, userId: player.id, price: i === 0 ? 0 : 10 * i, isCaptain: i === 0,
      } });
      ids.push(player.id);
    }
    const match = await prisma.match.create({ data: { seasonId: row.id, week: 1, phase: "REGULAR", homeTeamId: teams[0].id, awayTeamId: teams[1].id } });
    const players = ids.map((userId, i) => ({
      accountId: 100 + i, userId, heroId: i + 1, isRadiant: i < 5, kills: 20 - i, deaths: 2, assists: 5,
      gpm: 400, xpm: 400, netWorth: 10_000, lastHits: 100, level: 20, items: [], personaname: `P${i}`,
    }));
    await prisma.game.create({ data: { matchId: match.id, dotaMatchId: "77001", radiantWin: true, players: JSON.stringify(players) } });
    return { row, ids };
  }

  it("names a player at each position once the game's lanes are stored", async () => {
    const { row, ids } = await season();
    expect((await fetchSeasonTeam(row.id)).team).toEqual([]);
    const lane = [1, 2, 3, 3, 1, 3, 2, 1, 1, 3], gold10 = [4000, 4000, 3500, 2000, 1500, 4000, 4000, 3500, 2000, 1500];
    await prisma.gameStory.create({ data: { dotaMatchId: "77001", parsed: true, data: JSON.stringify({
      draft: [], gold: [0, 100], events: [], firstBlood: null,
      heroes: ids.map((_, i) => ({ heroId: i + 1, radiant: i < 5, multi: 0, streak: 0, lane: lane[i], gold10: gold10[i], observers: 0, sentries: 0, dewards: 0, stacks: 0 })),
    }) } });
    const { team } = await fetchSeasonTeam(row.id);
    expect(team.map((player) => [player.position, player.userId])).toEqual([1, 2, 3, 4, 5].map((position, i) => [`${position}`, ids[i]]));
  });

  it("ranks the bought players and leaves the captain out", async () => {
    const { row, ids } = await season();
    const { buys } = await fetchSeasonTeam(row.id);
    expect(buys[0]).toMatchObject({ userId: ids[1], price: 10, playRank: 1, priceRank: 9 });
    expect(buys.some((buy) => buy.userId === ids[0])).toBe(false);
    expect(await fetchSeasonTeam(null)).toEqual({ team: [], buys: [] });
  });
});
