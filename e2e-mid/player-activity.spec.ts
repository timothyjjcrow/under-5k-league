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

test("player highlights keep pub and inhouse records separate and retire signup details on withdrawal", async ({
  page, request,
}) => {
  test.setTimeout(90_000);
  const check = trackPageErrors(page);
  const season = await db.season.findFirstOrThrow({ where: { isActive: true } });
  const roster = await db.user.findMany({
    where: {
      teamMemberships: { some: { seasonId: season.id } },
      registrations: { none: { seasonId: season.id } },
      inhouseLobbies: { none: {} }, radiantDuels: { none: {} }, direDuels: { none: {} },
    },
    select: { id: true, name: true, pubStats: true, pubStatsAt: true, updatedAt: true },
    orderBy: { id: "asc" }, take: 10,
  });
  expect(roster).toHaveLength(10);
  const { id, pubStats, pubStatsAt, updatedAt } = roster[0];
  const profile = "/players/" + id;
  const career = profile + "/career?season=" + season.id;
  const story = profile + "/wrapped?season=" + season.id;
  const box = roster.map(({ id: userId, name }, i) => ({
    userId, name, team: i < 5 ? 2 : 1, isRadiant: i < 5, heroId: i ? i : 14,
    kills: i ? 2 : 15, deaths: 2, assists: 5, netWorth: 16000, gpm: 451, lastHits: 151,
  }));
  const [signup, lobby, duel] = await db.$transaction([
    db.registration.create({ data: {
      userId: id, seasonId: season.id, status: "ACTIVE", mmr: 2700, favoriteHeroes: "Axe",
    } }),
    db.inhouseLobby.create({ data: {
      status: "COMPLETED", radiantTeam: 2, winnerTeam: 2, durationSecs: 3960, radiantScore: 23, direScore: 10,
      boxScore: JSON.stringify(box), players: { create: box.map(({ userId, team }) => ({ userId, team })) },
    } }),
    db.inhouseDuel.create({ data: {
      status: "COMPLETED", radiantUserId: roster[1].id, direUserId: id, winnerTeam: 1,
      radiantHeroId: 1, direHeroId: 9, durationSecs: 480, dotaMatchId: "8970110091",
    } }),
    db.user.update({ where: { id }, data: {
      pubStatsAt: new Date("2026-10-21T00:05:00Z"),
      pubStats: JSON.stringify({
        totalGames: 98765, recentWins: 17, recentLosses: 8, topHeroes: [{ heroId: 26, games: 123, wins: 70 }],
      }),
    } }),
  ]);
  try {
    expect((await request.post("/api/test/cache")).ok()).toBe(true);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.setViewportSize({ width: 375, height: 812 });
    const band = page.locator("[data-player-activity]");
    const pubs = band.locator('[data-activity="pubs"]');
    const five = band.locator('[data-activity="5v5"]');
    const solo = band.locator('[data-activity="1v1"]');
    const favorite = band.locator('[data-activity="favorite"]');
    const preview = page.locator("[data-career-preview]");
    // Each record has one home: inhouse on Overview, pubs on Heroes & pubs,
    // league totals on Career.
    await page.goto(profile);
    await expect(pubs).toHaveCount(0);
    await expect(favorite).toHaveCount(0);
    await expect(five).toHaveAttribute("href", "/inhouse/history?player=" + id);
    await expect(five).toContainText("1h 06m played");
    await expect(five).toContainText("Pudge · 1W 0L");
    await expect(solo).toHaveAttribute("href", "/inhouse/history/duels?player=" + id);
    await expect(solo).toContainText("Mirana · 0W 1L");
    await expectNoHorizontalOverflow(page, profile);
    await page.goto(profile + "/heroes");
    await expect(pubs).toContainText("Last 25 games · Checked Oct 21, 2026");
    await expect(pubs).toContainText("68%");
    await expect(pubs).toContainText("Lion · 70W 53L");
    await expect(band).not.toContainText("98765");
    await expect(page.locator("#player-heroes").getByRole("img", { name: "Axe", exact: true })).toBeVisible();
    await expectNoHorizontalOverflow(page, "heroes and pubs");
    await page.goto(career);
    await expect(page.locator("[data-league-highlights]")).toContainText("In game");
    await expectNoHorizontalOverflow(page, career);
    await expect(preview).toHaveAttribute("alt", /Oct 21, 2026.*68%.*5v5/);
    const entry = page.locator("[data-wrapped-entry]");
    await untilHydrated(page, entry);
    await entry.click();
    const player = page.locator("[data-wrap-player]");
    const art = player.locator("[data-wrapped-art]");
    const pubSlide = player.locator('[data-wrap-jump="pubs"]');
    const ladderSlide = player.locator('[data-wrap-jump="inhouse"]');
    await untilHydrated(page, pubSlide);
    await pubSlide.click();
    await expect(art).toHaveAttribute("data-wrapped-art", "pubs");
    await expect(art).toContainText("Oct 21, 2026");
    await expect(art).toContainText("68%");
    await expect(art).toContainText("Lion");
    await expect(art).toContainText("Axe");
    const poster = (await player.locator("[data-wrap-download]").getAttribute("href"))!;
    expect(poster).toContain("slide=pubs");
    const snapshot = await request.get(poster);
    expect(snapshot.status()).toBe(200);
    expect(snapshot.headers()["cache-control"]).toContain("no-store");
    await ladderSlide.click();
    await expect(art).toHaveAttribute("data-wrapped-art", "inhouse");
    await expect(art.locator("[data-wrapped-stat]")).toHaveText("1W 0L");
    await expect(art.locator("[data-wrapped-facts]")).toContainText("0W 1L");
    await expectNoHorizontalOverflow(page, "inhouse Wrapped");

    await db.registration.update({ where: { id: signup.id }, data: { status: "WITHDRAWN" } });
    await page.goto(profile + "/heroes");
    await expect(page.locator("#player-heroes")).toBeVisible();
    await expect(pubs).toHaveCount(0);
    await page.goto(profile);
    await expect(five).toBeVisible();
    await expect(solo).toBeVisible();
    await page.goto(career);
    await expect(preview).not.toHaveAttribute("alt", /Oct 21, 2026/);
    await page.goto(story + "&slide=pubs");
    await expect(ladderSlide).toBeVisible();
    await expect(pubSlide).toHaveCount(0);
    await expect(art).toHaveAttribute("data-wrapped-art", "intro");
    expect((await request.get(poster)).status()).toBe(404);
    check();
  } finally {
    await db.$transaction([
      db.inhouseDuel.delete({ where: { id: duel.id } }),
      db.inhouseLobby.delete({ where: { id: lobby.id } }),
      db.registration.delete({ where: { id: signup.id } }),
      db.user.update({ where: { id }, data: { pubStats, pubStatsAt, updatedAt } }),
    ]);
    expect((await request.post("/api/test/cache")).ok()).toBe(true);
  }
});
