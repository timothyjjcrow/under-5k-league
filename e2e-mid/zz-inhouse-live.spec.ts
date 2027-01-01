import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";
import type { LiveAnswer } from "../src/lib/live-game";
import { MID_DB_URL } from "../playwright.midseason.config";
import { expectNoHorizontalOverflow, trackPageErrors } from "./helpers";

// Live scores in the inhouse room and on Home's inhouse line: a 5v5 its own
// player watches, the same game for a visitor, and a 1v1. /api/live is
// answered here; live-games.itest.ts covers how a game is found. Writes only
// to the suite's disposable database.
const db = new PrismaClient({ datasources: { db: { url: MID_DB_URL } } });
test.afterAll(() => db.$disconnect());

test("an inhouse game and a 1v1 being played show their score in the rows they already have", async ({ page, browser, request }) => {
  test.slow();
  const prefix = randomUUID();
  const users = await Promise.all(Array.from({ length: 12 }, (_, i) => db.user.create({ data: {
    steamId: `7656119000079${String(i).padStart(4, "0")}`, name: i === 1 ? "A very long player name indeed" : `Live ${i}`,
  } })));
  const [lobbyId, duelId] = [`${prefix}-lobby`, `${prefix}-duel`];
  let live: LiveAnswer = { games: {}, inhouse: {} };
  const line = (heroId: number) => ({ heroId, kills: 12, deaths: 3, assists: 14 });
  const again = (p: typeof page) => p.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  const visitor = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  try {
    await db.inhouseLobby.create({ data: {
      id: lobbyId, status: "IN_PROGRESS", radiantTeam: 1, startedAt: new Date(Date.now() - 25 * 60_000),
      players: { create: users.slice(0, 10).map((u, i) => ({
        userId: u.id, team: i < 5 ? 1 : 2, isCaptain: i % 5 === 0, mmr: 3000, acceptedAt: new Date(),
      })) },
    } });
    await db.inhouseDuel.create({ data: {
      id: duelId, status: "PLAYING", radiantUserId: users[10].id, direUserId: users[11].id, startedAt: new Date(),
    } });
    expect((await request.post("/api/test/cache")).ok()).toBe(true);

    const noErrors = trackPageErrors(page);
    await page.route("**/api/live", (route) => route.fulfill({ json: live }));
    await page.setViewportSize({ width: 390, height: 664 });
    await page.goto(`/api/auth/dev?${new URLSearchParams({ steamId: users[0].steamId, name: users[0].name, redirect: "/inhouse" })}`);
    const stage = page.getByRole("region", { name: "Game in progress" });
    await expect(stage).toBeVisible({ timeout: 30_000 });
    const radiant = page.getByRole("region", { name: "Radiant roster" });
    const size = async () => [(await stage.boundingBox())!.height, (await radiant.boundingBox())!.height];
    const before = await size();
    await expect(page.locator("[data-live-inhouse]")).toHaveCount(0);

    live = {
      games: {},
      inhouse: {
        [lobbyId]: {
          clock: 1390, drafting: false, kills: [31, 9], gold: { clock: 1205, homeLead: -3240 },
          players: Object.fromEntries(users.slice(0, 10).map((u, i) => [u.id, line(i + 1)])),
        },
        [duelId]: {
          clock: 400, drafting: false, kills: [1, 0], gold: null,
          players: { [users[10].id]: line(74), [users[11].id]: line(11) },
        },
      },
    };
    await again(page);
    await expect(stage).toContainText("23:10");
    await expect(stage).toContainText("Dire +3.2k gold at 20:05");
    await expect(radiant.getByRole("img", { name: "31 kills" })).toBeVisible();
    await expect(radiant.getByRole("img", { name: "12 kills, 3 deaths, 14 assists" })).toHaveCount(5);
    // The score takes no more room than the stage did without it.
    const after = await size();
    expect(after[0]).toBeLessThanOrEqual(before[0]);
    expect(after[1]).toBe(before[1]);
    await expectNoHorizontalOverflow(page, "a live inhouse game");
    const duel = page.getByRole("region", { name: "1v1 mid" });
    await expect(duel.locator("[data-live-inhouse]")).toContainText("6:40");
    await duel.scrollIntoViewIfNeeded();
    await expectNoHorizontalOverflow(page, "a live 1v1");

    // Someone outside the game reads the score on its folded line.
    const guest = await visitor.newPage();
    const guestErrors = trackPageErrors(guest);
    await guest.route("**/api/live", (route) => route.fulfill({ json: live }));
    await guest.goto("/inhouse");
    const fold = guest.locator("details", { hasText: "Game in progress" }).first();
    await expect(fold.locator("summary")).toContainText(/23:10.*· 31–9 kills/, { timeout: 30_000 });
    await expect(fold.locator("summary")).not.toContainText("Play");
    // The longest score still shows whole on a small phone.
    live.inhouse[lobbyId] = { ...live.inhouse[lobbyId]!, clock: 4325, kills: [61, 58] };
    await again(guest);
    for (const width of [390, 360]) {
      await guest.setViewportSize({ width, height: 740 });
      await expect(fold.locator("summary")).toContainText("61–58 kills");
      const cut = await fold.locator("[data-live-inhouse]").first().evaluate((el) => el.parentElement!.scrollWidth - el.parentElement!.clientWidth);
      expect(cut, `score cut off at ${width}px`).toBeLessThanOrEqual(0);
    }
    await guest.setViewportSize({ width: 1280, height: 900 });
    await fold.locator("summary").click();
    await expect(guest.getByRole("region", { name: "Dire roster" }).getByRole("img", { name: "58 kills", exact: true })).toBeVisible();
    await expectNoHorizontalOverflow(guest, "a live inhouse game on desktop");
    await guest.goto("/");
    await expect(guest.getByRole("link", { name: /inhouse is live.*72:05/i }).first()).toBeVisible();
    guestErrors();

    live = { games: {}, inhouse: {} };
    await again(page);
    await expect(page.locator("[data-live-inhouse]")).toHaveCount(0);
    noErrors();
  } finally {
    await visitor.close();
    await db.inhouseDuel.deleteMany({ where: { id: duelId } });
    await db.inhouseLobby.deleteMany({ where: { id: lobbyId } });
    await db.user.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
  }
});
