import { test, expect } from "@playwright/test";
import { openPageTab, expectNoHorizontalOverflow, trackPageErrors } from "./helpers";

test("team sections jump to the roster and retain the team in its schedule link", async ({
  page,
}) => {
  const assertNoErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/teams");
  await page.locator('#main a[href^="/teams/"]').first().click();
  await expect(page).toHaveURL(/\/teams\/[^/]+$/);
  const teamId = new URL(page.url()).pathname.split("/").pop();
  await openPageTab(page, "Team pages", "Matches");
  await expect(page).toHaveURL(/#team-matches$/);
  await expect(page.locator("#team-matches")).toBeVisible();
  await expect(page.locator("#team-roster")).toBeHidden();
  // A link to a section opens the tab that holds it.
  await page.goto(`/teams/${teamId}#team-heroes`);
  await expect(page.locator("#team-heroes")).toBeInViewport();
  await openPageTab(page, "Team pages", "Matches");
  await expectNoHorizontalOverflow(page, "team sections");
  await page
    .getByRole("link", { name: "Team schedule", exact: true })
    .click();
  await expect(page).toHaveURL(
    new RegExp(`/schedule\\?team=${teamId}#fixtures$`),
  );
  assertNoErrors();
});

test("a player's tabs hold each kind of detail, and old section links still land on it", async ({
  page,
}) => {
  const assertNoErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 390, height: 844 });
  // Start from a leaderboard so the profile belongs to someone with league
  // games: the tabs only exist once there are games to list.
  await page.goto("/leaders");
  await page
    .locator('#main a[href^="/players/"]:not([href*="compare"])')
    .first()
    .click();
  const tabs = page.getByRole("navigation", { name: "Player pages" });
  await expect(tabs.getByRole("link", { name: "Overview" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { name: /^(Season|Career) form$/ })).toBeVisible();
  const player = new URL(page.url()).pathname;
  const name = (await page.locator("#main h1").textContent())!;
  for (const [label, section] of [
    ["Games", "#player-matches"],
    ["Heroes & pubs", "#player-heroes"],
    ["Career", "#career-card"],
    ["Rivals", "#directory"],
  ]) {
    await tabs.getByRole("link", { name: label, exact: true }).click();
    await expect(tabs.getByRole("link", { name: label, exact: true })).toHaveAttribute("aria-current", "page");
    await expect(page.locator(section)).toBeVisible();
    await expect(page.locator("#main h1")).toHaveText(name);
    await expectNoHorizontalOverflow(page, label);
  }
  // Links shared before the page had tabs name a section, not a tab.
  await page.goto(player + "#player-matches");
  await expect(page).toHaveURL(new RegExp(player + "/games#player-matches$"));
  await expect(page.locator("#player-matches h2")).toBeVisible();
  assertNoErrors();
});
