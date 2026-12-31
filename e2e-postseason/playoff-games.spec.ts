import { execFileSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { POSTSEASON_DB_URL } from "../playwright.postseason.config";
import { expectNoHorizontalOverflow, trackPageErrors, untilHydrated } from "../e2e-mid/helpers";

const db = new PrismaClient({ datasources: { db: { url: POSTSEASON_DB_URL } } });
test.afterAll(async () => {
  await db.$disconnect();
});

async function expireCaches(page: Page) {
  expect((await page.request.post("/api/test/cache")).ok()).toBe(true);
}

test("a bracket and a playoff five are saved before the first series and scored after it", async ({ page }) => {
  test.setTimeout(120_000);
  const assertNoErrors = trackPageErrors(page);
  execFileSync(process.execPath, ["--import", "tsx", "e2e-postseason/seed.ts"], {
    env: { ...process.env, DATABASE_URL: POSTSEASON_DB_URL, FIXTURE_MODE: "playoffs" },
    stdio: "pipe",
  });
  // The fixture is mid-playoffs: put the bracket back to its opening round.
  const season = await db.season.findFirstOrThrow({ where: { isActive: true } });
  const playoffs = { seasonId: season.id, phase: { in: ["PLAYOFF", "FINAL"] } };
  await db.game.deleteMany({ where: { match: playoffs } });
  await db.match.deleteMany({ where: { ...playoffs, NOT: { bracketSlot: { startsWith: "R0" } } } });
  await db.match.updateMany({ where: playoffs, data: {
    status: "SCHEDULED", homeScore: 0, awayScore: 0, winnerTeamId: null, scheduledAt: new Date(Date.now() + 86_400_000),
  } });
  await expireCaches(page);

  await page.goto(`/api/auth/dev?${new URLSearchParams({ name: "Oracle", steamId: "76561190000997001", redirect: "/pickem" })}`);
  await page.getByRole("link", { name: "call the whole bracket" }).click();
  await expect(page).toHaveURL(/view=bracket/);
  const game = page.getByRole("region", { name: "Call the bracket" });
  await untilHydrated(page, game.getByRole("button").first());
  const save = game.getByRole("button", { name: "Save bracket" });
  await expect(save).toBeDisabled();
  const openers = await db.match.count({ where: playoffs });
  // Later series fill from the earlier picks, so there is always a first side.
  for (let left = openers * 2 - 1; left > 0; left--) {
    const open = game.getByRole("group").filter({ hasNot: page.locator('[aria-pressed="true"]') }).filter({ has: page.locator("button") });
    await open.first().getByRole("button").first().click();
  }
  await expect(game.getByRole("status")).toContainText(`${openers * 2 - 1} of ${openers * 2 - 1} picked · Champion:`);
  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoHorizontalOverflow(page, "bracket picker");
  await save.click();
  await expect(page.getByText("Bracket saved")).toBeVisible();
  await expect(game.getByRole("button", { name: "Update bracket" })).toBeVisible();

  // The playoff five leads /fantasy while it is open.
  await page.goto("/fantasy");
  await expect(page.getByRole("navigation", { name: "Which fantasy" }).getByRole("link", { name: "Playoffs" })).toHaveAttribute("aria-current", "page");
  await expect(page.getByRole("heading", { name: "Pick your playoff five" })).toBeVisible();
  await expectNoHorizontalOverflow(page, "playoff five");

  // The first series is played: picks lock, and the right call scores.
  const viewer = await db.user.findUniqueOrThrow({ where: { steamId: "76561190000997001" } });
  const entry = await db.playoffEntry.findFirstOrThrow({ where: { userId: viewer.id, game: "BRACKET" } });
  const picks: Record<string, string> = JSON.parse(entry.picks);
  const first = await db.match.findFirstOrThrow({ where: { ...playoffs, bracketSlot: "R0M0" } });
  await db.match.update({ where: { id: first.id }, data: { status: "COMPLETED", homeScore: 2, awayScore: 0, winnerTeamId: picks.R0M0 } });
  await expireCaches(page);
  await page.goto("/pickem?view=bracket");
  await expect(page.getByText("#1 · 1 point · 1 of 1 right")).toBeVisible();
  await expect(page.getByRole("button", { name: /Save bracket|Update bracket/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Show Oracle's bracket" }).click();
  await expect(page.getByRole("group", { name: "Quarterfinal 1" }).last().getByText("right")).toBeAttached();
  await expectNoHorizontalOverflow(page, "scored bracket");
  assertNoErrors();
});
