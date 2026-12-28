import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";
import { MID_DB_URL } from "../playwright.midseason.config";
import { expectNoHorizontalOverflow, trackPageErrors, untilHydrated } from "./helpers";

// Home's "Waiting on you" card: a player with a match tomorrow answers the
// check-in in the card, the row leaves, and their next match takes its place
// with the answer to change. Writes only to the suite's disposable database.
const db = new PrismaClient({ datasources: { db: { url: MID_DB_URL } } });
test.afterAll(() => db.$disconnect());

async function login(page: Page, steamId: string, name: string) {
  await page.goto(`/api/auth/dev?${new URLSearchParams({ steamId, name, redirect: "/" })}`);
  await expect(page).toHaveURL(/\/$/);
}

for (const viewport of [{ width: 390, height: 844 }, { width: 1280, height: 900 }]) {
  test(`a check-in is answered on the card and leaves it, ${viewport.width}px`, async ({ page, request }) => {
    const id = randomUUID();
    const label = id.slice(0, 6);
    const season = await db.season.findFirstOrThrow({ where: { isActive: true } });
    const users = [0, 1, 2].map((i) => ({
      id: `${id}-${i}`,
      steamId: `7656119000077${String(viewport.width).padStart(4, "0")}${i}`,
      name: `Waiting ${label} ${i}`,
    }));
    const [home, away, matchId] = [`${id}-home`, `${id}-away`, `${id}-match`];
    try {
      await db.user.createMany({ data: users });
      await db.registration.createMany({
        data: users.map((u) => ({ seasonId: season.id, userId: u.id, mmr: 2500, roles: "1" })),
      });
      await db.team.createMany({
        data: [
          { id: home, seasonId: season.id, name: `Waiting Home ${label}`, captainId: users[0].id },
          { id: away, seasonId: season.id, name: `Waiting Away ${label}`, captainId: users[1].id },
        ],
      });
      await db.teamMember.createMany({
        data: users.map((u, i) => ({ seasonId: season.id, userId: u.id, teamId: i === 1 ? away : home })),
      });
      await db.match.create({
        data: {
          id: matchId, seasonId: season.id, homeTeamId: home, awayTeamId: away, week: 97,
          bestOf: 2, scheduledAt: new Date(Date.now() + 20 * 3_600_000),
        },
      });
      expect((await request.post("/api/test/cache")).ok()).toBe(true);

      const noErrors = trackPageErrors(page);
      await page.setViewportSize(viewport);
      await login(page, users[2].steamId, users[2].name);
      const card = page.getByRole("region", { name: "Waiting on you" });
      await expect(card).toContainText("1 thing");
      await expect(card.getByRole("link", { name: "Check in for Week 97" }))
        .toHaveAttribute("href", `/matches/${matchId}`);
      await expect(card).toContainText(`vs Waiting Away ${label}`);
      // One check-in on the page: the panel steps aside while it waits.
      await expect(page.locator("[data-checkin]")).toHaveCount(1);
      await expectNoHorizontalOverflow(page, "Home");
      await untilHydrated(page, card);
      await card.getByRole("button", { name: "✓ I'm in" }).click();

      await expect(card).toHaveCount(0);
      const next = page.locator("[data-checkin]");
      await expect(next).toContainText("Your next match · Week 97");
      await expect(next.getByRole("button", { name: "✓ I'm in" })).toHaveAttribute("aria-pressed", "true");
      await expect(next.getByRole("button", { name: /Can't make it/ })).toBeVisible();
      await expectNoHorizontalOverflow(page, "Home");
      noErrors();
    } finally {
      await db.match.deleteMany({ where: { id: matchId } });
      await db.team.deleteMany({ where: { id: { in: [home, away] } } });
      await db.user.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
      await request.post("/api/test/cache");
    }
  });
}
