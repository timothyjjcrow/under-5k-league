import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";
import { MID_DB_URL } from "../playwright.midseason.config";
import { expectNoHorizontalOverflow, trackPageErrors, untilHydrated } from "./helpers";

const db = new PrismaClient({ datasources: { db: { url: MID_DB_URL } } });
test.afterAll(async () => { await db.$disconnect(); });

test("Studio remembers a requested match and backup perspective without sharing it automatically", async ({ page, request }) => {
  test.slow();
  expect(MID_DB_URL).toBe(`file:${path.resolve(__dirname, "../prisma/e2e-fixture.db")}`);
  expect((await db.setting.findUnique({ where: { key: "liveWebhookUrl" } }))?.value).toBeFalsy();
  const caster = await db.user.findUniqueOrThrow({ where: { steamId: "76561190000991003" } });
  const fan = await db.user.findUniqueOrThrow({ where: { steamId: "76561190000991002" } });
  const game = await db.match.findFirstOrThrow({
    where: { season: { isActive: true }, status: "SCHEDULED", phase: "REGULAR", forfeit: false },
    orderBy: { id: "asc" },
  });
  const studio = "/watch/studio";
  const requested = studio + "?match=" + game.id;
  const check = trackPageErrors(page);
  await page.goto(requested);
  await expect(page).toHaveURL("/login?next=" + encodeURIComponent(requested));
  await page.goto("/api/auth/dev?" + new URLSearchParams({
    name: caster.name, steamId: caster.steamId, redirect: requested,
  }));
  await expect(page.getByRole("link", { name: "Connect Twitch" })).toHaveAttribute("href", "/api/auth/twitch?studio=1&match=" + game.id);
  const [channel] = await db.$transaction([
    db.streamChannel.create({ data: {
      userId: caster.id, login: "studio_backup", displayName: "Studio backup", twitchUserId: "765422111", announce: false,
    } }),
    db.castInterest.create({ data: { matchId: game.id, userId: fan.id } }),
    db.match.update({ where: { id: game.id }, data: { scheduledAt: new Date(Date.now() + 3 * 3600_000) } }),
  ]);
  try {
    expect((await request.post("/api/test/cache")).ok()).toBe(true);
    await page.reload();
    const choice = page.locator(`[data-studio-match="${game.id}"]`);
    const plan = choice.locator("[data-plan-choice]");
    const type = plan.getByRole("combobox", { name: "Planned stream type" });
    await untilHydrated(page, type);
    await expect(choice).toContainText("1 interested");
    await expect(choice.getByRole("button", { name: "Share this match" })).toHaveCount(0);
    await type.selectOption("pov");
    await plan.getByLabel("Backup only").check();
    await plan.getByRole("button", { name: "Volunteer to cast" }).click();
    await expect(choice).toContainText("Backup · Player POV");
    await expect(choice).toContainText("Needs a caster");
    await expectNoHorizontalOverflow(page, "Studio cast plan");
    await page.goto(studio);
    await expect(page.getByRole("heading", { name: "My next cast" })).toBeVisible();
    await expect(plan.getByLabel("Backup only")).toBeChecked();
    await expect(type).toHaveValue("pov");
    await page.getByRole("combobox", { name: "Filter matches to cast" }).selectOption("mine");
    await expect(page.locator('#studio-matches a[href="#studio-pinned"]')).toBeVisible();
    await expect(page.locator("#studio-matches [data-studio-match]")).toHaveCount(0);
    await db.match.update({ where: { id: game.id }, data: { scheduledAt: new Date(Date.now() + 30 * 60_000) } });
    expect((await request.post("/api/test/cache")).ok()).toBe(true);
    await page.setViewportSize({ width: 375, height: 812 });
    await page.reload();
    const share = choice.getByRole("button", { name: "Share this match" });
    await expect(share).toBeVisible();
    await expect(choice.getByRole("combobox", { name: "Stream type", exact: true })).toHaveValue("pov");
    expect(await db.streamChannel.findUniqueOrThrow({ where: { id: channel.id } })).toMatchObject({
      matchId: null, shareDota: false, announce: false,
    });
    await expectNoHorizontalOverflow(page, "Studio pinned sharing");
    check();
  } finally {
    await db.$transaction([
      db.streamChannel.delete({ where: { id: channel.id } }),
      db.castInterest.delete({ where: { matchId_userId: { matchId: game.id, userId: fan.id } } }),
      db.match.update({ where: { id: game.id }, data: { scheduledAt: game.scheduledAt } }),
    ]);
    expect((await request.post("/api/test/cache")).ok()).toBe(true);
  }
});
