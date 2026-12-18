import { execFileSync } from "node:child_process";
import { PrismaClient } from "@prisma/client";
import { expect, test, type Page } from "@playwright/test";
import { POSTSEASON_DB_URL } from "../playwright.postseason.config";
import { expectNoHorizontalOverflow, trackPageErrors, untilHydrated } from "../e2e-mid/helpers";

const db = new PrismaClient({ datasources: { db: { url: POSTSEASON_DB_URL } } });
test.afterAll(async () => { await db.$disconnect(); });

const env = {
  ...process.env,
  DATABASE_URL: POSTSEASON_DB_URL,
  DISCORD_WEBHOOK_URL: "",
  FIXTURE_MODE: "playoffs",
  FIXTURE_TEAMS: "8",
  // The seeder's Pacific evening is overnight in Berlin. Give each round
  // its own night here. The conversion spec covers the shared-night plan.
  FIXTURE_FORMAT: JSON.stringify({
    v: 2, groups: 2, meet: 1, playoffs: 8,
    doubleElimination: { reset: true, compact: false, earlyTime: "16:00", tiebreakWeek: false },
  }),
};

// Use the same database-bound child process as the seeder. Record a round
// at a time, letting the real service create the next draw and award the
// title. B4 lost its opener and now wins every series it plays.
async function playRounds(page: Page, teamId: string, rounds: number) {
  execFileSync(process.execPath, ["--import", "tsx", "--input-type=commonjs", "--eval", `
    const { assertExpectedFixtureDatabase } = require("./src/lib/fixture-database.ts");
    assertExpectedFixtureDatabase(process.env.DATABASE_URL, ["postseason"], "play fixture rounds");
    const { prisma } = require("./src/lib/prisma.ts");
    const { recordMatch } = require("./test/integration/factories.ts");
    const { advancePlayoffBracket } = require("./src/lib/playoff-service.ts");
    (async () => {
      const { id: seasonId } = await prisma.season.findFirstOrThrow({
        where: { isActive: true, status: "PLAYOFFS" },
      });
      for (let round = 0; round < Number(process.env.FIXTURE_ROUNDS); round++) {
        const open = await prisma.match.findMany({
          where: { seasonId, phase: { in: ["PLAYOFF", "FINAL"] }, status: "SCHEDULED" },
        });
        for (const match of open) {
          const away = match.awayTeamId === process.env.FIXTURE_WINNER;
          const wins = Math.floor(match.bestOf / 2) + 1;
          await recordMatch(match.id, away ? 1 : wins, away ? wins : 1);
        }
        if (!open.length || !await advancePlayoffBracket(seasonId)) {
          throw new Error("The fixture bracket failed to advance");
        }
      }
    })().finally(() => prisma.$disconnect());
  `], { env: { ...env, FIXTURE_WINNER: teamId, FIXTURE_ROUNDS: String(rounds) }, stdio: "pipe" });
  expect((await page.request.post("/api/test/cache")).ok()).toBe(true);
}

test("a first-round loser survives the lower bracket and wins the title only after a reset", async ({ page }) => {
  test.setTimeout(180_000);
  const noErrors = trackPageErrors(page);
  execFileSync(process.execPath, ["--import", "tsx", "e2e-postseason/seed.ts"], { env, stdio: "pipe" });
  expect((await page.request.post("/api/test/cache")).ok()).toBe(true);
  const season = await db.season.findFirstOrThrow({ where: { isActive: true } });
  const match = (bracketSlot: string) => db.match.findFirstOrThrow({
    where: { seasonId: season.id, bracketSlot },
  });
  const opener = await match("R0M0:UQF1!");
  const b4 = await db.team.findUniqueOrThrow({ where: { id: opener.awayTeamId } });
  expect(opener.winnerTeamId).toBe(opener.homeTeamId);

  await page.goto("/schedule");
  const bracket = page.getByRole("region", { name: "Playoff bracket", exact: true });
  const series = (id: string) => bracket.locator(`[data-bracket-match="${id}"]`);
  const champion = page.getByText(`${season.name} Champion`, { exact: true });
  await expect(bracket.getByRole("heading", { name: "Upper bracket" })).toBeVisible();
  await expect(bracket.getByRole("heading", { name: "Lower bracket" })).toBeVisible();
  const openerResult = series(opener.id).getByRole("button", { name: /seed B4, score / });
  await expect(openerResult).toBeVisible();
  await expect(series((await match("R1M2:LR1!")).id)).toContainText(b4.name);
  await series(opener.id).getByRole("link").click();
  await expect(page).toHaveURL(`/matches/${opener.id}`);
  await expect(page.locator("#main")).toContainText(`${b4.name} moved to the lower round 1`);

  // The seed leaves one upper semifinal decided. All eight teams are alive.
  await page.goto("/teams");
  const rosters = page.getByRole("region", { name: "Team rosters" });
  await expect(rosters).toBeVisible();
  await expect(rosters.getByText(/^Lower round 1 · Series [12] vs /)).toHaveCount(4);
  await expect(rosters.getByText(/^Out in /)).toHaveCount(0);

  await playRounds(page, b4.id, 4);
  const firstFinal = await match("R5M0:GF!");
  expect(firstFinal).toMatchObject({ phase: "FINAL", homeTeamId: opener.homeTeamId, awayTeamId: b4.id });
  await page.goto("/schedule");
  await expect(series(firstFinal.id).getByRole("link")).toHaveAccessibleName(/^Grand final: /);
  await expect(bracket).toContainText("Same finalists, if needed");
  await expect(openerResult).toBeVisible();
  await series(firstFinal.id).getByRole("link").click();
  await expect(page).toHaveURL(`/matches/${firstFinal.id}`);
  await expect(page.locator("#main")).toContainText(`If ${b4.name} win, both teams play a deciding series.`);

  await playRounds(page, b4.id, 1);
  const reset = await match("R6M0:RESET!");
  expect(reset).toMatchObject({ phase: "FINAL", homeTeamId: opener.homeTeamId, awayTeamId: b4.id });
  expect((await match("R5M0:GF!")).phase).toBe("PLAYOFF");
  await page.goto("/schedule");
  await expect(series(reset.id).getByRole("link")).toHaveAccessibleName(/^Grand final reset: /);
  await expect(bracket.getByRole("img", { name: "Champion" })).toHaveCount(0);
  await expect(champion).toHaveCount(0);
  await page.setViewportSize({ width: 375, height: 812 });
  const fullBracket = page.locator("#playoff-bracket summary").filter({ hasText: "Full bracket" });
  await untilHydrated(page, fullBracket);
  await fullBracket.click();
  await expect(series(reset.id)).toContainText(b4.name);
  await expectNoHorizontalOverflow(page, "Reset in the mobile playoff bracket");
  await page.goto(`/matches/${firstFinal.id}`);
  await expect(page.locator("#main")).toContainText(`${b4.name} forced a reset.`);

  await playRounds(page, b4.id, 1);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/");
  await expect(champion).toBeVisible();
  await expect(champion.locator("..").locator(`a[href="/teams/${b4.id}"]`)).toContainText(b4.name);
  await page.goto("/schedule");
  await expect(series(reset.id).getByRole("button", { name: /seed B4, score 3, champion/ })).toBeVisible();
  await expect(bracket.getByRole("img", { name: "Champion", exact: true })).toHaveCount(1);
  await expect(series(firstFinal.id).getByRole("img", { name: "Champion" })).toHaveCount(0);
  const follow = page.getByRole("combobox", { name: "Follow a team through the playoff bracket" });
  await untilHydrated(page, follow);
  await follow.selectOption(b4.id);
  await expect(bracket.getByRole("button", { pressed: true })).toHaveCount(7);
  noErrors();
});
