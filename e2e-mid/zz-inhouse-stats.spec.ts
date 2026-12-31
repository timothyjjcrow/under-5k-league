import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";
import { MID_DB_URL } from "../playwright.midseason.config";
import { HEROES, heroSlug } from "../src/lib/heroes";
import { expectNoHorizontalOverflow, trackPageErrors } from "./helpers";

// Inhouse games on the Stats pages, a profile and My coach. Writes only to the
// suite's disposable database, and puts it back.
const db = new PrismaClient({ datasources: { db: { url: MID_DB_URL } } });
test.afterAll(() => db.$disconnect());

/** Tell the running server the results changed, as a real import does. */
const stamp = () => Promise.all(["resultChangedAt", "publicGameRevision"].map((key) => {
  const value = randomUUID();
  return db.setting.upsert({ where: { key }, create: { key, value }, update: { value } });
}));

test("inhouse games have their own side of Stats, and never mix with league ones", async ({ page }) => {
  test.setTimeout(90_000);
  const prefix = `ihstats-${randomUUID()}`;
  const users = await Promise.all(Array.from({ length: 10 }, (_, i) =>
    db.user.create({ data: { steamId: `${prefix}-${i}`, name: i ? `Inhouse Regular ${i}` : "Inhouse Star" } })));
  const box = users.map((user, i) => ({
    userId: user.id, name: user.name, team: i < 5 ? 1 : 2, isRadiant: i < 5, heroId: HEROES[i].id,
    kills: i ? 3 : 15, deaths: 2, assists: 5, netWorth: 20_000 - i * 500, gpm: 500, lastHits: 100,
  }));
  const at = (n: number) => new Date(Date.UTC(2026, 9, 1 + n, 20));
  const noErrors = trackPageErrors(page);
  const main = page.locator("#main");
  const choose = main.getByRole("navigation", { name: "Games counted" });
  await page.setViewportSize({ width: 390, height: 844 });
  try {
    for (let n = 0; n < 5; n++) {
      await db.inhouseLobby.create({ data: {
        id: `${prefix}-${n}`, status: "COMPLETED", winnerTeam: 1, radiantTeam: 1, durationSecs: 2_000,
        radiantScore: 27, direScore: 15, boxScore: JSON.stringify(box),
        createdAt: at(n), startedAt: at(n), matchStartTime: at(n), completedAt: at(n),
        players: { create: users.map((user, i) => ({ userId: user.id, team: i < 5 ? 1 : 2, mmr: 3_000 })) },
      } });
    }
    await stamp();
    await page.goto("/leaders");
    await expect(main).not.toContainText("Inhouse Star");
    await choose.getByRole("link", { name: "Inhouse" }).click();
    await expect(page).toHaveURL(/\/leaders\?games=inhouse$/);
    await expect(main).toContainText("Inhouse Star");
    await expect(main).toContainText("5 games with a full box score");
    await expectNoHorizontalOverflow(page, "inhouse leaders");

    // The tab keeps the side, and a hero opened from the table does too.
    await main.getByRole("link", { name: "Heroes", exact: true }).click();
    await expect(page).toHaveURL(/\/meta\?games=inhouse$/);
    await expectNoHorizontalOverflow(page, "inhouse heroes");
    await main.getByRole("link", { name: HEROES[0].name, exact: true }).first().click();
    await expect(page).toHaveURL(new RegExp(`/meta/${heroSlug(HEROES[0])}\\?games=inhouse$`));
    await expect(main).toContainText("Inhouse Star");
    await expectNoHorizontalOverflow(page, "an inhouse hero");
    await choose.getByRole("link", { name: "League" }).click();
    await expect(page).toHaveURL(new RegExp(`/meta/${heroSlug(HEROES[0])}$`));
    await expect(main).not.toContainText("Inhouse Star");

    await page.goto(`/players/${users[0].id}`);
    const peers = page.getByRole("region", { name: "Inhouse teammates and opponents" });
    await expect(peers).toContainText("Wins most with");
    await expect(peers).toContainText("5W 0L");
    await expect(peers).not.toContainText("Loses most to");

    await page.goto("/api/auth/dev?" + new URLSearchParams({ steamId: users[0].steamId, name: users[0].name, redirect: "/me/coach" }));
    await expect(main.locator("[data-coach-filters]")).toContainText("Inhouse games");
    await expect(main.locator("[data-coach-game]")).toHaveCount(5);
    await expectNoHorizontalOverflow(page, "inhouse coach");
    noErrors();
  } finally {
    await db.inhouseLobby.deleteMany({ where: { id: { startsWith: prefix } } });
    await db.user.deleteMany({ where: { steamId: { startsWith: prefix } } });
    await stamp();
  }
});
