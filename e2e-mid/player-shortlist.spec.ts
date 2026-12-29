import { randomUUID } from "node:crypto";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";
import { MID_DB_URL } from "../playwright.midseason.config";
import { expectNoHorizontalOverflow, trackPageErrors, untilHydrated } from "./helpers";

test("players you follow survive reload, profile and filter changes", async ({ page }) => {
  const clean = trackPageErrors(page);
  await page.setViewportSize({ width: 390, height: 844 });
  // Use public careers missing signups in the disposable midseason fixture.
  expect(MID_DB_URL).toBe(`file:${path.resolve(__dirname, "../prisma/e2e-fixture.db")}`);
  const db = new PrismaClient({ datasources: { db: { url: MID_DB_URL } } });
  const ids = Array.from({ length: 3 }, () => `shortlist-${randomUUID()}`);
  try {
    const season = await db.season.findFirstOrThrow({
      where: { isActive: true, name: "Season 9 (fixture)", status: "REGULAR_SEASON" },
      select: { id: true },
    });
    await page.goto("/players/compare");
    const first = page.getByRole("combobox", { name: "Player A" });
    await untilHydrated(page, first);
    await first.click();
    await expect(page.getByRole("option").first()).toBeVisible();
    const careers = await page.getByRole("option").evaluateAll(nodes =>
      nodes.map(node => (node as HTMLElement).dataset.player!));
    const players = await db.user.findMany({
      where: { id: { in: careers }, registrations: { none: { seasonId: season.id } } },
      select: { id: true }, take: 3, orderBy: { id: "asc" },
    });
    expect(players).toHaveLength(3);
    await db.registration.createMany({ data: players.map(({ id }, i) => ({
      id: ids[i], userId: id, seasonId: season.id, mmr: 3800 - 100 * i, roles: "1",
      status: "ACTIVE", type: "PLAYER",
    })) });
    await page.goto("/players");
    const main = page.locator("#main");
    const pool = main.getByRole("list", { name: /^(Player pool|Players you follow)$/ });
    const search = main.getByRole("searchbox", { name: "Search players or heroes" });
    await untilHydrated(page, search);
    const save = main.getByRole("button", { name: /^Follow / });
    const saved = main.getByRole("button", { name: /^Players you follow/ });
    const scouts = pool.getByRole("button", { name: /^Scouting for / });
    await expect(saved).toHaveCount(0);
    for (const { id } of players.slice(0, 2)) {
      const row = pool.locator("li").filter({ has: page.locator(`a[href="/players/${id}"]`) }).first();
      const star = row.getByRole("button", { name: /^Follow / });
      // A phone's one-line row keeps Follow in the card it opens.
      const scout = row.getByRole("button", { name: /^Scouting for / });
      await scout.click();
      await star.click();
      await expect(star).toHaveAttribute("aria-pressed", "true");
      await scout.click();
    }
    await saved.click();
    await expect(pool).toHaveAccessibleName("Players you follow");
    await expect(scouts).toHaveCount(2);
    await expect(page).toHaveURL(/\/players\?saved=1$/);
    await page.reload();
    await expect(scouts).toHaveCount(2);
    await expect(main.getByRole("link", { name: /Compare careers/ }))
      .toHaveAttribute("href", `/players/compare?a=${players[0].id}&b=${players[1].id}`);
    await expectNoHorizontalOverflow(page, "Players you follow");
    await scouts.first().click();
    const full = pool.getByRole("link", { name: /Full profile/ });
    await full.click();
    const back = main.getByRole("link", { name: "← All players" });
    await expect(back).toHaveAttribute("href", /saved=1/);
    await expect(save).toHaveAttribute("aria-pressed", "true");
    await save.click();
    await expect(save).toHaveAttribute("aria-pressed", "false");
    await save.click();
    await back.click();
    await expect(scouts).toHaveCount(2);
    await expect(full).toBeFocused();
    await search.fill("no-match-shortlist-99");
    await expect(scouts).toHaveCount(0);
    await main.getByRole("button", { name: "Clear filters", exact: true }).click();
    await expect(saved).toHaveAttribute("aria-pressed", "false");
    await expect(pool).toHaveAccessibleName("Player pool");
    await expect(pool.locator(`a[href="/players/${players[2].id}"]`)).toBeVisible();
    await page.getByRole("button", { name: "Search league" }).click();
    const dialog = page.getByRole("dialog", { name: "Search league" });
    for (const { id } of players.slice(0, 2)) {
      await expect(dialog.locator(`a[href="/players/${id}"]`)).toBeVisible();
    }
    await page.keyboard.press("Escape");
    await page.goto("/players/compare");
    // Players you follow lead each box's list, starred.
    await untilHydrated(page, first);
    await first.click();
    const starred = page.getByRole("option").filter({ has: page.getByRole("img", { name: "Following" }) });
    await expect(starred).toHaveCount(2);
    await expect(page.getByRole("option").nth(1).getByRole("img", { name: "Following" })).toBeVisible();
    await starred.first().click();
    await expect(starred).toHaveCount(1);
    await starred.click();
    await expect(page.locator("#compare-careers")).toBeVisible();
    await expectNoHorizontalOverflow(page, "Comparing two followed players");
    clean();
  } finally {
    await db.registration.deleteMany({ where: { id: { in: ids } } });
    await db.$disconnect();
  }
});
