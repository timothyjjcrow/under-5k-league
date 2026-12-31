import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";
import type { LiveGame, LiveSide } from "../src/lib/live-game";
import { MID_DB_URL } from "../playwright.midseason.config";
import { expectNoHorizontalOverflow, trackPageErrors } from "./helpers";

// Live scores on the match page and Home's match-night board. The browser's
// own read of /api/live is answered here: live-games.itest.ts covers what the
// site makes of Valve's list. Writes only to the suite's disposable database.
const db = new PrismaClient({ datasources: { db: { url: MID_DB_URL } } });
test.afterAll(() => db.$disconnect());

const side = (kills: number, heroes: number[]): LiveSide => ({
  kills, players: heroes.map((heroId, i) => ({ name: i ? `Player ${heroId}` : null, heroId, kills: i, deaths: 2, assists: 11 })),
});
const playing: LiveGame = {
  clock: 1390, drafting: false, home: side(14, [1, 2, 3, 4, 5]), away: side(9, [6, 7, 8, 9, 10]),
  gold: { clock: 1205, homeLead: 3240 },
};

test("a series being played shows its clock and kills, and stops when the game does", async ({ page, request }) => {
  test.slow();
  const id = randomUUID();
  const season = await db.season.findFirstOrThrow({ where: { isActive: true } });
  const teams = await db.team.findMany({ where: { seasonId: season.id }, orderBy: { id: "asc" }, take: 4 });
  const [on, next] = [`${id}-on`, `${id}-next`];
  const parked = await db.match.findMany({
    where: { seasonId: season.id, status: { not: "COMPLETED" } }, select: { id: true, scheduledAt: true },
  });
  let games: Record<string, LiveGame> = {};
  let reads = 0;
  try {
    await db.match.updateMany({
      where: { id: { in: parked.map((m) => m.id) } }, data: { scheduledAt: new Date(Date.now() + 200 * 3_600_000) },
    });
    await db.season.update({ where: { id: season.id }, data: { dotaLeagueId: "77" } });
    const base = { seasonId: season.id, week: 98, bestOf: 2, scheduledAt: new Date(Date.now() - 40 * 60_000) };
    await db.match.createMany({ data: [
      { ...base, id: on, homeTeamId: teams[0].id, awayTeamId: teams[1].id },
      { ...base, id: next, homeTeamId: teams[2].id, awayTeamId: teams[3].id },
    ] });
    expect((await request.post("/api/test/cache")).ok()).toBe(true);
    await page.route("**/api/live", (route) => { reads++; return route.fulfill({ json: { games } }); });
    const again = () => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));

    const noErrors = trackPageErrors(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/matches/${on}`);
    await expect.poll(() => reads).toBeGreaterThan(0);
    const card = page.locator("[data-live-game]");
    await expect(card).toHaveCount(0);

    games = { [on]: { ...playing, clock: 0, drafting: true, gold: null } };
    await again();
    await expect(card.getByRole("heading", { name: "Game 1, live" })).toBeVisible();
    await expect(card).toContainText("Drafting");
    await expect(card.getByRole("listitem")).toHaveCount(0);

    games = { [on]: playing };
    await again();
    await expect(card).toContainText("23:10");
    await expect(card.getByRole("img", { name: "14 kills" })).toBeVisible();
    await expect(card.getByRole("listitem")).toHaveCount(10);
    await expect(card).toContainText(`${teams[0].name} +3.2k gold at 20:05`);
    await expectNoHorizontalOverflow(page, "a live match");
    await page.setViewportSize({ width: 1280, height: 900 });
    await expectNoHorizontalOverflow(page, "a live match on desktop");

    // Home: one read serves every row, and only the series being played has a line.
    await page.goto("/");
    const line = page.locator("[data-live-line]");
    await expect(line).toHaveCount(1);
    await expect(line).toContainText("14–9 kills");
    await expect(page.locator("li[data-board-state]").filter({ has: line })).toContainText(teams[0].name);
    await page.setViewportSize({ width: 390, height: 844 });
    await expectNoHorizontalOverflow(page, "Home with a live game");
    const before = reads;
    await again();
    await expect.poll(() => reads).toBe(before + 1);

    // Hidden results hide it too.
    const hide = (value: string) => page.evaluate((v) => {
      localStorage.setItem("league.hideResults", v);
      window.dispatchEvent(new StorageEvent("storage", { key: "league.hideResults" }));
    }, value);
    await hide("1");
    await expect(line).toHaveCount(0);
    await hide("0");
    await expect(line).toHaveCount(1);

    games = {};
    await again();
    await expect(line).toHaveCount(0);
    noErrors();
  } finally {
    await db.match.deleteMany({ where: { id: { in: [on, next] } } });
    await db.season.update({ where: { id: season.id }, data: { dotaLeagueId: season.dotaLeagueId } });
    for (const m of parked) await db.match.update({ where: { id: m.id }, data: { scheduledAt: m.scheduledAt } });
  }
});
