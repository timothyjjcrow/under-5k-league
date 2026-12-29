import { expect, test, type Locator } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { LEAGUE_CONFIG } from "../src/lib/league-config";
import { zonedDatetimeLocalToEpoch } from "../src/lib/zoned-time";
import { MID_DB_URL } from "../playwright.midseason.config";
import { expectNoHorizontalOverflow, trackPageErrors, untilHydrated } from "./helpers";

// This suite's disposable DB has players but no registered standins. Supply
// our own unlinked standin and remove it (and its signup) after the preview.
const db = new PrismaClient({ datasources: { db: { url: MID_DB_URL } } });
let standinId: string | undefined;
test.beforeEach(async () => {
  const season = await db.season.findFirstOrThrow({ where: { isActive: true } });
  const standin = await db.user.create({
    data: {
      steamId: "76561190000994515", name: "Review substitute",
      registrations: { create: { seasonId: season.id, type: "STANDIN", mmr: 6200 } },
    },
  });
  standinId = standin.id;
});
test.afterEach(async () => {
  if (standinId) await db.user.delete({ where: { id: standinId } });
  standinId = undefined;
});
test.afterAll(async () => { await db.$disconnect(); });

// Read-only on the staged fixtures. No score, cover or schedule command is
// submitted, so this also works in isolation or after other admin checks.
test("an admin finds a match, previews a score, reviews cover and checks the night move", async ({ page }) => {
  const noErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/api/auth/dev?name=Match+Review&steamId=76561190000994514&admin=1&redirect=/admin/matches");
  const finder = page.getByRole("region", { name: "Match finder" });
  const search = finder.getByRole("searchbox", { name: "Find a match" });
  await untilHydrated(page, search);
  await search.fill("definitely-no-such-match-899");
  await expect(finder).toContainText("No matches");
  await search.press("Escape");
  await expect(search).toHaveValue("");
  await finder.getByRole("button", { name: /^Upcoming/ }).click();
  const rows = finder.getByRole("listitem");
  const fixture = rows.first();
  const jump = async (link: Locator) => {
    const href = await link.getAttribute("href");
    expect(href).toMatch(/^#adm-match-/);
    await link.click();
    const row = page.locator(href!);
    await expect(row).toBeInViewport();
    return row;
  };
  const score = await jump(fixture.getByRole("link").first());
  await score.getByRole("button", { name: /^Fill .*2–0 / }).click();
  await expect(score.locator('input[name="homeScore"]')).toHaveValue("2");
  await expect(score.locator('input[name="awayScore"]')).toHaveValue("0");
  await expect(score).toContainText("Unsaved");
  await expect(score).toContainText("Discord");
  await expectNoHorizontalOverflow(page, "score preview");

  await score.getByRole("link", { name: /Find match/ }).click();
  const cover = await jump(fixture.getByRole("link", { name: /^Cover for/ }));
  const seat = cover.locator('select[name="replacingUserId"]');
  const candidate = cover.locator('select[name="standinUserId"]');
  await seat.selectOption((await seat.locator("option:enabled").first().getAttribute("value"))!);
  await candidate.selectOption(standinId!);
  await expect(cover.getByRole("button", { name: "Assign", exact: true })).toBeEnabled();
  await expect(cover).toContainText("No Discord link for this standin");
  await expect(cover).toContainText("Assigning bypasses captain approval");
  await page.setViewportSize({ width: 320, height: 800 });
  await expectNoHorizontalOverflow(page, "admin standin preview");

  // Cover sits in the match's own row, under its score.
  await score.getByRole("link", { name: /Find match/ }).click();
  const controls = await jump(finder.getByRole("link", { name: /Move a night/ }));
  const move = controls.getByRole("button", { name: "Move night", exact: true });
  await expect(move).toBeDisabled();
  const night = controls.getByLabel("New match night", { exact: true });
  await night.fill("2030-09-10T18:00");
  await night.press("Alt+ArrowDown");
  const dialog = page.getByRole("dialog", { name: "Choose date and time" });
  await dialog.getByRole("button", { name: "Type minute" }).click();
  await dialog.getByLabel("Exact minute").fill("8");
  await dialog.getByRole("group", { name: "Hour" }).getByRole("button", { name: "19", exact: true }).click();
  await dialog.getByRole("button", { name: "Apply" }).click();
  await expect(night).toHaveValue("2030-09-10T19:08");
  await expect(controls.locator('input[name="nightTs"]')).toHaveValue(
    String(zonedDatetimeLocalToEpoch("2030-09-10T19:08", LEAGUE_CONFIG.timeZone)),
  );
  await expect(move).toBeEnabled();
  const moves = controls.getByRole("list", { name: "Kickoff changes" });
  // The staged LIVE match is untouched. Only the remaining scheduled
  // fixtures (all from one week) should be in this preview.
  await expect(moves.getByRole("listitem")).toHaveCount(await rows.count());
  await expect(controls).toContainText("Discord sends one update");
  await expectNoHorizontalOverflow(page, "night move preview");
  await page.setViewportSize({ width: 1440, height: 960 });
  await expectNoHorizontalOverflow(page, "desktop match controls");
  noErrors();
});
