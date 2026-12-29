import { execFileSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { POSTSEASON_DB_URL } from "../playwright.postseason.config";
import { expectNoHorizontalOverflow, trackPageErrors, untilHydrated } from "../e2e-mid/helpers";

const db = new PrismaClient({ datasources: { db: { url: POSTSEASON_DB_URL } } });
test.afterAll(async () => {
  await db.$disconnect();
});

async function login(page: Page, user: { steamId: string; name: string }, redirect: string) {
  const params = new URLSearchParams({ steamId: user.steamId, name: user.name, redirect });
  await page.goto(`/api/auth/dev?${params}`);
}

test("a player knocked out of playoffs can volunteer, be booked and check in for a semifinal", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const assertNoErrors = trackPageErrors(page);
  execFileSync(process.execPath, ["--import", "tsx", "e2e-postseason/seed.ts"], {
    env: {
      ...process.env,
      DATABASE_URL: POSTSEASON_DB_URL,
      FIXTURE_MODE: "playoffs",
      FIXTURE_TEAMS: "10",
    },
    stdio: "pipe",
  });
  const semifinal = await db.match.findFirstOrThrow({
    where: { phase: "PLAYOFF", status: "SCHEDULED" },
    include: { homeTeam: { include: { captain: true } } },
  });
  const { seasonId } = semifinal;
  const result = await db.match.findFirstOrThrow({
    where: { seasonId, phase: "PLAYOFF", status: "COMPLETED", winnerTeamId: { not: null } },
  });
  const eliminatedId =
    result.winnerTeamId === result.homeTeamId ? result.awayTeamId : result.homeTeamId;
  const [volunteer, teammate] = await db.teamMember.findMany({
    where: { teamId: eliminatedId, isCaptain: false },
    include: { user: true },
    take: 2,
  });
  const starter = await db.teamMember.findFirstOrThrow({
    where: { teamId: semifinal.homeTeamId, isCaptain: false },
    include: { user: true },
  });
  // The bracket fixture seeds rosters without signups and uses fixed dates.
  // Give these players equal signup MMR and a kickoff in the check-in window.
  await db.registration.createMany({
    data: [volunteer, teammate, starter].map(({ userId }) => ({
      seasonId,
      userId,
      type: "PLAYER",
      mmr: 2800,
      roles: "4,5",
    })),
  });
  await db.match.update({
    where: { id: semifinal.id },
    data: { scheduledAt: new Date(Date.now() + 86_400_000) },
  });
  await db.matchAvailability.create({
    data: { matchId: semifinal.id, userId: starter.userId, status: "OUT" },
  });
  expect((await page.request.post("/api/test/cache")).ok()).toBe(true);

  const join = page.getByRole("button", { name: "Join standin pool", exact: true });
  const leave = page.getByRole("button", { name: "Leave standin pool", exact: true });
  await login(page, starter.user, "/me");
  await expect(page.getByText(/Your next match · Semifinal/)).toBeVisible();
  await expect(join).toHaveCount(0);

  await page.setViewportSize({ width: 390, height: 900 });
  await login(page, volunteer.user, "/");
  await page.locator('a[href="/me#playoff-standins"]').click();
  await untilHydrated(page, join);
  await join.click();
  await expect(leave).toBeVisible();
  await expectNoHorizontalOverflow(page, "standin opt-in on mobile");

  await page.goto("/players?status=standin");
  const listing = page.locator("#main li").filter({
    has: page.locator(`a[href="/players/${volunteer.userId}"]`),
  });
  await expect(listing).toHaveCount(1);
  // A phone's one-line row marks both: their team's crest and the standin S.
  await expect(listing.getByText("Standin", { exact: true }).filter({ visible: true })).toHaveCount(1);
  const eliminated = await db.team.findUniqueOrThrow({ where: { id: eliminatedId } });
  await expect(listing.getByText(eliminated.name, { exact: true }).filter({ visible: true }).first()).toBeVisible();
  await expect(page.locator(`#main a[href="/players/${teammate.userId}"]`)).toHaveCount(0);
  await expectNoHorizontalOverflow(page, "standin pool on mobile");

  await page.goto("/standins");
  const need = page.locator(`#need-${semifinal.id}-${semifinal.homeTeamId}`);
  await untilHydrated(page, need);
  await need.getByRole("button", { name: "I can play", exact: true }).click();
  await expect(need).toContainText("You're on the list.");

  const matchPath = `/matches/${semifinal.id}`;
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto("/api/auth/dev?admin=1&name=StandinAdmin&redirect=/admin/matches");
  const volunteerOption = `select[name="standinUserId"] option[value="${volunteer.userId}"]`;
  await expect(page.locator(`details[data-admin-match="${semifinal.id}"] ${volunteerOption}`).first()).toBeAttached();
  await page.goto(matchPath);
  await expect(page.locator(`#match-admin ${volunteerOption}`)).toBeAttached();

  await login(page, semifinal.homeTeam.captain, `/standins?match=${semifinal.id}`);
  const cover = page.locator(`#cover-${semifinal.id}`);
  await untilHydrated(page, cover);
  // The captain can pick from the pool or book directly from the offer.
  const picker = cover.locator('select[name="standinUserId"]');
  await expect(cover.locator(volunteerOption)).toBeAttached();
  await expect(picker.locator(`option[value="${teammate.userId}"]`)).toHaveCount(0);
  await expect(picker.locator(`option[value="${starter.userId}"]`)).toHaveCount(0);
  await cover.getByRole("button", { name: `Book ${volunteer.user.name}`, exact: true }).click();
  await expect(cover).toContainText(
    `${volunteer.user.name} in for ${starter.user.name}`,
  );

  // Leaving stops new offers. The existing booking and original team both stay.
  await login(page, volunteer.user, "/me");
  await untilHydrated(page, leave);
  await leave.click();
  await expect(join).toBeVisible();
  await expect(
    page.locator(`a[href="/teams/${eliminatedId}"]`).filter({ hasText: "Your team" }),
  ).toBeVisible();
  await page.getByRole("link", { name: /Open the Standins page/ }).click();
  const bookedGame = page.locator(`#my-standin-${semifinal.id}`);
  await untilHydrated(page, bookedGame);
  await expect(bookedGame).toContainText(semifinal.homeTeam.name);
  const checkin = bookedGame.getByRole("button", { name: "✓ I'm in", exact: true });
  await checkin.click();
  await expect(checkin).toHaveAttribute("aria-pressed", "true");
  assertNoErrors();
});
