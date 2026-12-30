import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";
import { E2E_DB_URL } from "../playwright.config";
import { expectNoHorizontalOverflow, trackPageErrors, untilHydrated } from "../e2e-mid/helpers";

// The signup fixture has 17 registrations. This exercises the short final
// group and scouting players before any attributed league games exist.
test("directory jumps, row bookmarks and signup comparisons work together", async ({ page }) => {
  const clean = trackPageErrors(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto("/players");
  const search = page.getByRole("searchbox", { name: "Search players or heroes" });
  const jump = page.getByRole("combobox", { name: /Rows: jump/ });
  const rows = page.locator('li[id^="pool-row-"]');
  await untilHydrated(page, search);
  await jump.selectOption({ index: 3 });
  const destination = rows.nth(15).getByRole("link").first();
  await expect(destination).toBeFocused();
  await expect(destination).toBeInViewport();
  await expect(search).toBeInViewport();
  await jump.selectOption("top");
  await expect(search).toBeFocused();
  await expect(page.getByRole("group", { name: "Filter by role" })).toBeInViewport();

  const position = page.getByRole("complementary", { name: "More filters" })
    .getByRole("button", { name: /Soft Support/ });
  const chip = page.getByRole("button", { name: "Position 4 — Soft Support" });
  await position.click();
  await expect(chip).toHaveAttribute("aria-pressed", "true");
  await chip.click();
  await expect(position).toHaveAttribute("aria-pressed", "false");

  await page.setViewportSize({ width: 320, height: 740 });
  for (const index of [0, 1, 2]) {
    // A phone's one-line row keeps Follow in the card it opens.
    const scout = rows.nth(index).getByRole("button", { name: /^Scouting for / });
    await scout.click();
    await rows.nth(index).getByRole("button", { name: /^Follow / }).click();
    await scout.click();
  }
  await expect(page.locator("[data-pool-card]")).toHaveCount(0);
  await page.getByRole("button", { name: "Players you follow (3)" }).click();
  await expect(rows).toHaveCount(3);
  const panel = page.getByRole("region", { name: "Compare players you follow" });
  const left = panel.getByRole("combobox", { name: "Followed player 1" });
  const right = panel.getByRole("combobox", { name: "Followed player 2" });
  const [third] = await left.selectOption({ index: 2 });
  await expect(right.locator("option").nth(2)).toBeDisabled();
  await expect(panel.getByRole("rowheader", { name: "Signup MMR" })).toBeVisible();
  await expectNoHorizontalOverflow(page, "comparing players you follow");
  await expect(page).toHaveURL(/\/players\?saved=1$/);
  await page.reload();
  await expect(left).toHaveValue(third);
  await search.fill("no-such-player-991169");
  await page.getByRole("button", { name: "Show all 3 you follow" }).click();
  await expect(rows).toHaveCount(3);
  await expect(left).toHaveValue(third);
  clean();
});

test("the compact row picker fits a narrow phone and opens beyond its trigger", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 650 });
  await page.goto("/players");
  const jump = page.getByRole("combobox", { name: /Rows: jump/ });
  await untilHydrated(page, jump);
  await expectNoHorizontalOverflow(page, "closed row picker");
  await jump.click();
  const top = jump.locator('option[value="top"]');
  await expect(top).toBeInViewport({ ratio: 0.98 });
  await expectNoHorizontalOverflow(page, "open row picker");
  await page.keyboard.press("Escape");
  await expect(page.locator("select:open")).toHaveCount(0);
  await expect(jump).toBeFocused();
  await expectNoHorizontalOverflow(page, "dismissed row picker");
});

test("a Discord name shows on the closed row and finds the player, for members only", async ({ page }) => {
  const db = new PrismaClient({ datasources: { db: { url: E2E_DB_URL } } });
  const clean = trackPageErrors(page);
  const handle = "zq_discord_only_77";
  const { userId, user } = await db.registration.findFirstOrThrow({
    where: { status: "ACTIVE", season: { isActive: true } },
    include: { user: true },
    orderBy: { mmr: "asc" },
  });
  await db.user.update({ where: { id: userId }, data: { discordName: handle } });
  const rows = page.locator('li[id^="pool-row-"]');
  const search = page.getByRole("searchbox");
  try {
    // A visitor can't see the handle, or learn whose it is by searching.
    const publicPage = await page.request.get("/players");
    expect(await publicPage.text()).not.toContain(handle);
    await page.goto("/players");
    await untilHydrated(page, search);
    await search.fill(handle);
    await expect(rows).toHaveCount(0);

    await page.goto("/api/auth/dev?name=Admin&steamId=76561190000000001&admin=1&redirect=/players");
    await expect(search).toHaveAccessibleName("Search players, Discord names or heroes");
    await untilHydrated(page, search);
    for (const query of [handle, `@${handle.toUpperCase()}`, user.name]) {
      await search.fill(query);
      await expect(page.locator(`#pool-row-${userId}`)).toContainText(`${user.name}Discord: @${handle}`);
    }
    await search.fill(handle);
    await expect(rows).toHaveCount(1);
    await expect(page.locator("[data-pool-card]")).toHaveCount(0);
    await page.setViewportSize({ width: 320, height: 740 });
    await expect(rows.first().getByText(`@${handle}`)).toBeVisible();
    await expectNoHorizontalOverflow(page, "a Discord name on a phone's row");
    clean();
  } finally {
    await db.user.update({ where: { id: userId }, data: { discordName: user.discordName } });
    await db.$disconnect();
  }
});
