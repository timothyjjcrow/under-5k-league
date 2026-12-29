import { expect, test } from "@playwright/test";

// What the More menu holds on every screen. Stats is a page of the season's
// own row, which the phone sheet lists above it.
const MORE_LINKS = ["Side games", "Scrims", "Standins"] as const;

test("side tools live under More on desktop and mobile", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  // A rostered admin adds My Team and account actions. The primary row must
  // fit without horizontal scrolling while More keeps side tools nearby.
  await page.goto(
    "/api/auth/dev?name=Navigation%20Stress%20Tester&steamId=76561190000991001&admin=1&redirect=/pickem",
  );

  const desktopPrimary = page.locator('header > div nav[aria-label="Primary"]');
  await expect(desktopPrimary).toBeVisible();
  await expect(
    desktopPrimary.getByRole("link", { name: "My Team", exact: true }),
  ).toBeVisible();
  await expect(desktopPrimary.getByRole("link", { name: "Stats", exact: true })).toBeVisible();
  const desktopWidth = await desktopPrimary.evaluate((nav) => ({
    client: nav.clientWidth,
    scroll: nav.scrollWidth,
  }));
  expect(
    desktopWidth.scroll,
    "desktop primary nav should not need horizontal scrolling",
  ).toBeLessThanOrEqual(desktopWidth.client);
  for (const label of MORE_LINKS) {
    await expect(
      desktopPrimary.getByRole("link", { name: label, exact: true }),
    ).toHaveCount(0);
  }

  const moreButton = page.getByRole("button", {
    name: "More",
    exact: true,
  });
  await moreButton.click();
  const more = page.getByRole("navigation", { name: "More pages" });
  for (const label of MORE_LINKS) {
    await expect(
      more.getByRole("link", { name: label, exact: true }),
    ).toBeVisible();
  }

  for (const group of ["Play", "League"]) {
    await expect(
      more.getByText(group, { exact: true }),
    ).toBeVisible();
  }
  await page.keyboard.press("Escape");
  await expect(more).toHaveCount(0);
  await expect(moreButton).toBeFocused();

  // Phones have one menu: the sheet behind the tab bar's last slot.
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(page.getByRole("button", { name: "Open menu" })).toHaveCount(0);
  await page
    .getByRole("navigation", { name: "Quick navigation" })
    .getByRole("button", { name: "More pages" })
    .click();
  const sheet = page.getByRole("navigation", {
    name: "More pages",
    exact: true,
  });
  for (const label of MORE_LINKS) {
    await expect(
      sheet.getByRole("link", { name: label, exact: true }),
    ).toBeVisible();
  }
  // Stats is one entry: its pages are tabs from there.
  await sheet.getByRole("link", { name: "Stats", exact: true }).click();
  await expect(page).toHaveURL(/\/leaders$/);
  await page.getByRole("navigation", { name: "Statistics" }).getByRole("link", { name: "Heroes" }).click();
  await expect(page).toHaveURL(/\/meta$/);
  await expect(
    page.getByRole("heading", { name: "Hero meta", exact: true }),
  ).toBeVisible();
  await expect(sheet).toHaveCount(0);
});

test("Side games is one entry, and its page moves between Pick'em and Fantasy", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  await page.getByRole("button", { name: "More", exact: true }).click();
  const more = page.getByRole("navigation", { name: "More pages" });
  for (const name of ["Pick'em", "Fantasy"]) {
    await expect(more.getByRole("link", { name, exact: true })).toHaveCount(0);
  }
  await more.getByRole("link", { name: "Side games", exact: true }).click();
  await expect(page).toHaveURL(/\/pickem$/);
  await expect(page.getByRole("heading", { name: "Side games", level: 1 })).toBeVisible();
  await page.locator("#main").getByRole("link", { name: /^Fantasy/ }).first().click();
  await expect(page).toHaveURL(/\/fantasy$/);
  await expect(page.getByRole("heading", { name: "Side games", level: 1 })).toBeVisible();
});

test("the draft room sends visitors to /teams once the season is past the draft", async ({
  page,
}) => {
  // Mid-season the auction is history: rosters, prices and the draft-night
  // recap live on /teams, and an old /draft link (Discord posts) lands there.
  await page.goto("/draft");
  await expect(page).toHaveURL(/\/teams$/);
});
