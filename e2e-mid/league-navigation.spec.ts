import { randomUUID } from "node:crypto";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";
import { MID_DB_URL } from "../playwright.midseason.config";
import { expectNoHorizontalOverflow, untilHydrated } from "./helpers";

test.use({ viewport: { width: 360, height: 740 } });

test("search rules without losing section links or triggering league search", async ({ page }) => {
  await page.goto("/rules");
  const input = page.getByRole("searchbox", { name: "Search rules" });
  await untilHydrated(page, input);
  await input.fill("   CAPTAINS   mode   ");
  await expect(page.locator("#hosting")).toBeVisible();
  await expect(page.locator("#conduct")).toHaveCount(0);
  await input.press("Control+k");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await input.fill("no-such-rule-xyz");
  await expect(page.getByText(/No matches. Try another/)).toBeVisible();
  await input.press("Escape");
  await expect(input).toHaveValue("");
  await page.getByRole("combobox", { name: "Jump to topic" }).selectOption({ label: "Hosting the lobby" });
  await expect(page.locator("#hosting")).toBeInViewport();
  // The jump opens the section a phone starts folded; its title folds it
  // again, and the search stays on screen throughout.
  const hosting = page.locator("#hosting").getByRole("button", { name: "Hosting the lobby" });
  await expect(hosting).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator("#hosting li").first()).toBeVisible();
  await expect(page.locator("#conduct li").first()).toBeHidden();
  await hosting.click();
  await expect(page.locator("#hosting li").first()).toBeHidden();
  await expect(input).toBeInViewport();
  await expectNoHorizontalOverflow(page, "rules search");
});

test("news links remain shareable when clipboard access is unavailable", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", { value: undefined });
  });
  await page.goto("/news");
  const jump = page.getByText(/Jump to an announcement/);
  await untilHydrated(page, jump);
  await jump.click();
  await page.getByRole("link", { name: "Week schedule published", exact: true }).click();
  const article = page.locator("#e2e-mid-news-latest");
  await expect(article).toBeInViewport();
  await article.getByRole("button", { name: /Copy link to/ }).click();
  const field = article.getByLabel("Select and copy this link");
  await expect(field).toHaveValue(/\/news\?post=e2e-mid-news-latest#e2e-mid-news-latest$/);
  await page.goto(await field.inputValue());
  await expect(page.locator("article")).toHaveCount(1);
  await expect(article).toBeVisible();
});

test("share lets a reader select the entire team URL after clipboard refusal", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: () => Promise.reject(new Error("blocked")) },
    });
  });
  await page.goto("/teams");
  await page.locator('main a[href^="/teams/"]').first().click();
  const share = page.getByRole("button", { name: "Share", exact: true });
  await untilHydrated(page, share);
  await share.click();
  const modal = page.getByRole("dialog", { name: "Copy link manually" });
  const field = modal.getByLabel("Select and copy this link");
  await expect(field).toBeFocused();
  await expect(field).toHaveValue(page.url());
  await expect(field).toHaveJSProperty("selectionStart", 0);
  await expect(field).toHaveJSProperty("selectionEnd", page.url().length);
  await expectNoHorizontalOverflow(page, "manual copy");
  await field.press("Escape");
  await expect(modal).toBeHidden();
  await expect(share).toBeFocused();
  await share.click();
  await modal.getByRole("button", { name: "Done" }).click();
  await expect(share).toBeFocused();
});

test("account and admin jumps land at the requested tools", async ({ page }) => {
  await page.goto("/login?next=%2Fpickem");
  await expect(page.locator("main")).toContainText("make your picks before kickoff");
  await page.getByRole("button", { name: "Search league" }).click();
  const dialog = page.getByRole("dialog", { name: "Search league" });
  await dialog.getByRole("searchbox").fill("admin");
  await expect(dialog.getByRole("link", { name: /^Admin ·/ })).toHaveCount(0);
  await dialog.getByRole("button", { name: "Close search" }).click();
  await page.goto("/api/auth/dev?admin=1&name=Navigation&steamId=76561190000018888&redirect=/me");
  const account = page.getByRole("navigation", { name: "Account sections" });
  await account.getByRole("link", { name: "Steam & Dota" }).click();
  await expect(page.locator("#profile-dota")).toBeInViewport();
  await page.getByRole("button", { name: "Search league" }).click();
  await dialog.getByRole("searchbox").fill("announcements");
  await dialog.getByRole("link", { name: /Admin · Discord/ }).click();
  const menu = page.getByRole("combobox", { name: "Jump to admin tool" });
  await menu.selectOption("adm-news");
  await expect(page).toHaveURL(/\/admin\/discord#adm-news$/);
  await expect(page.locator("#adm-news")).toBeInViewport();
  await expect(page.locator("details#adm-news, #adm-news details[data-section-jump]").first()).toHaveJSProperty("open", true);
  await expectNoHorizontalOverflow(page, "admin navigation");
  await menu.selectOption("adm-signups");
  await expect(page).toHaveURL(/\/admin\/people#adm-signups$/);
  await expect(page.locator("#adm-signups")).toBeInViewport();
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  await expect(menu).toBeInViewport();
  await menu.selectOption("adm-schedule");
  await expect(page).toHaveURL(/\/admin\/matches#adm-schedule$/);
  await expect(page.locator("#adm-schedule")).toBeInViewport();
  await expectNoHorizontalOverflow(page, "cross-tab admin navigation");
});

// The regular fixture has scored games but no fantasy managers or predictions.
// Stage both kinds of entry so the controls that appear on a populated league
// are exercised. Remove only the temporary users (cascades to their entries).
test("open matches lead Pick'em and fantasy can find a manager by a pick", async ({ page }) => {
  expect(MID_DB_URL).toBe(`file:${path.resolve(__dirname, "../prisma/e2e-fixture.db")}`);
  const db = new PrismaClient({ datasources: { db: { url: MID_DB_URL } } });
  const ids = [randomUUID(), randomUUID()];
  try {
    const season = await db.season.findFirstOrThrow({ where: { isActive: true, status: "REGULAR_SEASON" } });
    const match = await db.match.findFirstOrThrow({
      where: { seasonId: season.id, status: "COMPLETED", winnerTeamId: { not: null } },
    });
    const team = (teamId: string) => db.teamMember.findMany({ where: { teamId }, include: { user: true }, take: 5 });
    const sides = await Promise.all([team(match.homeTeamId), team(match.awayTeamId)]);
    for (const [i, side] of sides.entries()) {
      expect(side.length).toBe(5);
      await db.user.create({
        data: {
          id: ids[i], steamId: `7656119000001889${i}`, name: `Sample manager ${i}`,
          predictions: { create: { matchId: match.id, pickedTeamId: match.winnerTeamId! } },
          fantasyRosters: { create: {
            seasonId: season.id,
            picks: { create: side.map(({ userId }) => ({ userId })) },
          } },
        },
      });
    }
    await page.goto("/pickem");
    await expect(page.locator("#upcoming")).toBeVisible();
    await expect(page.locator("#oracle")).toContainText("Sample manager");
    expect(await page.locator("#upcoming").evaluate((node) => Boolean(
      node.compareDocumentPosition(document.getElementById("oracle")!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ))).toBe(true);
    await page.getByRole("link", { name: "Oracle board", exact: true }).click();
    await expect(page.locator("#oracle")).toBeInViewport();

    await page.goto("/fantasy");
    const search = page.getByRole("searchbox", { name: "Search fantasy standings" });
    await untilHydrated(page, search);
    await search.fill(sides[0][0].user.name);
    const board = page.locator("#standings");
    await expect(board).toContainText("Sample manager 0");
    await expect(board).not.toContainText("Sample manager 1");
    await board.getByText("View fantasy five").first().click();
    await expect(board.getByText(sides[0][0].user.name, { exact: true }).first()).toBeVisible();
    await board.getByRole("button", { name: "Clear", exact: true }).click();
    await expect(board).toContainText("Sample manager 1");
    await expectNoHorizontalOverflow(page, "fantasy manager and player search");
  } finally {
    await db.user.deleteMany({ where: { id: { in: ids } } });
    await db.$disconnect();
  }
});
