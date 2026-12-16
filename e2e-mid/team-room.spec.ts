import { randomInt, randomUUID } from "node:crypto";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";
import { MID_DB_URL } from "../playwright.midseason.config";
import { expectNoHorizontalOverflow, trackPageErrors, untilHydrated } from "./helpers";

const db = new PrismaClient({ datasources: { db: { url: MID_DB_URL } } });
test.afterAll(async () => { await db.$disconnect(); });

test("team room shares picks across plans, keeps strategies separate and blocks outsiders", async ({ page }) => {
  test.setTimeout(90_000);
  expect(MID_DB_URL).toBe(`file:${path.resolve(__dirname, "../prisma/e2e-fixture.db")}`);
  const check = trackPageErrors(page);
  const { id: seasonId } = await db.season.findFirstOrThrow({ where: { isActive: true } });
  const prefix = "room-" + randomUUID();
  const home = prefix + "-home", away = prefix + "-away", matchId = prefix + "-series";
  const steamBase = randomInt(10_000_000, 99_999_990);
  const users = ["Captain", "Offlaner", "Rival"].map((name, i) => ({
    id: prefix + "-user-" + i, steamId: "765611901" + (steamBase + i), name: "Room " + name,
  }));
  const [captain, player, rival] = users;
  const room = "/teams/" + home + "/room";
  const scope = "match-" + matchId;
  const link = room + "?plan=" + scope + "&tab=notes";
  const login = async ({ steamId, name }: typeof captain, redirect: string) => {
    await page.goto("/api/auth/dev?" + new URLSearchParams({ steamId, name, redirect }));
  };
  const main = page.locator("#main");
  const status = main.locator("[data-room-status]");
  const plan = main.locator("[data-room-plan]");
  const tab = (name: string) => main.locator(`[data-room-tab="${name}"]`).click();
  const saved = async () => {
    await expect(status).toHaveAttribute("data-room-status", "saved");
    await expect(plan).toBeEnabled();
  };
  const slot = (key: string) => main.locator(`[data-draft-slot="${key}"]`);
  const hero = (id: number) => main.locator(`[data-room-hero="${id}"]`);
  const seat = main.locator('[data-draft-player="3"]');
  const playerCard = main.locator(`[data-pool-player="${player.id}"]`);
  const axe = main.locator('[data-pool-hero="2"]');
  const scouting = main.locator('[data-room-note="scouting"]');
  const generalNote = "Call the first smoke after level six";
  const matchNote = "Leave an observer at the enemy triangle";
  const ward = main.locator('[data-map-note="1"]');
  const task = main.locator("[data-task-row]");
  // No existing teams, games or memberships are edited. Each run owns a
  // distinct room, including when the sync spec runs against the same DB.
  try {
    await db.$transaction(async tx => {
      await tx.user.createMany({ data: users });
      await tx.team.createMany({ data: [
        { id: home, seasonId, captainId: captain.id, name: "Room home " + prefix.slice(-6) },
        { id: away, seasonId, captainId: rival.id, name: "Room away " + prefix.slice(-6) },
      ] });
      await tx.teamMember.createMany({ data: users.map(u => ({
        userId: u.id, seasonId, teamId: u.id === rival.id ? away : home, isCaptain: u.id !== player.id,
      })) });
      await tx.match.create({ data: { id: matchId, seasonId, week: 97, homeTeamId: home, awayTeamId: away } });
    });

    await page.setViewportSize({ width: 375, height: 812 });
    await login(captain, room);
    await expect(main.getByRole("link", { name: /Review coach access/ })).toHaveAttribute("href", "/scrims#coaches");
    await untilHydrated(page, playerCard);
    await playerCard.click();
    await main.locator('[data-pool-position="3"]').click();
    await main.locator('[data-pool-lane="off"]').click();
    await main.locator("[data-pool-add]").click();
    await main.locator("[data-room-hero-search]").fill("Axe");
    await hero(2).click();
    await expect(hero(2)).toHaveAttribute("aria-pressed", "true");
    await main.locator("[data-room-hero-done]").click();
    await expect(axe).toBeVisible();
    await expectNoHorizontalOverflow(page, "phone hero pool");
    await saved();

    await tab("draft");
    await main.locator("[data-draft-side]").selectOption("dire");
    await slot("us-pick-3").click();
    await hero(2).click();
    await main.locator("[data-draft-fill]").click();
    await expect(seat).toHaveValue(player.id);
    await slot("them-ban-1").click();
    await expect(hero(2)).toBeDisabled();
    await hero(3).click();
    await expect(slot("them-ban-1")).toContainText("Bane");
    await main.locator("[data-draft-undo]").click();
    await expect(slot("them-ban-1")).toContainText("Ban 1");
    await main.locator("[data-draft-redo]").click();
    await expect(slot("them-ban-1")).toContainText("Bane");
    await expectNoHorizontalOverflow(page, "phone draft planner");
    await saved();

    await tab("map");
    const board = main.locator("[data-map-board]");
    await main.locator('[data-map-tool="ward"]').click();
    await board.click();
    await ward.fill("Ward before runes");
    await main.locator('[data-map-tool="arrow"]').click();
    for (const key of ["Enter", "ArrowLeft", "ArrowUp", "Enter"]) await board.press(key);
    await expect(main.locator("[data-map-note]")).toHaveCount(2);
    await main.locator("[data-map-undo]").click();
    await expect(main.locator("[data-map-note]")).toHaveCount(1);
    await main.locator("[data-map-redo]").click();
    await expectNoHorizontalOverflow(page, "phone tactical board");
    await saved();

    await tab("notes");
    await scouting.fill(generalNote);
    await main.locator("[data-task-new]").fill("Check the ward route");
    await expect(plan).toBeDisabled();
    await expect(main.locator("[data-room-task-draft]")).toBeVisible();
    await tab("draft");
    await tab("notes");
    await expect(main.locator("[data-task-new]")).toHaveValue("Check the ward route");
    await main.locator("[data-task-add]").click();
    await expect(main.locator("[data-room-task-draft]")).toHaveCount(0);
    await main.locator('[data-task-filter="unclaimed"]').click();
    await main.locator("[data-task-claim]").click();
    await expect(task.locator("[data-task-owner]")).toHaveValue(captain.id);
    await main.locator('[data-task-filter="all"]').click();
    await task.locator("[data-task-owner]").selectOption(player.id);
    await expectNoHorizontalOverflow(page, "phone notes and assignments");
    await saved();

    await page.setViewportSize({ width: 1440, height: 960 });
    await page.reload();
    await untilHydrated(page, playerCard);
    await playerCard.click();
    await expect(axe).toBeVisible();
    await expect(main.locator('[data-pool-position="3"]')).toHaveAttribute("aria-pressed", "true");
    await expect(main.locator('[data-pool-lane="off"]')).toHaveAttribute("aria-pressed", "true");
    await tab("draft");
    await expect(main.locator("[data-draft-side]")).toHaveValue("dire");
    await expect(slot("us-pick-3")).toContainText("Axe");
    await expect(slot("them-ban-1")).toContainText("Bane");
    await expect(seat).toHaveValue(player.id);
    await expectNoHorizontalOverflow(page, "desktop draft planner");
    await tab("map");
    await expect(ward).toHaveValue("Ward before runes");
    await expect(main.locator("[data-map-note]")).toHaveCount(2);
    await tab("notes");
    await expect(scouting).toHaveValue(generalNote);
    await expect(task.locator("[data-task-owner]")).toHaveValue(player.id);

    // Only the pool follows a team to the next series.
    await plan.selectOption(scope);
    await expect(main.locator("[data-room-open]")).toHaveAttribute("data-room-open", scope);
    await expect(scouting).toHaveValue("");
    await expect(task).toHaveCount(0);
    await tab("pool");
    await playerCard.click();
    await expect(axe).toBeVisible();
    await tab("draft");
    await expect(slot("us-pick-3")).toContainText("Pick hero");
    await tab("map");
    await expect(main.locator("[data-map-note]")).toHaveCount(0);
    await tab("notes");
    await scouting.fill(matchNote);
    await saved();
    await expectNoHorizontalOverflow(page, "desktop match plan");

    // A regular teammate can follow a private deep link and complete work.
    await login(player, link);
    await expect(main.getByRole("link", { name: /Review coach access/ })).toHaveCount(0);
    await expect(scouting).toHaveValue(matchNote);
    await plan.selectOption("general");
    await expect(main.locator("[data-room-open]")).toHaveAttribute("data-room-open", "general");
    await expect(scouting).toHaveValue(generalNote);
    await expect(main.locator('[data-room-tab="notes"]')).toContainText("1 for you");
    await main.locator('[data-task-filter="mine"]').click();
    await expect(task).toContainText("Check the ward route");
    await task.locator("[data-task-done]").check();
    await saved();
    await page.reload();
    await expect(task.locator("[data-task-done]")).toBeChecked();
    await expect(status).toContainText(player.name);
    check();

    // Neither a guessed team ID nor knowing the exact plan permits access.
    await login(rival, link);
    await expect(main.getByRole("heading", { name: "Page not found" })).toBeVisible();
    await expect(main.locator("[data-room-open]")).toHaveCount(0);
    expect(await page.content()).not.toContain(matchNote);
    await page.context().clearCookies();
    await page.goto(link);
    await expect(page).toHaveURL(url => url.pathname === "/login" && url.searchParams.get("next") === link);
    await expect(main.locator("[data-room-open]")).toHaveCount(0);
    expect(await page.content()).not.toContain(matchNote);
  } finally {
    // Team removal also cascades to this fixture's memberships and sections.
    await db.$transaction([
      db.match.deleteMany({ where: { id: matchId } }),
      db.team.deleteMany({ where: { id: { in: [home, away] } } }),
      db.user.deleteMany({ where: { id: { in: users.map(u => u.id) } } }),
    ]);
  }
});
