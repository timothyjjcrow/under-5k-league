import { execFileSync } from "node:child_process";
import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";
import { POSTSEASON_DB_URL } from "../playwright.postseason.config";
import { expectNoHorizontalOverflow, openScheduleTools, trackPageErrors, untilHydrated, openScheduleView } from "../e2e-mid/helpers";

const db = new PrismaClient({ datasources: { db: { url: POSTSEASON_DB_URL } } });
test.afterAll(async () => { await db.$disconnect(); });

test("convert a published table without losing Week 1 and preview both playoff brackets", async ({ page }) => {
  test.setTimeout(180_000);
  execFileSync(process.execPath, ["--import", "tsx", "e2e-postseason/seed.ts"], {
    env: { ...process.env, DATABASE_URL: POSTSEASON_DB_URL, FIXTURE_MODE: "drafted", FIXTURE_TEAMS: "8" },
    stdio: "pipe",
  });
  expect((await page.request.post("/api/test/cache")).ok()).toBe(true);
  const noErrors = trackPageErrors(page);
  const admin = "/admin/matches#adm-schedule";
  page.on("dialog", dialog => dialog.accept());
  await page.goto(`/api/auth/dev?name=Group%20Admin&admin=1&redirect=${encodeURIComponent(admin)}`);
  const builder = page.getByRole("region", { name: "Season builder" });
  await expect(builder).toBeVisible();
  await untilHydrated(page, builder);
  const date = new Date(Date.now() + 21 * 864e5).toISOString().slice(0, 10);
  await builder.getByLabel("First match night").fill(`${date}T21:00`);
  await builder.getByRole("button", { name: "Generate schedule" }).click();
  await expect(page.getByText(/Schedule generated · One table/)).toBeVisible();
  const season = await db.season.findFirstOrThrow({ where: { isActive: true } });
  const seasonId = season.id;
  expect(await db.match.count({ where: { seasonId } })).toBe(28);

  // Open regular play and put actual activity on the published opening slate.
  await db.season.update({ where: { id: seasonId }, data: { status: "REGULAR_SEASON" } });
  const opening = () => db.match.findMany({
    where: { seasonId, week: 1 }, orderBy: { id: "asc" },
    include: { availability: true, predictions: true, standins: true },
  });
  const openers = await opening();
  const teams = await db.team.findMany({ where: { seasonId }, include: { members: true } });
  await db.registration.createMany({ data: teams.flatMap(t => {
    const i = openers.findIndex(m => m.homeTeamId === t.id || m.awayTeamId === t.id);
    return t.members.map(({ userId }) => ({ seasonId, userId, mmr: [4000, 3600, 3400, 3000][i] }));
  }) });
  const { id: matchId, homeTeamId: teamId } = openers[0];
  const { userId } = teams.find(t => t.id === teamId)!.members[1];
  const standin = await db.user.create({ data: { steamId: "76561198917000519", name: "Opening cover" } });
  await db.registration.create({ data: { seasonId, userId: standin.id, type: "STANDIN", mmr: 3000 } });
  await db.matchAvailability.create({ data: { matchId, userId, status: "OUT" } });
  await db.standinAssignment.create({ data: { matchId, teamId, replacingUserId: userId, standinUserId: standin.id } });
  await db.prediction.create({ data: { matchId, userId, pickedTeamId: teamId } });
  const before = await opening();
  // All later fixtures have picks. Each draw drops the same 16 pairings.
  const later = await db.match.findMany({ where: { seasonId, week: { gt: 1 } } });
  await db.prediction.createMany({
    data: later.map(m => ({ matchId: m.id, userId, pickedTeamId: m.homeTeamId })),
  });

  expect((await page.request.post("/api/test/cache")).ok()).toBe(true);
  await page.reload();
  await openScheduleTools(page);
  const conversion = page.locator("form").filter({ has: page.getByRole("heading", { name: /Two groups of four/ }) });
  await expect(conversion).toBeVisible();
  await untilHydrated(page, conversion);
  const pairs = conversion.getByRole("combobox", { name: /Group A/ });
  await expect(pairs.locator("option")).toHaveCount(6);
  await expect(conversion.getByText(/3500 avg MMR/)).toHaveCount(2);
  await pairs.selectOption({ index: 2 });
  await expect(conversion.getByText(/3500 avg MMR/)).toHaveCount(0);
  await pairs.selectOption({ index: 0 });
  const early = conversion.getByLabel(/Lower semifinal kickoff/);
  const convert = conversion.getByRole("button", { name: "Convert to two groups" });
  await early.fill("20:00");
  await expect(convert).toBeDisabled();
  await early.fill("");
  await conversion.getByLabel(/Play the lower semifinal/).uncheck();
  await conversion.getByLabel(/Play the lower semifinal/).check();
  await early.fill("16:00");
  await expect(convert).toBeDisabled();
  const affected = conversion.getByLabel(/16 picks on cancelled pairings/);
  await affected.check();
  await pairs.selectOption({ index: 1 });
  await expect(convert).toBeDisabled();
  await pairs.selectOption({ index: 0 });
  await affected.check();
  await page.setViewportSize({ width: 375, height: 812 });
  await expectNoHorizontalOverflow(page, "Schedule tools conversion");
  await convert.click();
  const dialog = page.getByRole("dialog", { name: /Convert this season/ });
  const confirm = dialog.getByRole("button", { name: "Convert to two groups" });
  await expect(confirm).toBeDisabled();
  await dialog.getByRole("textbox").fill(season.name);
  await confirm.click();
  await expect.poll(() => db.match.count({ where: { seasonId } })).toBe(12);
  expect(await opening()).toEqual(before);
  expect(await db.prediction.count({ where: { userId } })).toBe(9);
  const config = async () => JSON.parse((await db.season.findUniqueOrThrow({ where: { id: seasonId } })).formatConfig!);
  expect(await config()).toEqual({
    v: 2, groups: 2, meet: 1, playoffs: 8,
    doubleElimination: { reset: true, compact: true, earlyTime: "16:00", tiebreakWeek: false },
  });

  await page.reload();
  await openScheduleTools(page);
  await expect(builder.getByRole("radio", { name: "Double elimination", exact: true })).toBeChecked();
  const format = page.getByRole("region", { name: "Season format" });
  await expect(format).toContainText("Two groups of 4");
  await expect(format).toContainText("Grand final reset");
  await expectNoHorizontalOverflow(page, "Converted season in Admin");

  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/schedule#standings");
  for (const key of ["A", "B"]) {
    const table = page.getByRole("table", { name: `Group ${key} standings`, exact: true });
    await expect(table.getByRole("rowheader")).toHaveCount(4);
  }
  await openScheduleView(page, "Matches");
  const plan = page.locator("details").filter({ hasText: "Season plan" });
  await plan.locator("summary").click();
  const steps = plan.getByRole("list", { name: "Season plan" });
  await expect(steps).toContainText("Weeks 1–3");
  for (const label of ["Lower semifinal", "Lower final"]) {
    await expect(steps.getByRole("listitem").filter({ hasText: label })).toContainText("Week 7");
  }
  await expect(steps).not.toContainText("Tiebreakers");
  await openScheduleView(page, "Bracket");
  const preview = page.locator("#playoff-bracket");
  await preview.locator("summary").click();
  await expect(preview.getByRole("heading", { name: "Upper bracket" })).toBeVisible();
  await expect(preview.getByRole("heading", { name: "Lower bracket" })).toBeVisible();
  await expect(preview).toContainText("Group A · #1");
  await expect(preview).toContainText("Group B · #4");
  await expect(preview).toContainText("Grand final reset");
  await page.setViewportSize({ width: 375, height: 812 });
  await expectNoHorizontalOverflow(page, "Double-elimination preview");

  // A first score locks the group draw. Only playoff settings remain editable.
  await db.match.update({ where: { id: matchId }, data: { status: "COMPLETED", homeScore: 2, winnerTeamId: teamId } });
  const fixtures = () => db.match.findMany({ where: { seasonId }, orderBy: { id: "asc" } });
  const results = await fixtures();
  await page.goto(admin);
  await openScheduleTools(page);
  const reserve = page.getByRole("checkbox", { name: /Reserve a week for tiebreakers/ });
  await reserve.check();
  await page.getByRole("button", { name: "Save playoff settings" }).click();
  await expect.poll(async () => (await config()).doubleElimination.tiebreakWeek).toBe(true);
  expect(await fixtures()).toEqual(results);
  noErrors();
});
