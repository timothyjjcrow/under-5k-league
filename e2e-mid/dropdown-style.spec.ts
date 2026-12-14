import { expect, test } from "@playwright/test";
import { expectNoHorizontalOverflow, untilHydrated } from "./helpers";

test("the schedule picker fits a phone and supports cancel and commit", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 750 });
  await page.goto("/schedule?week=1&team=all#fixtures");
  const fixtures = page.locator("#fixtures");
  const team = fixtures.getByRole("combobox", { name: "Show matches for" });
  const week = fixtures.getByRole("combobox", { name: "Filter by week or status" });
  const picker = fixtures.locator("select:open");
  await untilHydrated(page, team);

  // selectOption bypasses the popup. Open it as a player would instead.
  await expect(team).toHaveCSS("appearance", "base-select");
  await team.click();
  await expect(picker.locator("option:checked")).toHaveText("All teams");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Escape");
  await expect(picker).toHaveCount(0);
  await expect(team).toHaveValue("all");
  await expect(fixtures.getByRole("article")).toHaveCount(3);

  await week.click();
  await expect(picker.locator('optgroup[label="By status"]')).toBeVisible();
  const selected = picker.locator('optgroup[label="By week"] option:checked');
  await expect(selected).toHaveText(/^W1 ·/);
  await expect(selected).toBeInViewport({ ratio: 0.98 });
  await expectNoHorizontalOverflow(page, "open schedule picker");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await expect(picker).toHaveCount(0);
  await expect(week).toHaveValue("2");
  await expect(page).toHaveURL(/week=2/);
  await expect(fixtures.getByRole("button", { name: "Week 2" })).toBeVisible();
  // A long label can overlap the arrow without widening the page.
  await team.selectOption({ index: 1 });
  await page.evaluate(() => document.fonts.ready.then(() => true));
  for (const control of [team, week]) {
    const fits = await control.evaluate(
      (el) => el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1,
    );
    expect(fits).toBe(true);
  }
  await expectNoHorizontalOverflow(page, "filtered schedule");
});

test("Explore opens a league popover and Escape returns focus", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto("/schedule");
  const trigger = page.getByRole("button", { name: "Explore", exact: true });
  const menu = page.getByRole("navigation", { name: "Explore", exact: true });
  await untilHydrated(page, trigger);
  await trigger.click();
  await expect(menu).toHaveClass(/\bleague-popover\b/);
  await expect(menu).toBeInViewport({ ratio: 0.99 });
  await menu.getByRole("link", { name: "Leaders", exact: true }).focus();
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(trigger).toBeFocused();
});
