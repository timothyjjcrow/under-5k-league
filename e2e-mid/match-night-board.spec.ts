import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";
import { MID_DB_URL } from "../playwright.midseason.config";
import { expectNoHorizontalOverflow, trackPageErrors, untilHydrated } from "./helpers";

// Home on a match night: tonight's board leads the Week card, a
// result moves the score on a page nobody touched, and the board leaves
// with the last one. Writes only to the suite's disposable database.
const db = new PrismaClient({ datasources: { db: { url: MID_DB_URL } } });
test.afterAll(() => db.$disconnect());

const HOUR = 3_600_000;
const CHANGE_KEYS = ["resultChangedAt", "publicGameRevision"];

test("tonight's board keeps its own scores and leaves with the last result", async ({ page, request }) => {
  test.slow();
  const id = randomUUID();
  const label = id.slice(0, 6);
  const season = await db.season.findFirstOrThrow({ where: { isActive: true } });
  const users = [0, 1, 2, 3].map((i) => ({
    id: `${id}-u${i}`, steamId: `7656119000078000${i}`, name: `Night ${label} ${i}`,
  }));
  const teams = users.map((u, i) => ({
    id: `${id}-t${i}`, seasonId: season.id, name: `Night Team ${label} ${i}`, captainId: u.id,
  }));
  const [live, later] = [`${id}-live`, `${id}-later`];
  // Other specs' series stay out of tonight, whatever they left behind.
  const parked = await db.match.findMany({
    where: { seasonId: season.id, status: { not: "COMPLETED" } },
    select: { id: true, scheduledAt: true },
  });
  const settings = await db.setting.findMany({ where: { key: { in: CHANGE_KEYS } } });
  const changed = async () => {
    const value = String(Date.now());
    await db.setting.upsert({
      where: { key: "resultChangedAt" }, update: { value }, create: { key: "resultChangedAt", value },
    });
    expect((await request.post("/api/test/cache")).ok()).toBe(true);
  };
  try {
    await db.match.updateMany({
      where: { id: { in: parked.map((m) => m.id) } },
      data: { scheduledAt: new Date(Date.now() + 200 * HOUR) },
    });
    await db.user.createMany({ data: users });
    await db.registration.createMany({
      data: users.map((u) => ({ seasonId: season.id, userId: u.id, mmr: 2500, roles: "1" })),
    });
    await db.team.createMany({ data: teams });
    await db.teamMember.createMany({
      data: users.map((u, i) => ({ seasonId: season.id, userId: u.id, teamId: teams[i].id, isCaptain: true })),
    });
    const base = { seasonId: season.id, week: 97, bestOf: 2 };
    await db.match.create({ data: {
      ...base, id: later, homeTeamId: teams[0].id, awayTeamId: teams[1].id,
      scheduledAt: new Date(Date.now() + 2 * HOUR),
    } });
    await db.match.create({ data: {
      ...base, id: live, homeTeamId: teams[2].id, awayTeamId: teams[3].id,
      scheduledAt: new Date(Date.now() - HOUR), status: "LIVE", homeScore: 0, awayScore: 0,
    } });
    await changed();

    const noErrors = trackPageErrors(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/api/auth/dev?${new URLSearchParams({ steamId: users[0].steamId, name: users[0].name, redirect: "/" })}`);
    const card = page.locator("#this-week");
    const board = card.locator("[data-match-night]");
    await expect(card.getByRole("heading", { level: 2 })).toHaveText(/^(Tonight|Today) · Week 97$/);
    await expect(card).toContainText(/1\s+live · 1\s+to\s+come/);
    const rows = board.locator("li[data-board-state]");
    // The viewer's own series leads, though another is being played.
    await expect(rows.first()).toContainText("Your match");
    await expect(rows.first()).toHaveAttribute("data-board-state", "soon");
    await expect(rows.first()).toContainText(`${teams[0].name} hosts · backup ${teams[1].name}`);
    // Seats are empty in this pared-down team: the captain is sent to fill them.
    // The needs may be half a minute old (loadStandinBoardSummary), and an
    // earlier spec can have just read them.
    const find = rows.first().getByRole("link", { name: /Find a standin/ });
    await expect(async () => {
      if (!(await find.count())) await page.reload();
      await expect(find).toHaveAttribute("href", `/standins?match=${later}`, { timeout: 1_000 });
    }).toPass({ timeout: 45_000, intervals: [3_000] });
    const playing = rows.nth(1);
    await expect(playing.getByRole("img", { name: "Live — series at 0–0" })).toBeVisible();
    await expect(playing).toContainText("Game 1");
    await expectNoHorizontalOverflow(page, "Home on a match night");
    await untilHydrated(page, rows.first().locator("button").first());

    // Another week is one tap away, and so is the way back.
    await card.getByRole("button", { name: /^Week 1:/ }).click();
    await expect(card.getByRole("heading", { level: 2 })).toHaveText("Week 1");
    await expect(board).toBeHidden();
    await card.getByRole("button", { name: /^Week 97:/ }).click();
    await expect(board).toBeVisible();

    // Game 1 lands. Nobody touches the page: its own check picks it up. The
    // event stands in for the half-minute wait.
    await db.match.update({ where: { id: live }, data: { homeScore: 1 } });
    await changed();
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(playing.getByRole("img", { name: "Live — series at 1–0" })).toBeVisible({ timeout: 20_000 });
    await expect(playing).toContainText("Game 2");

    // Hidden results take the score, and the game number that gives it away.
    await page.evaluate(() => {
      localStorage.setItem("league.hideResults", "1");
      window.dispatchEvent(new StorageEvent("storage", { key: "league.hideResults" }));
    });
    await expect(playing).not.toContainText("Game 2");
    await expect(playing.getByRole("img", { name: "Live", exact: true })).toBeVisible();
    await page.evaluate(() => {
      localStorage.setItem("league.hideResults", "0");
      window.dispatchEvent(new StorageEvent("storage", { key: "league.hideResults" }));
    });

    await db.match.updateMany({
      where: { id: { in: [live, later] } },
      data: { status: "COMPLETED", homeScore: 2, awayScore: 0 },
    });
    await changed();
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(board).toHaveCount(0, { timeout: 20_000 });
    await expect(card).toBeVisible();
    noErrors();
  } finally {
    await db.match.deleteMany({ where: { id: { in: [live, later] } } });
    await db.team.deleteMany({ where: { id: { in: teams.map((t) => t.id) } } });
    await db.user.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
    for (const m of parked)
      await db.match.updateMany({ where: { id: m.id }, data: { scheduledAt: m.scheduledAt } });
    await db.setting.deleteMany({ where: { key: { in: CHANGE_KEYS } } });
    if (settings.length) await db.setting.createMany({ data: settings });
    await request.post("/api/test/cache");
  }
});
