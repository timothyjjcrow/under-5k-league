import { prisma } from "@/lib/prisma";
import { HEROES } from "@/lib/heroes";
import type { InhouseBoxPlayer } from "@/lib/inhouse-box";
import { gradeGame } from "@/lib/player-grades";
import { fixtureStory } from "./fixture-story";

/**
 * Optional inhouse history for the league fixtures (INHOUSE_GAMES=60): games
 * spread over the last hundred days, so months, stats and rivalries have
 * something to show. Off by default: the browser suites count on a league
 * with no inhouse games.
 */
export async function seedInhouseGames(count: number) {
  const users = await prisma.user.findMany({ orderBy: { id: "asc" }, take: 24, select: { id: true, name: true } });
  if (users.length < 10) return;
  let state = 42;
  const random = () => (state = (state * 48_271) % 2_147_483_647) / 2_147_483_647;
  const between = (min: number, max: number) => min + Math.floor(random() * (max - min + 1));
  for (let g = 0; g < count; g++) {
    const roster = [...users].sort(() => random() - 0.5).slice(0, 10);
    const heroes = [...HEROES].sort(() => random() - 0.5).slice(0, 10);
    // The first few users win more than their share, so the boards have leaders.
    const strength = (from: number) => roster.slice(from, from + 5).reduce((sum, u) => sum - users.indexOf(u), 0);
    const winnerTeam = strength(0) + between(-40, 40) > strength(5) ? 1 : 2;
    const durationSecs = between(1_500, 3_300);
    const box: InhouseBoxPlayer[] = roster.map((user, i) => {
      const team = i < 5 ? 1 : 2;
      const won = team === winnerTeam;
      return {
        userId: user.id, name: user.name, team, isRadiant: team === 1, heroId: heroes[i].id,
        kills: between(won ? 4 : 1, won ? 16 : 9), deaths: between(2, won ? 7 : 12), assists: between(4, 24),
        netWorth: between(8_000, 30_000), gpm: between(260, 720), lastHits: between(30, 380),
        xpm: between(300, 800), heroDamage: between(8_000, 42_000), towerDamage: between(0, 9_000),
        heroHealing: i % 5 === 4 ? between(1_000, 12_000) : 0,
      };
    });
    const grades = gradeGame(box, {
      radiantWin: winnerTeam === 1, durationSecs,
      mmrByUser: new Map(roster.map((user) => [user.id, 4_500 - users.indexOf(user) * 90])), baseline: [],
    });
    box.forEach((line, i) => { line.grade = grades[i]; });
    const at = new Date(Date.now() - ((count - g) / count) * 100 * 86_400_000);
    const dotaMatchId = String(8_980_000_000 + g);
    await prisma.inhouseLobby.create({
      data: {
        status: "COMPLETED", winnerTeam, radiantTeam: 1, dotaMatchId, durationSecs,
        createdAt: at, startedAt: at, matchStartTime: at, completedAt: new Date(at.getTime() + durationSecs * 1_000),
        radiantScore: box.slice(0, 5).reduce((n, p) => n + p.kills, 0),
        direScore: box.slice(5).reduce((n, p) => n + p.kills, 0),
        boxScore: JSON.stringify(box),
        eloDeltas: JSON.stringify(Object.fromEntries(box.map((p) => [p.userId, p.team === winnerTeam ? 25 : -25]))),
        players: { create: roster.map((user, i) => ({ userId: user.id, team: i < 5 ? 1 : 2, isCaptain: i % 5 === 0, mmr: 4_500 - users.indexOf(user) * 90 })) },
      },
    });
    await prisma.gameStory.create({
      data: { dotaMatchId, parsed: true, data: JSON.stringify(fixtureStory(box, winnerTeam === 1, durationSecs, g + 1)) },
    });
  }
  console.log(`${count} inhouse games seeded.`);
}
