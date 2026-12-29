import { expect, test } from "@playwright/test";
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
