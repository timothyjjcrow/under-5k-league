import path from "node:path";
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
  const inbox = main.locator("[data-following]");
  const result = inbox.locator('[data-follow-event="result"]');
  const settings = inbox.locator("#settings");
  const login = async (user: { steamId: string; name: string }, redirect: string) =>
    page.goto("/api/auth/dev?" + new URLSearchParams({ steamId: user.steamId, name: user.name, redirect }));

  await page.goto("/me/following");
  await expect(page).toHaveURL(url => url.pathname === "/login" && url.searchParams.get("next") === "/me/following");
  await expect(inbox).toHaveCount(0);

  // Only use previously empty accounts. No Discord links or DM opt-ins are needed.
  const empty = { followRules: { none: {} }, followReceipts: { none: {} }, discordId: null };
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
    await page.setViewportSize({ width: 375, height: 812 });
    await login(viewer, profile);
    for (const kind of ["player", "team"] as const) {
      if (kind === "team") await page.goto(team);
      const control = main.locator('[data-follow-control="' + kind + '"]');
      const toggle = control.locator("[data-follow-toggle]");
      await untilHydrated(page, toggle);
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
    await page.reload();
    await expect(result).toHaveCount(1);
    await expect(result).toHaveAttribute("data-read", "false");
    const link = result.locator("a");
    await expect(link).toHaveAttribute("href", match);
    await expect(link).toContainText("Final score available");
    await expect(link).not.toContainText(score);
    await expect(settings.locator('a[href="' + profile + '"]')).toBeVisible();
    await expect(settings.locator('a[href="' + team + '"]')).toBeVisible();
    await page.setViewportSize({ width: 320, height: 760 });
    await expectNoHorizontalOverflow(page, "private feed and follow settings");
    const plans = inbox.getByRole("link", { name: /My casts and reminders/ });
    await plans.click();
    await expect(main.locator("[data-tv-no-plans]")).toContainText("No upcoming casts or reminders");
    await main.getByRole("button", { name: "Browse all upcoming matches" }).click();
    await expect(page).toHaveURL(/\/watch#tv-schedule$/);
    await page.reload();
    await expect(main.locator("[data-tv-plan]").first()).toBeVisible();
    await page.goBack();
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

    // Changing account in the same browser must not reveal the first viewer's follows.
    await page.setViewportSize({ width: 1280, height: 900 });
    await login(member.user, "/me/following");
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
    ]);
  }
});
