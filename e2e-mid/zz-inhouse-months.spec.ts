import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";
import { leagueMonthWindow } from "../src/lib/schedule";
import { MID_DB_URL } from "../playwright.midseason.config";
import { expectNoHorizontalOverflow, trackPageErrors } from "./helpers";

// Last month's inhouse champion: on the Ladder tab, that month's standings,
// and their profile. Writes only to the suite's disposable database.
const db = new PrismaClient({ datasources: { db: { url: MID_DB_URL } } });
test.afterAll(() => db.$disconnect());

/** Tell the running server the results changed, as a real import does. */
const stamp = () => Promise.all(["resultChangedAt", "publicGameRevision"].map((key) => {
  const value = randomUUID();
  return db.setting.upsert({ where: { key }, create: { key, value }, update: { value } });
}));

test("a finished inhouse month names its champion", async ({ page }) => {
  const prefix = `months-${randomUUID()}`;
  const [champion, rival] = await Promise.all(["Captain Kunkka", "Late Lancer"].map((name, i) =>
    db.user.create({ data: { steamId: `${prefix}-${i}`, name } })));
  // The middle of last month on the league's clock: for some hours around the
  // 1st, UTC and the league are in different months.
  const monthStart = leagueMonthWindow(Date.now()).start.getTime();
  const day = (n: number) => new Date(monthStart - (16 - n) * 86_400_000);
  const noErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 390, height: 844 });
  try {
    for (let i = 0; i < 3; i++) {
      await db.inhouseLobby.create({ data: {
        id: `${prefix}-${i}`, status: "COMPLETED", winnerTeam: 1, createdAt: day(i),
        startedAt: day(i), matchStartTime: day(i), completedAt: day(i),
        players: { create: [{ userId: champion.id, team: 1 }, { userId: rival.id, team: 2 }] },
      } });
    }
    await stamp();
    await page.goto("/inhouse#inhouse-ladder");
    const row = page.getByRole("listitem").filter({ hasText: "3W 0L" }).filter({ hasText: champion.name });
    await expect(row).toBeVisible();
    await expectNoHorizontalOverflow(page, "monthly champions");
    await row.getByRole("link", { name: /^Standings/ }).click();
    await expect(page).toHaveURL(/ladder=month&month=\d{4}-\d{2}/);
    await expect(page.locator("#inhouse-ladder")).toContainText(champion.name);
    await expect(page.locator("#inhouse-ladder")).toContainText("3 games");
    await page.goto(`/players/${champion.id}`);
    // Only what shows: a streamed page holds a hidden copy until it swaps in.
    await expect(page.getByText(/^Inhouse champion · \w+ \d{4}$/).filter({ visible: true })).toHaveCount(1);
    noErrors();
  } finally {
    await db.inhouseLobby.deleteMany({ where: { id: { startsWith: prefix } } });
    await db.user.deleteMany({ where: { steamId: { startsWith: prefix } } });
    await stamp();
  }
});
