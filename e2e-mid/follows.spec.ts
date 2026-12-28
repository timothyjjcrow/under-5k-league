import path from "node:path";
import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";
import { MID_DB_URL } from "../playwright.midseason.config";
import { expectNoHorizontalOverflow, trackPageErrors, untilHydrated } from "./helpers";

if (MID_DB_URL !== "file:" + path.resolve(__dirname, "../prisma/e2e-fixture.db")) {
  throw new Error("Expected the isolated midseason fixture");
}
const db = new PrismaClient({ datasources: { db: { url: MID_DB_URL } } });
test.afterAll(async () => { await db.$disconnect(); });

test("following a player and team delivers one private spoiler-safe result", async ({ page }) => {
  test.setTimeout(120_000);
  const check = trackPageErrors(page);
  const main = page.locator("#main");
  const header = page.getByRole("banner");
  const bell = header.getByRole("button", { name: /^Alerts/ });
  const menu = page.getByRole("navigation", { name: "Alerts", exact: true });
  const inbox = main.locator("[data-following]");
  const result = inbox.locator('[data-follow-event="result"]');
  const settings = inbox.locator("#settings");
  const login = async (user: { steamId: string; name: string }, redirect: string) =>
    page.goto("/api/auth/dev?" + new URLSearchParams({ steamId: user.steamId, name: user.name, redirect }));

  await page.goto("/me/following");
  await expect(page).toHaveURL(url => url.pathname === "/login" && url.searchParams.get("next") === "/me/following");
  await expect(inbox).toHaveCount(0);

  // Only use previously empty accounts. No Discord links or DM opt-ins are needed.
  const empty = { followRules: { none: {} }, followReceipts: { none: {} }, notificationPreference: null, discordId: null };
  const member = await db.teamMember.findFirstOrThrow({
    where: { isCaptain: false, season: { isActive: true }, user: empty }, include: { user: true },
  });
  const { user: viewer } = await db.teamMember.findFirstOrThrow({
    where: { seasonId: member.seasonId, isCaptain: false, teamId: { not: member.teamId }, user: empty },
    include: { user: true },
  });
  const fixtures = await db.match.findMany({
    where: { seasonId: member.seasonId, status: "COMPLETED",
      OR: [{ homeTeamId: member.teamId }, { awayTeamId: member.teamId }] },
    select: { id: true, completedAt: true, homeScore: true, awayScore: true, games: { select: { players: true } } },
  });
  const fixture = fixtures.find(match => match.games.some(game =>
    JSON.parse(game.players).some((p: { userId?: string }) => p.userId === member.userId)));
  if (!fixture) throw new Error("Expected a completed fixture with this roster member");
  const where = { userId: viewer.id };
  const profile = "/players/" + member.userId;
  const team = "/teams/" + member.teamId;
  const match = "/matches/" + fixture.id;
  const score = fixture.homeScore + "–" + fixture.awayScore;
  try {
    // Isolate the shared follow receipt from the player's own team notices.
    await db.notificationPreference.create({ data: { ...where, enabled: "following", revision: randomUUID() } });
    await page.setViewportSize({ width: 375, height: 812 });
    await login(viewer, profile);
    for (const kind of ["player", "team"] as const) {
      if (kind === "team") await page.goto(team);
      const control = main.locator('[data-follow-control="' + kind + '"]');
      const toggle = control.locator("[data-follow-toggle]");
      await untilHydrated(page, toggle);
      // One tap follows with the usual alerts; the button then opens them.
      await toggle.click();
      await expect(toggle).toContainText("Following");
      await toggle.click();
      await expect(control.locator("[data-follow-hide]")).toBeChecked();
      await expect(control.locator("[data-follow-discord]")).toHaveCount(0);
      const categories = control.locator("[data-follow-category]");
      await expect(categories).toHaveCount(5);
      for (const category of await categories.all()) {
        await expect(category).toBeChecked();
        if (await category.getAttribute("data-follow-category") !== "result") await category.uncheck();
      }
      // The stricter of the two overlapping preferences should win.
      if (kind === "team") await control.locator("[data-follow-hide]").uncheck();
      await expectNoHorizontalOverflow(page, kind + " follow settings on a phone");
      await control.locator("[data-follow-submit]").click();
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
      await expect(toggle).toContainText("Following");
    }
    expect(await db.followRule.findMany({
      where, orderBy: { kind: "asc" }, select: { subjectId: true, discordId: true, hideScores: true, categories: true },
    })).toEqual([
      { subjectId: member.userId, discordId: null, hideScores: true, categories: "result" },
      { subjectId: member.teamId, discordId: null, hideScores: false, categories: "result" },
    ]);

    await page.keyboard.press("Meta+k");
    const search = page.getByRole("dialog", { name: "Search league" });
    await search.getByRole("searchbox").fill("notifications");
    await search.locator('a[href="/me/following"]').click();
    await expect(inbox).toBeVisible();
    await expect(result).toHaveCount(0);
    await db.match.update({ where: { id: fixture.id }, data: { completedAt: new Date() } });

    // Home keeps the feed out of the page flow. Previewing it leaves the result unread.
    await page.setViewportSize({ width: 320, height: 760 });
    await page.goto("/");
    await expect(bell).toHaveAccessibleName(/1 unread/);
    await untilHydrated(page, bell);
    await expect(main.locator('a[href="/me/following"]')).toHaveCount(0);
    await expect(menu).toBeHidden();
    await bell.click();
    await expect(menu).toBeInViewport();
    await expect(menu.locator('a[href="' + profile + '"]')).toBeVisible();
    await expect(menu.locator('a[href="' + team + '"]')).toBeVisible();
    const preview = menu.getByRole("link", { name: /Final score available/ });
    await expect(preview).toHaveAttribute("href", match);
    await expect(preview).toContainText(member.user.name);
    await expect(preview).not.toContainText(score);
    await expectNoHorizontalOverflow(page, "Following menu on a phone");
    await preview.press("Escape");
    await expect(menu).toBeHidden();
    await expect(bell).toBeFocused();
    await page.keyboard.press("Enter");
    await page.keyboard.press("Tab");
    const allUpdates = menu.getByRole("link", { name: "View all alerts" });
    await expect(allUpdates).toBeFocused();
    await allUpdates.press("Enter");
    await expect(page).toHaveURL("/me/notifications");
    await expect(main.locator('[data-notification="following"]')).toHaveAttribute("data-read", "false");
    await expect(main.locator('[data-notification="following"]')).not.toContainText(score);
    await main.getByRole("navigation", { name: "Account pages" }).getByRole("link", { name: "Following" }).click();
    await expect(page).toHaveURL("/me/following");
    await expect(menu).toBeHidden();
    await expect(result).toHaveCount(1);
    await expect(result).toHaveAttribute("data-read", "false");
    await expect(result).toContainText(member.user.name);
    const link = result.locator("a");
    await expect(link).toHaveAttribute("href", match);
    await expect(link).toContainText("Final score available");
    await expect(link).not.toContainText(score);
    await expect(settings.locator('a[href="' + profile + '"]')).toBeVisible();
    await expect(settings.locator('a[href="' + team + '"]')).toBeVisible();
    await expectNoHorizontalOverflow(page, "private feed and follow settings");
    await inbox.getByRole("link", { name: "My follows (2)" }).click();
    await expect(settings).toBeInViewport();
    await settings.getByRole("link", { name: "Back to updates" }).click();
    await expect(result).toBeInViewport();
    const plans = inbox.getByRole("link", { name: /My casts and reminders/ });
    await plans.click();
    await expect(main.locator("[data-tv-no-plans]")).toContainText("No upcoming casts or reminders");
    await main.getByRole("button", { name: "Browse all upcoming matches" }).click();
    await expect(page).toHaveURL(/\/watch#tv-schedule$/);
    await page.reload();
    await expect(main.locator("[data-tv-plan]").first()).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(url => url.pathname === "/me/following");
    const readAll = inbox.locator('[data-inbox-action="all"]');
    await untilHydrated(page, readAll);
    const category = inbox.getByRole("combobox", { name: "Update type" });
    await category.selectOption("live");
    await expect(result).toHaveCount(0);
    await category.selectOption("result");
    await expect(result).toBeVisible();
    await expect(readAll).toHaveText("Mark shown read");
    await category.selectOption("");
    await readAll.click();
    await expect(result).toHaveAttribute("data-read", "true");
    await inbox.getByLabel("Unread only").check();
    await expect(result).toHaveCount(0);
    await inbox.getByLabel("Unread only").uncheck();
    await page.reload();
    await expect(result).toHaveAttribute("data-read", "true");
    expect(await db.followReceipt.count({ where: { ...where, readAt: { not: null }, attemptedAt: null } })).toBe(1);

    // The shortcut still leads to saved follows when everything has been read.
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/");
    await untilHydrated(page, bell);
    await expect(bell).toHaveAccessibleName("Alerts");
    await bell.click();
    await expect(menu.locator('a[href="' + profile + '"]')).toBeVisible();
    await main.locator("h1").click();
    await expect(menu).toBeHidden();
    await bell.click();
    await menu.locator('a[href="/me/following#settings"]').click();
    await expect(page).toHaveURL("/me/following#settings");
    await expect(settings).toBeInViewport();

    // The bell remains available without follows. Private shortcuts never transfer.
    await login(member.user, "/");
    const account = header.getByRole("button", { name: /^Account —/ });
    await untilHydrated(page, account);
    await expect(bell).toBeVisible();
    await bell.click();
    await expect(menu.getByRole("link", { name: /My follows.*0/ })).toBeVisible();
    await expect(menu.locator('a[href="' + profile + '"]')).toHaveCount(0);
    await account.click();
    await page.getByRole("navigation", { name: "Account", exact: true })
      .getByRole("link", { name: "Following", exact: true }).click();
    await expect(page).toHaveURL("/me/following");
    await expect(inbox).toBeVisible();
    await expect(settings.locator("[data-follow-control]")).toHaveCount(0);
    await expect(result).toHaveCount(0);
    await login(viewer, "/me/following");
    await expect(result).toHaveAttribute("data-read", "true");
    for (const kind of ["player", "team"]) {
      const control = settings.locator('[data-follow-control="' + kind + '"]');
      const toggle = control.locator("[data-follow-toggle]");
      await untilHydrated(page, toggle);
      await toggle.click();
      await expect(control.locator("[data-follow-hide]")).toBeChecked({ checked: kind === "player" });
      await expectNoHorizontalOverflow(page, "desktop follow management");
      await control.locator("[data-follow-remove]").click();
      await expect(control).toHaveCount(0);
      if (kind === "player") {
        await expect(link).toContainText(score);
        await expect(result).not.toContainText(member.user.name);
        await expect(result).toHaveAttribute("data-read", "true");
      }
    }
    await expect(result).toHaveCount(0);
    expect(await db.followRule.count({ where })).toBe(0);
    check();
  } finally {
    await db.$transaction([
      db.match.update({ where: { id: fixture.id }, data: { completedAt: fixture.completedAt } }),
      db.followReceipt.deleteMany({ where }),
      db.followRule.deleteMany({ where }),
      db.notificationPreference.deleteMany({ where }),
    ]);
  }
});

test("the sitewide bell works without follows and saves each account’s preferences", async ({ page }) => {
  test.setTimeout(90_000);
  const check = trackPageErrors(page);
  const bell = page.getByRole("banner").getByRole("button", { name: /^Alerts/ });
  const menu = page.getByRole("navigation", { name: "Alerts", exact: true });
  const main = page.locator("#main");
  await page.goto("/me/notifications");
  await expect(page).toHaveURL(url => url.pathname === "/login" && url.searchParams.get("next") === "/me/notifications");
  await expect(bell).toHaveCount(0);
  expect((await page.request.get("/api/notifications")).status()).toBe(401);

  const user = await db.user.findFirstOrThrow({
    where: { followRules: { none: {} }, notificationPreference: null, followReceipts: { none: {} } },
  });
  const where = { userId: user.id };
  const post = await db.newsPost.create({ data: { title: "Match night update", body: "Fixture news", pinned: true } });
  try {
    await page.setViewportSize({ width: 320, height: 720 });
    await page.goto("/api/auth/dev?" + new URLSearchParams({ steamId: user.steamId, name: user.name, redirect: "/schedule" }));
    await untilHydrated(page, bell);
    await expect(bell).toHaveAccessibleName(/unread/);
    await bell.click();
    await expect(menu).toBeInViewport();
    await expectNoHorizontalOverflow(page, "inner page notifications");
    await menu.getByRole("link", { name: "Alert settings" }).click();
    await expect(page).toHaveURL("/me/notifications#settings");
    const mute = main.getByRole("button", { name: "Mute all" });
    const save = main.getByRole("button", { name: "Save changes" });
    await untilHydrated(page, mute);
    await main.locator("summary").filter({ hasText: "League & account" }).click();
    const news = main.getByLabel("Pinned league announcements");
    await expect(news).toBeChecked();
    await mute.click();
    await expect(news).not.toBeChecked();
    await save.click();
    await expect.poll(async () => (await db.notificationPreference.findUnique({ where }))?.enabled).toBe("");
    await expect(bell).toHaveAccessibleName("Alerts");
    await page.reload();
    await untilHydrated(page, mute);
    await expect(main.locator('input[type="checkbox"]:checked')).toHaveCount(0);
    await main.locator("summary").filter({ hasText: "League & account" }).click();
    await news.check();
    await expectNoHorizontalOverflow(page, "notification settings");
    await save.click();
    await expect(bell).toHaveAccessibleName("Alerts · 1 unread");
    await bell.click();
    await expect(menu.getByRole("link", { name: /Match night update/ })).toBeVisible();
    await menu.getByRole("link", { name: "View all alerts" }).click();
    const row = main.locator('[data-notification="announcement"]');
    await expect(row).toHaveAttribute("data-read", "false");
    await expectNoHorizontalOverflow(page, "notification inbox");
    await row.getByRole("button", { name: "Mark read" }).click();
    await expect(row).toHaveAttribute("data-read", "true");
    await expect(bell).toHaveAccessibleName("Alerts");
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/players");
    await untilHydrated(page, bell);
    await bell.press("Enter");
    await expect(menu.getByRole("link", { name: /Match night update/ })).toBeVisible();
    await expect(bell).toHaveAccessibleName("Alerts");
    await page.keyboard.press("Escape");
    await expect(bell).toBeFocused();
    check();
  } finally {
    await db.$transaction([
      db.newsPost.delete({ where: { id: post.id } }),
      db.notificationPreference.deleteMany({ where }),
      db.followReceipt.deleteMany({ where }),
    ]);
  }
});
