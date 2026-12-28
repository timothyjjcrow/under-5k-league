import { PrismaClient } from "@prisma/client";
import { MID_DB_URL } from "../playwright.midseason.config";
import { expect, test } from "@playwright/test";
import { expectNoHorizontalOverflow, onQuietNight, trackPageErrors, untilHydrated } from "./helpers";

const db = new PrismaClient({ datasources: { db: { url: MID_DB_URL } } });
test.afterAll(() => db.$disconnect());

test("return to Home from a live fixture or a finished match with the same filter", async ({ page, request }) => onQuietNight(db, request, async () => {
  const clean = trackPageErrors(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const tabs = page.getByRole("navigation", { name: "Dashboard sections" });
  const choose = page.getByRole("combobox", { name: "Show matches" });
  await untilHydrated(page, choose);
  await expect(tabs).toBeInViewport();
  await tabs.getByRole("link", { name: "Matches" }).click();
  await choose.selectOption("live");
  await expect(page).toHaveURL(/slate=live/);
  for (const week of [null, "Week 1:"]) {
    const section = page.locator("#this-week");
    // A finished week opens in the same card, and Back returns to it.
    if (week) {
      const button = section.getByRole("button", { name: week });
      await button.click();
      await expect(button).toHaveAttribute("aria-pressed", "true");
    }
    const row = section.locator('li:visible a[href^="/matches/"]').first();
    const href = await row.getAttribute("href");
    await row.click();
    await expect(page).toHaveURL(new RegExp(href + "$"));
    const home = page.locator('main [data-context-back][href^="/?slate=live"]');
    await home.click();
    if (week) await expect(section.getByRole("button", { name: week })).toHaveAttribute("aria-pressed", "true");
    else await expect(choose).toHaveValue("live");
    await expect(row).toBeFocused();
    await expect(row).toBeInViewport();
    await expect(tabs).toBeInViewport();
  }
  await tabs.getByRole("link", { name: "Season" }).click();
  await expect(page.locator("main h1").first()).toBeInViewport();
  await expectNoHorizontalOverflow(page, "Home after a match");
  clean();
}));

test("inspect positions and a team's points by week without losing the roster view", async ({ page }) => {
  const clean = trackPageErrors(page);
  await page.setViewportSize({ width: 320, height: 760 });
  // The disposable fixture has rosters but no registration preferences.
  const db = new PrismaClient({ datasources: { db: { url: MID_DB_URL } } });
  const member = await db.teamMember.findFirstOrThrow({
    where: { season: { isActive: true }, user: { registrations: { none: {} } } },
  });
  const registration = await db.registration.create({
    data: { seasonId: member.seasonId, userId: member.userId, roles: "1,3" },
  });
  try {
    await page.goto("/teams");
    const roles = page.getByRole("button", { name: "Show player roles" });
    await untilHydrated(page, roles);
    await roles.click();
    await expect(page).toHaveURL(/view=roles/);
    await expect(page.getByText("Signup preferences", { exact: true })).toBeVisible();
    await expect(page.locator('[data-view=roles] [role=img][aria-label^="Plays"]').first()).toBeVisible();
    await expectNoHorizontalOverflow(page, "Signup positions");
    const first = page.locator('a[aria-labelledby^="team-title-"]').first();
    await first.click();
    const chart = page.locator("#team-progress");
    await page.getByRole("navigation", { name: "Team sections" })
      .getByRole("link", { name: "Points" }).click();
    const week = chart.getByLabel("Inspect week");
    await expect(week).toBeEnabled();
    await chart.getByRole("button", { name: /^Week 1,/ }).click();
    await expect(week).toHaveValue("0");
    await expect(chart.locator('a[href^="/matches/"]').first()).toBeVisible();
    await expectNoHorizontalOverflow(page, "Weekly points");
    await page.locator("main [data-context-back]").click();
    await expect(roles).toHaveAttribute("aria-pressed", "true");
    await expect(first).toBeFocused();
    const cards = page.locator('a[aria-labelledby^="team-title-"]');
    const last = cards.last();
    const team = await last.getByRole("heading").innerText();
    await last.scrollIntoViewIfNeeded();
    await page.getByRole("button", { name: "Jump to section or back to top" }).click();
    const filter = page.getByRole("searchbox", { name: "Find a section" });
    await filter.fill("no-such-page-section");
    await expect(page.getByText(/No matching sections/)).toBeVisible();
    await filter.press("Escape");
    await expect(filter).toHaveValue("");
    await filter.fill(team);
    await filter.press("Enter");
    await expect(last).toBeFocused();
    await expect(last).toBeInViewport();
    clean();
  } finally {
    await db.registration.delete({ where: { id: registration.id } });
    await db.$disconnect();
  }
});
