import { expect, test } from "@playwright/test";
import { expectNoHorizontalOverflow, trackPageErrors, untilHydrated } from "./helpers";

test("sitewide spoiler protection keeps links, masks scores and follows the viewer across tabs", async ({ page, context }) => {
  const check = trackPageErrors(page);
  const reveal = page.getByRole("button", { name: "Reveal results", exact: true });
  const liveScore = page.getByRole("img", { name: /Live — series at 1–0/ });
  await page.goto("/watch");
  const hide = page.locator("#main").getByRole("button", { name: "Hide results sitewide", exact: true });
  // One switch; hiding results everywhere is offered once it is on.
  await expect(hide).toHaveCount(0);
  const scores = page.locator("#main").getByRole("button", { name: "Hide scores", exact: true });
  await untilHydrated(page, scores);
  await scores.click();
  await hide.click();
  await expect(reveal).toBeVisible();

  await page.goto("/");
  await expect(reveal).toBeVisible();
  await expect(liveScore).toHaveCount(0);
  const weekCard = page.locator("#this-week");
  await weekCard.getByRole("button", { name: /^Week 1:/ }).click();
  await expect(weekCard.getByRole("list", { name: "Week 1 series" })).not.toContainText(/\d/);
  const recent = weekCard.locator('li:visible a[href^="/matches/"]').first();
  await expect(recent).toBeVisible();
  const path = await recent.getAttribute("href");
  expect(path).toBeTruthy();

  const match = await context.newPage();
  const scoreboard = match.locator("#series-score");
  await match.goto(path!);
  await expect(match.getByRole("button", { name: "Reveal results", exact: true })).toBeVisible();
  await expect(scoreboard).toContainText("VS");
  await expect(scoreboard).not.toContainText("Series winner");
  await expect(match.getByRole("tablist", { name: "Games" })).toHaveCount(0);
  await expect(match.locator("#main").getByRole("button", { name: "Show results sitewide" }).first()).toBeVisible();

  await page.goto("/teams");
  const teams = page.getByRole("region", { name: "Team rosters" });
  await expect(teams).toBeVisible();
  await expect(teams.locator('[title="Recent series, newest first"]')).toHaveCount(0);
  await teams.locator('a[href^="/teams/"]:not([href*="#"])').first().click();
  await expect(page.locator("#team-overview")).toBeVisible();
  await expect(page.locator('[aria-label="Regular season record and roster average"]')).toHaveCount(0);

  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/schedule");
  await expect(reveal).toBeVisible();
  await expect(liveScore).toHaveCount(0);
  await expect(page.locator('#fixtures [aria-label*="series at"]')).toHaveCount(0);
  await expect(page.locator("#fixtures").getByRole("img", { name: "Live", exact: true }).first()).toBeVisible();
  await expectNoHorizontalOverflow(page, "Schedule with hidden scores");
  await reveal.click();
  await expect(liveScore.first()).toBeVisible();
  await expect(scoreboard.getByRole("img", { name: / \d+, .* \d+$/ })).toBeVisible();
  await match.close();
  check();
});

test("the bell can reveal an existing alert without refetching or changing the TV preference", async ({ page }) => {
  const check = trackPageErrors(page);
  let requests = 0;
  await page.route("**/api/notifications", async route => {
    const preview = await (await route.fetch()).json();
    requests++;
    await route.fulfill({ json: {
      ...preview, unread: 1,
      items: [{
        key: "sample", kind: "following", title: "Team A 2–0 Team B",
        safeTitle: "Final score available · Team A vs Team B", at: Date.now(), read: false, href: "/schedule",
      }],
    } });
  });
  await page.goto("/api/auth/dev?" + new URLSearchParams({
    name: "Player", steamId: "76561190000991003", redirect: "/watch",
  }));
  const guide = page.locator("#main");
  const hide = guide.getByRole("button", { name: "Hide scores", exact: true });
  await untilHydrated(page, hide);
  await hide.click();
  await guide.getByRole("button", { name: "Hide results sitewide", exact: true }).click();
  const bell = page.getByRole("button", { name: /Alerts · 1 unread/ });
  await bell.click();
  const alerts = page.getByRole("navigation", { name: "Alerts", exact: true });
  await expect(alerts).toContainText("Team A vs Team B");
  await expect(alerts).not.toContainText("2–0");
  const initial = requests;
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Reveal results", exact: true }).click();
  await expect(guide.getByRole("button", { name: "Show scores", exact: true })).toBeVisible();
  await bell.click();
  await expect(alerts).toContainText("Team A 2–0 Team B");
  expect(requests).toBe(initial);
  check();
});

for (const width of [1280, 390]) {
  test(`page tabs stay put when results appear above them, ${width}px`, async ({ page }) => {
    const check = trackPageErrors(page);
    await page.addInitScript(() => localStorage.setItem("league.hideResults", "1"));
    await page.setViewportSize({ width, height: 844 });
    const reveal = page.getByRole("button", { name: "Reveal results", exact: true });
    // From the page title, since the hidden-results bar itself takes a row.
    const drop = async (label: string) => {
      const title = await page.getByRole("heading", { level: 1 }).boundingBox();
      const tabs = await page.locator(`[aria-label="${label}"]`).boundingBox();
      return Math.round(tabs!.y - title!.y);
    };
    await page.goto("/leaders");
    const player = await page.locator('#main a[href^="/players/"]:not([href*="compare"])').first().getAttribute("href");
    await page.goto("/teams");
    const team = await page.getByRole("region", { name: "Team rosters" })
      .locator('a[href^="/teams/"]:not([href*="#"])').first().getAttribute("href");
    for (const [path, label, result] of [
      [player!, "Player pages", page.getByRole("group", { name: "Recent league games, newest first" })],
      [team!, "Team pages", page.locator('[aria-label="Regular season record and roster average"]')],
    ] as const) {
      await page.goto(path);
      await untilHydrated(page, reveal);
      await expect(result).toHaveCount(0);
      const hidden = await drop(label);
      await reveal.click();
      await expect(result).toBeVisible();
      expect.soft(await drop(label), label).toBe(hidden);
    }
    check();
  });
}
