import { beforeEach, describe, expect, it } from "vitest";
import { loadCoach } from "@/lib/coach-data";
import { HEROES } from "@/lib/heroes";
import type { InhouseBoxPlayer } from "@/lib/inhouse-box";
import { fetchInhouseHeroGames, fetchInhouseHeroMeta, fetchInhouseLeaders } from "@/lib/inhouse-stats-pages-service";
import { prisma } from "@/lib/prisma";
import { makeUser, resetDb } from "./factories";

const heroes = HEROES.slice(0, 10).map((hero) => hero.id);

async function seed(count: number) {
  const users: Awaited<ReturnType<typeof makeUser>>[] = [];
  for (let i = 0; i < 10; i++) users.push(await makeUser(`Player ${i}`));
  const box: InhouseBoxPlayer[] = users.map((user, i) => ({
    userId: user.id, name: user.name, team: i < 5 ? 1 : 2, isRadiant: i < 5, heroId: heroes[i],
    kills: 3, deaths: 2, assists: 5, netWorth: 20_000 - i * 500, gpm: 500, lastHits: 100,
  }));
  const add = (n: number, over: Record<string, unknown> = {}) => prisma.inhouseLobby.create({ data: {
    id: `game-${n}`, status: "COMPLETED", winnerTeam: 1, radiantTeam: 1, durationSecs: 2_000, dotaMatchId: String(8_800_000_000 + n),
    radiantScore: 15, direScore: 15, boxScore: JSON.stringify(box),
    createdAt: new Date(Date.UTC(2026, 10, 1 + n)), matchStartTime: new Date(Date.UTC(2026, 10, 1 + n, 2)),
    players: { create: users.map((user, i) => ({ userId: user.id, team: i < 5 ? 1 : 2, mmr: 3_000 + i })) },
    ...over,
  } });
  for (let n = 0; n < count; n++) await add(n);
  return { users, add };
}

describe("inhouse games on the Stats pages", () => {
  beforeEach(resetDb);

  it("counts finished games with a box score, and nothing else", async () => {
    const { users, add } = await seed(2);
    await add(3, { status: "CANCELLED" });
    await add(4, { boxScore: "[]" });
    await add(5, { winnerTeam: null });
    const leaders = await fetchInhouseLeaders();
    expect(leaders.games).toBe(2);
    expect(leaders.table.rows.find((row) => row.id === users[0].id)!.cells.games!.value).toBe(2);
    expect((await fetchInhouseHeroMeta()).rows.find((row) => row.heroId === heroes[0])).toMatchObject({ picks: 2, wins: 2 });
    const hero = await fetchInhouseHeroGames(heroes[0]);
    expect(hero.rows.map((row) => row.id)).toEqual(["game-1", "game-0"]);
    expect(hero.rows[0].at).toBe(Date.UTC(2026, 10, 2, 2));
    expect((await fetchInhouseHeroGames(HEROES[20].id)).rows).toEqual([]);
  });

  it("gives My coach an inhouse choice only for someone who has played one", async () => {
    const { users } = await seed(2);
    const visitor = await makeUser("Visitor");
    expect(await loadCoach(visitor.id)).toBeNull();
    const data = (await loadCoach(users[0].id))!;
    expect(data.selected).toEqual({ id: "inhouse", name: "Inhouse games" });
    expect(data.mine.map((game) => [game.id, game.mmr, game.won])).toEqual([["game-1", 3_000, true], ["game-0", 3_000, true]]);
    expect(data.peers).toHaveLength(18);
    expect((await loadCoach(users[0].id, "inhouse"))!.mine).toHaveLength(2);
    expect(await loadCoach(users[0].id, "someone-elses-season")).toBeNull();
  });
});
