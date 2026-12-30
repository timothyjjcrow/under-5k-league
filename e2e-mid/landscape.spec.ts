import { test, expect, type Page } from "@playwright/test";
import {
  expectCarving,
  trackPageErrors,
  openPageTab,
} from "./helpers";

// Check the toolbar on the actual match, team and player detail pages.
async function expectDetailScene(
  page: Page,
  place: "match" | "team" | "profile",
  playing: boolean,
) {
  await expectCarving(page, place, playing);
  const scene = page.locator(`[data-carving="${place}"]`);
  const tools = scene.locator("..").locator(".landscape-tools");
  await expect(tools.getByRole("button", { name: "Share", exact: true })).toBeVisible();
  const artwork = (await scene.boundingBox())!;
  const bar = (await page.locator("body > header").boundingBox())!;
  const row = (await tools.boundingBox())!;
  // The first frame starts at the bottom of the site bar. Contextual
  // controls can wrap, but must stay inside the painted area.
  expect(Math.abs(artwork.y - bar.y - bar.height)).toBeLessThanOrEqual(1);
  expect(row.y).toBeGreaterThanOrEqual(artwork.y);
  expect(row.y + row.height).toBeLessThanOrEqual(artwork.y + artwork.height);
  await tools.getByRole("button", { name: "Share", exact: true }).click({ trial: true });
}

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 390, height: 664 },
]) {
  test(`panoramas span the page and leave league actions usable at ${viewport.width}px`, async ({
    page,
  }) => {
    // First visits compile the home, inhouse, schedule, match and team routes.
    test.slow();
    const noErrors = trackPageErrors(page);
    await page.setViewportSize(viewport);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("/");
    await expectCarving(page, "home", true);
    await page
      .locator("#season-overview")
      .getByRole("link", { name: /Play an inhouse/ })
      .click();

    await expectCarving(page, "inhouse", true);
    await expect(
      page.getByRole("region", { name: "Inhouse queue" }),
    ).toBeInViewport({ ratio: 0.99 });
    await openPageTab(page, "Inhouse", /^Play later/);
    await expect(page.locator("#play-later")).toBeInViewport();
    if (viewport.width < 768) {
      await openPageTab(page, "Inhouse", "Queue");
      await page.getByRole("link", { name: "Sign in to queue" }).click();
      await expect(page).toHaveURL(/\/login\?next=/);
      await expectCarving(page, "lake", true);
      await expect(
        page.getByRole("link", { name: "View the lobby as a guest" }),
      ).toHaveAttribute("href", "/inhouse");
    }

    await page.goto("/schedule");
    await expectCarving(page, "schedule", true);
    const calendar = page.getByRole("button", { name: "Add to calendar" });
    await calendar.click();
    const apps = page.getByRole("list", { name: "Calendar apps" });
    await expect(apps).toBeInViewport({ ratio: 1 });
    // Check the popover isn't clipped by the art or behind the fixtures.
    await apps.getByRole("link").last().click({ trial: true });
    await page.keyboard.press("Escape");
    await expect(calendar).toBeFocused();
    await page
      .getByRole("article", { name: / · Upcoming$/ })
      .getByRole("link", { name: /^Match page ?: / })
      .first()
      .click();
    await expectDetailScene(page, "match", true);
    const teams = page.locator('#series-score a[href^="/teams/"]');
    await expect(teams).toHaveCount(2);
    await teams.first().click();
    await expect(page).toHaveURL(/\/teams\//);
    await expectDetailScene(page, "team", true);
    const identity = page.locator('[data-carving="team"]').locator("..");
    // The strip is thin enough for the team's tabs to start on the first screen.
    await expect(page.getByRole("tablist", { name: "Team pages" })).toBeInViewport({ ratio: 1 });
    await identity.locator('a[href^="/players/"]').first().click();
    await expect(page).toHaveURL(/\/players\//);
    await expectDetailScene(page, "profile", true);
    noErrors();
  });
}

test("reduced motion starts paused on home, the series page and the queue", async ({
  page,
}) => {
  const noErrors = trackPageErrors(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expectCarving(page, "home", false);
  await page.getByRole("button", { name: "Show moonlight" }).click();
  const moonlight = page.locator("[data-moon]");
  await expect(moonlight).toHaveCSS("opacity", "1");
  await page.getByRole("button", { name: "Show sunset" }).click();
  await expect(moonlight).toHaveCSS("opacity", "0");
  await page
    .locator("#this-week")
    .getByRole("link", { name: /Match details and check-in$/ })
    .first()
    .click();
  await expectDetailScene(page, "match", false);
  await page.goto("/inhouse");
  await expectCarving(page, "inhouse", false);
  noErrors();
});

test("the sky can be held across navigation and returned to automatic mode", async ({
  page,
}) => {
  const noErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 320, height: 720 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expectCarving(page, "home", false);
  await page.getByRole("button", { name: "Show moonlight" }).click();
  await page.goto("/teams");
  await expectCarving(page, "teams", false);
  await page.goto("/");
  await expectCarving(page, "home", false);
  await expect(page.locator("[data-moon]")).toHaveCSS(
    "opacity",
    "1",
  );
  const auto = page.getByRole("button", {
    name: /restore the day and night cycle/,
  });
  await expect(auto).toBeInViewport({ ratio: 1 });
  await auto.click();
  await expect(auto).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Show moonlight" }),
  ).toBeFocused();
  await expect(page.locator("[data-moon]")).toHaveCSS(
    "opacity",
    "0",
  );
  noErrors();
});

test("the queue, team sign-in and guide headers follow changes to reduced motion", async ({
  page,
}) => {
  const noErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 390, height: 760 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/inhouse");
  await expectCarving(page, "inhouse", true);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expectCarving(page, "inhouse", false);
  await page.reload();
  await expectCarving(page, "inhouse", false);
  await page.goto("/login?next=/teams");
  await expectCarving(page, "teams", false);
  await expect(
    page.getByRole("link", { name: "View teams as a guest" }),
  ).toHaveAttribute("href", "/teams");
  await page.goto("/hall-of-fame");
  await expectCarving(page, "history", false);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expectCarving(page, "history", true);
  await page.goto("/how-it-works");
  await expectCarving(page, "guide", true);
  noErrors();
});

test("the Players carving follows a resize and keeps Compare reachable", async ({
  page,
}) => {
  const noErrors = trackPageErrors(page);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/players");
  for (const width of [320, 768, 1024, 1920, 3440, 1440]) {
    await page.setViewportSize({ width, height: 780 });
    await expectCarving(page, "players", true);
    await page
      .locator('main header a[href="/players/compare"]')
      .click({ trial: true });
  }
  noErrors();
});

test("league page headings span the desktop with the correct artwork", async ({
  page,
}) => {
  test.slow();
  const noErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 1440, height: 800 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  for (const [path, place] of [
    ["/news", "guide"],
    ["/teams", "teams"],
    ["/login?next=/teams", "teams"],
    ["/records", "history"],
    ["/leaders", "history"],
    ["/seasons", "history"],
    ["/meta", "heroes"],
    ["/fantasy", "games"],
    ["/pickem", "games"],
    ["/rules", "guide"],
    ["/scrims", "match"],
    ["/standins", "teams"],
    ["/players/compare", "profile"],
    ["/watch", "match"],
  ] as const) {
    await page.goto(path);
    await expectCarving(page, place, true);
    await expect(page.locator("main h1")).toHaveCount(1);
  }
  noErrors();
});

test("detail headings and filtered sign-in links keep their scene at phone width", async ({
  page,
}) => {
  test.slow();
  const noErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 320, height: 640 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const usable = (path: string) =>
    page
      .locator(
        path.startsWith("/login")
          ? 'main a[href^="/api/auth/steam"]'
          : "main header a",
      )
      .first()
      .click({ trial: true });
  for (const path of ["/inhouse/history", "/inhouse/history/duels"]) {
    await page.goto(path);
    await expectCarving(page, "lake", false);
    await usable(path);
  }
  for (const [path, place] of [
    ["/players/compare", "profile"],
    ["/login?next=%2Fplayers%2Fcompare", "profile"],
    ["/login?next=%2Fdraft", "draft"],
    ["/login?next=%2Fpickem", "games"],
    ["/login?next=%2Ffantasy", "games"],
    ["/login?next=%2Fstandins", "teams"],
    ["/login?next=%2Fscrims", "match"],
    ["/login?next=%2Fschedule%3Fweek%3D2", "schedule"],
    ["/login?next=%2Fplayers", "players"],
  ] as const) {
    await page.goto(path);
    await expectCarving(page, place, false);
    await usable(path);
  }
  noErrors();
});
