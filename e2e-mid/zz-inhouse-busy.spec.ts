import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";
import { MID_DB_URL } from "../playwright.midseason.config";
import { expectNoHorizontalOverflow, openPageTab, trackPageErrors } from "./helpers";

// /inhouse's "When games happen" card: nothing under fifty games, then the
// busiest nights and hours. Writes only to the suite's disposable database.
const db = new PrismaClient({ datasources: { db: { url: MID_DB_URL } } });
test.afterAll(() => db.$disconnect());

test("the inhouse page says when games happen once there are enough", async ({ page }) => {
  const prefix = `busy-${randomUUID()}`;
  const add = (from: number, n: number, daysAgo: number) =>
    db.inhouseLobby.createMany({
      data: Array.from({ length: n }, (_, i) => {
        const at = new Date(Date.now() - daysAgo * 86_400_000);
        return {
          id: `${prefix}-${from + i}`, status: "COMPLETED", winnerTeam: 1,
          matchStartTime: at, startedAt: at, completedAt: at, createdAt: at,
        };
      }),
    });
  const noErrors = trackPageErrors(page);
  const card = page.getByRole("region", { name: "When games happen" });
  await page.setViewportSize({ width: 390, height: 844 });
  try {
    await add(0, 20, 3);
    await page.goto("/inhouse");
    await openPageTab(page, "Inhouse", "Results");
    await expect(page.locator("#recent-inhouse")).toBeVisible();
    await openPageTab(page, "Inhouse", /^Play later/);
    await expect(card).toHaveCount(0);

    await add(20, 40, 10);
    await page.reload();
    await expect(card).toContainText(/60 games in the last 12 weeks/);
    // All on one night a week and at one hour: both are named.
    await expect(card).toContainText(/^When games happen\w+days are busiest\. Most start between .+ and .+\./);
    await expect(card.getByRole("list", { name: "Games by night" }).getByRole("listitem")).toHaveCount(7);
    await expectNoHorizontalOverflow(page, "when games happen");
    noErrors();
  } finally {
    await db.inhouseLobby.deleteMany({ where: { id: { startsWith: prefix } } });
  }
});
