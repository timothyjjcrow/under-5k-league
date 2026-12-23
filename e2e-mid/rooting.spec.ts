import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";
import { MID_DB_URL } from "../playwright.midseason.config";
import { expectNoHorizontalOverflow, trackPageErrors, untilHydrated } from "./helpers";

const db = new PrismaClient({ datasources: { db: { url: MID_DB_URL } } });
test.afterAll(async () => { await db.$disconnect(); });

test("rooting guide follows the chosen team, verified broadcasts and hypothetical picks", async ({
  page, request, browser, baseURL,
}) => {
  test.setTimeout(90_000);
  expect(MID_DB_URL).toBe("file:" + path.resolve(__dirname, "../prisma/e2e-fixture.db"));
  const check = trackPageErrors(page);
  const active = await db.match.findFirstOrThrow({ where: { season: { isActive: true }, status: "LIVE" } });
  const own = await db.match.findFirstOrThrow({ where: { seasonId: active.seasonId, status: "SCHEDULED" },
    include: { homeTeam: true } });
  const caster = await db.user.findUniqueOrThrow({ where: { steamId: "76561190000991003" } });
  const main = page.locator("#main");
  const selected = main.locator('[data-rooting-focus="' + own.homeTeamId + '"]');
  const live = selected.locator('[data-rooting-match="' + active.id + '"]');
  const openLive = async () => {
    await expect(live).toHaveCount(1);
    if (!await live.isVisible()) await selected.locator("details[data-rooting-neutral] summary").click();
    await expect(live).toBeVisible();
  };
  await page.goto("/schedule");
  const entry = main.locator('a[href="/rooting"]').first();
  await untilHydrated(page, entry);
  await entry.click();
  await expect(main.getByRole("heading", { level: 1, name: "Who should I root for?" })).toBeVisible();
  await main.getByRole("navigation", { name: "Choose your team" }).locator('a[href*="team=' + own.homeTeamId + '"]').click();
  await expect(selected.locator('[data-rooting-match="' + own.id + '"]')).toHaveCount(0);
  await openLive();
  await expect(selected.locator("[data-rooting-watch]")).toHaveCount(0);
  await expect(live.locator("[data-rooting-score]")).toHaveCount(2);
  await expect(live.locator('[data-rooting-score="0-2"]')).toHaveCount(0);
  await expect(live.locator('[data-rooting-score="2-0"]')).toBeVisible();
  const now = Date.now();
  const login = "rooting_cast";
  await db.streamChannel.create({ data: {
    login, displayName: login, userId: caster.id, twitchUserId: "765423712", announce: false,
    matchKind: "commentary", matchId: active.id, matchSelectedAt: new Date(now - 30_000),
    streams: { create: {
      twitchStreamId: "765423713", startedAt: new Date(now - 300_000), verifiedAt: new Date(now),
      gameId: "29595", gameName: "Dota 2",
    } },
  } });
  try {
    expect((await request.post("/api/test/cache")).ok()).toBe(true);
    await page.goto("/teams/" + own.homeTeamId);
    const teamEntry = main.locator('a[href="/rooting?team=' + own.homeTeamId + '"]').first();
    await untilHydrated(page, teamEntry);
    await teamEntry.click();
    await openLive();
    const watch = live.locator("[data-rooting-watch]");
    await expect(watch).toHaveAttribute("href", "/watch?match=" + active.id + "&channel=" + login);
    // A direct Watch click can start the player. Keep the fixture local.
    await page.route("https://player.twitch.tv/**", route => route.fulfill({
      contentType: route.request().resourceType() === "script" ? "application/javascript" : "text/html",
      body: "",
    }));
    await watch.click();
    await expect(main.locator('[data-tv-channel="' + login + '"]')).toBeVisible();
    const player = main.locator('iframe[src*="channel=' + login + '"]');
    await expect(player).toBeVisible();
    await page.goBack();
    const mini = main.locator('[data-tv-mode="mini"]');
    await expect(mini).toBeVisible();
    await openLive();
    await live.locator('[data-rooting-score="1-1"]').press("Enter");
    await expect(main.locator("#rooting-team")).toBeFocused();
    await expect(selected.getByText("Review picks · 1")).toBeVisible();
    await expect(live).toHaveCount(0);
    const picked = page.url();
    expect(new URL(picked).pathname).toBe("/rooting");
    // The floating player occupies the same corner as the simulator link.
    await mini.getByRole("button", { name: "Move left" }).click();
    await expect(mini.getByRole("button", { name: "Move right" })).toBeVisible();
    await selected.getByRole("link", { name: /Playoff simulator/ }).click();
    await expect(main.locator('[data-sim-count="1"]')).toBeVisible();
    await mini.getByRole("button", { name: "Remove @" + login }).click();
    await expect(player).toHaveCount(0);
    await expect(main.locator('[data-sim-match="' + active.id + '"] [data-sim-result="1-1"]'))
      .toHaveAttribute("aria-current", "true");
    await main.getByRole("link", { name: /rooting guide/i }).first().click();
    await expect(page).toHaveURL(picked);
    await expect(selected.getByRole("link", { name: "Reset picks" })).toBeVisible();
    await expect(live).toHaveCount(0);
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    const copy = main.getByRole("button", { name: "Copy for Discord" });
    await untilHydrated(page, copy);
    await copy.click();
    await expect(main.getByRole("button", { name: "Copied for Discord" })).toBeVisible();
    const text = await page.evaluate(() => navigator.clipboard.readText());
    expect(text).toContain("1 hypothetical result");
    expect(text.split("\n").at(-1)).toBe(page.url());
    const friend = await browser.newPage({ baseURL, viewport: { width: 320, height: 720 } });
    try {
      const friendCheck = trackPageErrors(friend);
      await friend.goto(text.split("\n").at(-1)!);
      await expect(friend.locator('[data-rooting-focus="' + own.homeTeamId + '"]')).toBeVisible();
      await expect(friend.locator('[data-rooting-match="' + active.id + '"]')).toHaveCount(0);
      await friend.getByText("Review picks · 1").click();
      const picker = friend.getByRole("navigation", { name: "Choose your team" });
      await picker.getByRole("button", { name: /Show all .* teams/ }).click();
      await expect(picker.getByRole("button")).toHaveAttribute("aria-expanded", "true");
      const picks = friend.locator("[data-rooting-picks]");
      await expect(picks).toContainText("1–1");
      await picks.getByRole("link", { name: /Remove pick/ }).click();
      await expect(picks).toHaveCount(0);
      await expect(friend.locator('[data-rooting-match="' + active.id + '"]')).toHaveCount(1);
      const summary = friend.locator("details[data-rooting-neutral] summary");
      if (await summary.count()) await summary.click();
      await expect(friend.locator("[data-rooting-watch]")).toBeVisible();
      await expectNoHorizontalOverflow(friend, "rooting guide");
      friendCheck();
    } finally { await friend.close(); }
    check();
  } finally {
    await db.streamChannel.deleteMany({ where: { login, userId: caster.id } });
    expect((await request.post("/api/test/cache")).ok()).toBe(true);
  }
});
