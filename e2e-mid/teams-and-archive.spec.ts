import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";
import { MID_DB_URL } from "../playwright.midseason.config";
import { openPageTab, expectNoHorizontalOverflow, trackPageErrors, untilHydrated } from "./helpers";

const db = new PrismaClient({ datasources: { db: { url: MID_DB_URL } } });
test.afterAll(async () => { await db.$disconnect(); });

test("find a roster by player and narrow the team's fixture list", async ({ page }) => {
  const assertNoErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 320, height: 800 });
  await page.goto("/teams");
  const directory = page.getByRole("region", { name: "Team rosters" });
  const search = directory.getByRole("searchbox", { name: "Search by team or player" });
  await untilHydrated(page, search);
  const teams = directory.locator('a[href^="/teams/"]:not([aria-hidden]):not([href*="#"])');
  const count = await teams.count();
  expect(count).toBeGreaterThan(1);
  const first = await teams.first().getAttribute("href");
  await teams.last().scrollIntoViewIfNeeded();
  const jump = page.getByRole("button", { name: "Jump to section or back to top" });
  await jump.click();
  const menu = page.getByRole("dialog", { name: "On this page" });
  const firstName = await teams.first().getByRole("heading").innerText();
  await menu.getByRole("button", { name: firstName, exact: true }).click();
  await expect(teams.first()).toBeFocused();
  await expect(teams.first()).toBeInViewport();
  const sort = directory.getByRole("combobox", { name: "Sort teams by" });
  await sort.selectOption("name");
  const sorted = await directory.getByRole("heading", { level: 3 }).allTextContents();
  expect(sorted).toHaveLength(count);
  expect(sorted).toEqual([...sorted].sort((a, b) => a.localeCompare(b, "en", {
    sensitivity: "base", numeric: true,
  })));
  await sort.selectOption("default");
  await expect(teams.first()).toHaveAttribute("href", first!);
  await expectNoHorizontalOverflow(page, "team directory filters");
  // Use the name beside the avatar, excluding its initials and captain badge.
  const name = await directory.locator('a[href^="/players/"] > span:nth-child(2)')
    .first().innerText();
  await search.fill(name);
  await expect(teams).toHaveCount(1);
  await expect(teams.first()).toHaveAttribute("href", first!);
  const series = directory.locator('a[href^="/matches/"]');
  await expect(series).toHaveCount(1);
  const matchup = await series.getAttribute("href");
  await search.fill("no matching roster");
  await expect(directory.getByRole("status")).toContainText("No teams found");
  await search.press("Escape");
  await expect(teams).toHaveCount(count);
  await teams.first().click();
  await expect(page.locator("#team-overview a[href^='/matches/']")).toHaveAttribute("href", matchup!);

  await openPageTab(page, "Team pages", "Matches");
  const list = page.locator("#team-matches");
  const rows = list.locator('a[href^="/matches/"]');
  const filters = list.getByRole("group", { name: "Filter team matches" });
  const results = filters.getByRole("button", { name: /^Results/ });
  await untilHydrated(page, results);
  const all = await rows.count();
  await results.click();
  await expect(results).toHaveAttribute("aria-pressed", "true");
  const completed = await rows.count();
  expect(completed).toBeGreaterThan(0);
  expect(completed).toBeLessThan(all);
  await filters.getByRole("button", { name: /^Open/ }).click();
  await expect(rows).toHaveCount(all - completed);
  await filters.getByRole("button", { name: /^All/ }).click();
  await expect(rows).toHaveCount(all);
  await expectNoHorizontalOverflow(page, "team filters");
  assertNoErrors();
});

test("season shortcuts lead to searchable rosters and individual weeks", async ({ page }) => {
  const assertNoErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/seasons");
  // The season being played has its own pages; its archive page still works.
  const shortcuts = page.getByRole("navigation", { name: /shortcuts$/ }).first();
  await expect(shortcuts.getByRole("link", { name: "Rosters" })).toHaveAttribute("href", "/teams");
  const { id } = await db.season.findFirstOrThrow({ where: { isActive: true } });
  await page.goto("/seasons/" + id + "#rosters");
  const search = page.locator("#rosters").getByRole("searchbox");
  await untilHydrated(page, search);
  await search.fill("no matching roster");
  await expect(page.locator("#rosters").getByRole("status")).toContainText("No teams found");
  await page.getByRole("button", { name: "Clear roster search" }).click();
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("");

  const weekly = page.getByRole("navigation", { name: "Weekly results and honors" });
  const first = weekly.getByRole("link").first();
  const week = (await first.getAttribute("href"))!.split("/").pop();
  await first.click();
  await expect(page.getByRole("heading", { name: `Week ${week} wrap` })).toBeVisible();
  await expect(page.getByRole("table", { name: `League standings after week ${week}` }))
    .toBeVisible();
  await expect(page.getByRole("button", { name: "Share", exact: true })).toBeVisible();
  await expectNoHorizontalOverflow(page, "weekly standings");
  assertNoErrors();
});

test("following a team works across list, profile, reload and filtered return", async ({ page }) => {
  const noErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 320, height: 812 });
  await page.goto("/teams");
  const directory = page.getByRole("region", { name: "Team rosters" });
  const compact = directory.getByRole("button", { name: "Compact list" });
  await untilHydrated(page, compact);
  const all = directory.locator("a[aria-labelledby^='team-title-']");
  const count = await all.count();
  expect(count).toBeGreaterThan(1);
  const first = await all.first().getAttribute("href");
  const name = await all.first().getByRole("heading").innerText();
  const star = directory.getByRole("button", { name: `Follow ${name}`, exact: true });
  const search = directory.getByRole("searchbox");
  const sort = directory.getByRole("combobox", { name: "Sort teams by" });
  // A phone opens on the compact list; the button swaps to cards and back.
  await expect(compact).toHaveAttribute("aria-pressed", "true");
  await compact.click();
  await expect(page).toHaveURL(/view=cards/);
  await expect(directory.locator('a[href^="/players/"]').first()).toBeVisible();
  await compact.click();
  await expect(compact).toHaveAttribute("aria-pressed", "true");
  await expect(directory.locator('a[href^="/players/"]').first()).toBeHidden();
  await expect(directory.locator('a[href^="/matches/"]').first()).toBeVisible();
  await star.press("Space");
  await expect(star).toHaveAttribute("aria-pressed", "true");
  await directory.getByRole("button", { name: "Following (1)" }).click();
  await expect(all).toHaveCount(1);
  await sort.selectOption("name");
  // Follow the link before the debounced search update fires.
  await search.fill(name);
  await all.first().click();
  await expect(page).toHaveURL(new RegExp(`${first}$`));
  const detailStar = page.getByRole("button", { name: `Follow ${name}`, exact: true });
  await expect(detailStar).toHaveAttribute("aria-pressed", "true");
  await expect(detailStar).toHaveText("Following");
  await page.reload();
  await expect(detailStar).toHaveAttribute("aria-pressed", "true");
  await page.locator("#main [data-context-back]").click();
  await expect(search).toHaveValue(name);
  await expect(sort).toHaveValue("name");
  await expect(compact).toHaveAttribute("aria-pressed", "true");
  await expect(all).toHaveCount(1);
  await expect(all.first()).toBeFocused();
  await expectNoHorizontalOverflow(page, "followed team at 320px");
  await directory.getByRole("button", { name: "Clear filters" }).click();
  await expect(all).toHaveCount(count);
  await star.click();
  await expect(star).toHaveAttribute("aria-pressed", "false");
  await page.reload();
  await expect(star).toHaveAttribute("aria-pressed", "false");
  await expect(directory.getByRole("button", { name: "Following (1)" })).toHaveCount(0);
  noErrors();
});
