import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";
import { MID_DB_URL } from "../playwright.midseason.config";
import type { CoachReplay } from "../src/lib/coach-types";
import { heroById } from "../src/lib/heroes";
import { expectNoHorizontalOverflow, trackPageErrors, untilHydrated } from "./helpers";

if (MID_DB_URL !== "file:" + path.resolve(__dirname, "../prisma/e2e-fixture.db")) {
  throw new Error("Expected the isolated midseason fixture");
}
const db = new PrismaClient({ datasources: { db: { url: MID_DB_URL } } });
test.afterAll(async () => { await db.$disconnect(); });

test("the private coach filters my games and links a parsed replay to its box score", async ({ page }) => {
  test.setTimeout(90_000);
  const check = trackPageErrors(page);
  const main = page.locator("#main");
  const games = main.locator("[data-coach-game]");
  const filters = main.locator("[data-coach-filters]");
  await page.goto("/me/coach");
  await expect(page).toHaveURL(url => url.pathname === "/login" && url.searchParams.get("next") === "/me/coach");
  await expect(games).toHaveCount(0);

  // Use a player outside the staged live series, so this completed game is
  // their latest regardless of the clock used to seed the live fixture.
  const live = await db.match.findFirstOrThrow({ where: { season: { isActive: true }, status: "LIVE" } });
  const busy = [live.homeTeamId, live.awayTeamId];
  const game = await db.game.findFirstOrThrow({
    where: { match: { seasonId: live.seasonId, status: "COMPLETED", OR: [
      { homeTeamId: { notIn: busy } }, { awayTeamId: { notIn: busy } },
    ] } },
    orderBy: [{ startTime: "desc" }, { id: "asc" }],
  });
  type Line = { userId: string; teamId: string; heroId: number; isRadiant: boolean; kills: number; assists: number };
  const lines: Line[] = JSON.parse(game.players);
  const mine = lines.find(p => !busy.includes(p.teamId) && heroById(p.heroId));
  if (!mine) throw new Error("Expected a known hero on the seeded roster");
  const { user } = await db.teamMember.findFirstOrThrow({
    where: { userId: mine.userId, teamId: mine.teamId }, include: { user: true },
  });
  const replay: CoachReplay = {
    lastHits10: 29, gold10: 3165, laneEfficiency: 65.5, deaths10: 0,
    observerWards: 6, sentryWards: 8, dewards: 3, stacks: 2, stuns: 16.4,
    deadSeconds: 112, firstWard: -26, firstBoots: 165,
    firstUtility: { key: "glimmer_cape", seconds: 947 },
  };
  const players = JSON.stringify(lines.map(p => p === mine
    ? { ...p, playedPosition: 4, coachReplay: replay } : p));
  // Seeded KDA and team scores are generated independently. Participation
  // needs a consistent total for this side, including the player's assists.
  const score = Math.max(mine.kills + mine.assists,
    lines.reduce((sum, p) => sum + (p.isRadiant === mine.isRadiant ? p.kills : 0), 0));
  const where = { id: game.id };
  await db.game.update({ where, data: { players, ...(mine.isRadiant ? { radiantScore: score } : { direScore: score }) } });
  try {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/api/auth/dev?" + new URLSearchParams({ steamId: user.steamId, name: user.name, redirect: "/me" }));
    const entry = main.getByRole("navigation", { name: "Account pages" }).getByRole("link", { name: "My coach" });
    await untilHydrated(page, entry);
    await entry.click();
    await expect(page).toHaveURL(url => url.pathname === "/me/coach");
    await expect(games.first()).toHaveAttribute("data-coach-game", game.id);
    await expect(main.locator('[data-coach-metric="participation"]')).toBeVisible();
    await expectNoHorizontalOverflow(page, "coach on a phone");

    const row = main.locator('[data-coach-game="' + game.id + '"]');
    const drill = main.locator('[data-coach-metric="firstWard"]');
    await drill.locator("summary").click();
    const latest = drill.locator('[data-coach-example="0"]');
    await expect(latest).toContainText("−0:26");
    await expect(latest).toHaveAttribute("href", "#coach-game-" + game.id);
    await latest.click();
    await expect(row).toHaveAttribute("open", "");
    const facts = row.locator("[data-coach-replay]");
    await expect(facts).toBeVisible();
    await expect(facts).toContainText("Glimmer Cape");
    await expect(facts).toContainText("15:47");
    await expect(facts).toContainText("−0:26");
    await expect(row.locator("[data-coach-check]")).toHaveCount(0);
    await expect(row.locator("[data-coach-opendota]")).toHaveAttribute("href", "https://www.opendota.com/matches/" + game.dotaMatchId);
    await page.setViewportSize({ width: 320, height: 760 });
    await expectNoHorizontalOverflow(page, "expanded replay details");

    const selected = { season: live.seasonId, role: "4", hero: String(mine.heroId), games: "5" };
    for (const [name, value] of Object.entries(selected)) {
      await filters.locator('select[name="' + name + '"]').selectOption(value);
    }
    await filters.getByRole("button", { name: "Apply filters" }).click();
    await expect(page).toHaveURL(url => Object.entries(selected).every(([key, value]) => url.searchParams.get(key) === value));
    await expect(games).toHaveCount(1);
    await expect(row.locator("summary")).toContainText("Played · Pos 4");
    await expectNoHorizontalOverflow(page, "filtered replay review");
    await expect(main.locator("[data-coach-thin]")).toContainText("three of your games");
    const unavailable = new URLSearchParams({ ...selected, hero: "99999" });
    await page.goto("/me/coach?" + unavailable);
    await expect(games).toHaveCount(0);
    await expect(filters.locator('select[name="hero"]')).toHaveValue("99999");
    const empty = main.locator("[data-coach-empty]");
    await expect(empty).toContainText("haven’t played this hero this season");
    await expectNoHorizontalOverflow(page, "empty coach filters");
    await empty.getByRole("link", { name: /All heroes/ }).click();
    await expect(page).toHaveURL(url => url.searchParams.get("role") === "4" &&
      url.searchParams.get("games") === "5" && url.searchParams.get("hero") === "all");
    await expect(row).toBeVisible();
    const box = row.locator("[data-coach-box]");
    if (!(await box.isVisible())) await row.locator("summary").click();
    await expect(box).toHaveAttribute("href", "/matches/" + game.matchId + "#game-" + game.id);
    await box.click();
    await expect(main.locator("#game-" + game.id)).toBeVisible();
    await expect(main.locator("[data-coach-replay]")).toHaveCount(0);
    check();
  } finally {
    await db.game.update({
      where, data: { players: game.players, radiantScore: game.radiantScore, direScore: game.direScore },
    });
  }
});
