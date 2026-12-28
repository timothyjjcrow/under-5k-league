import { randomUUID } from "node:crypto";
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

function liveState(seasonId: string) {
  const where = { seasonId };
  const orderBy = { id: "asc" } as const;
  return db.$transaction([
    db.draft.findUnique({ where }),
    db.draftRun.findMany({ where, orderBy }),
    db.bid.findMany({ where, orderBy }),
    db.team.findMany({ where, orderBy, select: { id: true, budget: true, draftOrder: true, captainId: true } }),
    db.teamMember.findMany({ where, orderBy }),
  ]);
}

test("practice auction can resume, rewind, compare and share without touching the live draft", async ({ page }) => {
  test.setTimeout(90_000);
  const check = trackPageErrors(page);
  const { id: seasonId, teams, teamSize, registrations } = await db.season.findFirstOrThrow({
    where: { isActive: true },
    select: {
      id: true, teamSize: true, registrations: { select: { userId: true } },
      teams: {
        where: { withdrawn: false }, orderBy: { draftOrder: "asc" },
        select: {
          id: true, captainId: true,
          members: { where: { isCaptain: false }, orderBy: { id: "asc" }, select: { user: { select: { id: true, name: true } } } },
        },
      },
    },
  });
  const me = teams[0], other = teams.at(-1)!;
  const target = me.members[0].user;
  // The fixture has rosters but no draft pool. Supply public registrations
  // only for users with no existing registration and remove these rows alone.
  const existing = new Set(registrations.map(r => r.userId));
  const entries = teams.flatMap((team, i) =>
    [team.captainId, ...team.members.map(m => m.user.id)].flatMap((userId, j) =>
      existing.has(userId) ? [] : [{
        id: "practice-" + randomUUID(), seasonId, userId, type: "PLAYER", status: "ACTIVE",
        mmr: 2500 + i * 140 + j * 110, roles: String(j % 5 + 1),
      }]),
  );
  const before = await liveState(seasonId);
  await db.registration.createMany({ data: entries });
  try {
    const main = page.locator("#main");
    const start = main.locator("[data-practice-start]");
    const room = main.locator("[data-practice-room]");
    const lot = main.locator("[data-practice-lot]");
    const sales = main.locator("[data-practice-sales]");
    const first = sales.locator('[data-practice-sale="0"]');
    const candidate = main.locator('[data-practice-nominate="' + target.id + '"]');
    const star = main.locator('[data-practice-star="' + target.id + '"]');
    await page.setViewportSize({ width: 1440, height: 900 });
    // Teams and Players link it only until the auction is over.
    await page.goto("/how-it-works");
    const entry = main.locator("a[data-practice-entry]");
    await expect(entry).toHaveAttribute("href", "/draft/practice");
    await entry.click();
    await untilHydrated(page, start);
    await expect(main.locator("[data-practice-seat]")).toHaveValue("0");
    // The captain list stays folded, so Start practice is close by, until
    // someone picks their own captains or opens it.
    const captainList = main.locator("[data-practice-setup] details");
    await expect(captainList).not.toHaveAttribute("open");
    await main.locator("[data-practice-custom]").click();
    await expect(captainList).toHaveAttribute("open", "");
    await main.getByRole("button", { name: "League captains", exact: true }).click();
    await main.locator('[data-practice-style="1"]').selectOption("roles");
    await start.click();
    await expect(room).toBeVisible();
    await expect(main.locator('[data-practice-roster="' + me.id + '"]')).toBeVisible();
    await main.locator("[data-practice-search]").fill(target.name);
    await star.click();
    await expect(star).toHaveAttribute("aria-pressed", "true");
    const opening = main.locator("[data-practice-opening]");
    await opening.fill("999999");
    await expect(candidate).toBeDisabled();
    await opening.fill("1");
    await candidate.click();
    await expect(lot).toContainText(target.name);
    await main.locator("[data-practice-undo]").click();
    await expect(lot).toHaveCount(0);
    await expect(candidate).toBeEnabled();
    await main.locator("[data-practice-redo]").click();
    await expect(lot).toContainText(target.name);
    await page.reload();
    await expect(lot).toContainText(target.name);
    await main.locator("[data-practice-undo]").click();
    await expect(lot).toHaveCount(0);
    await page.reload();
    await main.locator("[data-practice-redo]").click();
    await expect(lot).toContainText(target.name);
    await page.setViewportSize({ width: 375, height: 812 });
    await expectNoHorizontalOverflow(page, "open practice lot on a phone");
    await lot.locator("[data-practice-step]").click();
    const amount = lot.locator("[data-practice-bid-amount]");
    await expect(amount).toBeVisible();
    await amount.fill("1");
    const bid = lot.locator("[data-practice-bid]");
    await expect(bid).toBeDisabled();
    await amount.fill((await amount.getAttribute("min"))!);
    await bid.click();
    await expect(lot).toContainText("You lead");
    await lot.locator("[data-practice-pass]").click();
    await expect(first).toContainText(target.name);
    const skip = main.locator("[data-practice-skip]");
    await skip.press("Enter");
    await expect(main.locator("#practice-floor")).toBeFocused();
    await expect(main.getByRole("status").filter({ hasText: "Your turn to nominate." })).toHaveCount(1);
    await expect(main.getByText("Your nomination", { exact: true })).toBeVisible();
    await main.locator("[data-practice-undo]").click();
    await expect(skip).toBeVisible();
    await main.locator("[data-practice-step]").click();
    const next = await lot.getAttribute("data-practice-lot");
    await main.locator("[data-practice-undo]").click();
    const nextStar = main.locator('[data-practice-star="' + next + '"]');
    await main.locator("[data-practice-search]").fill("");
    await nextStar.click();
    await skip.click();
    await expect(lot).toHaveAttribute("data-practice-lot", next!);
    await expect(lot).toContainText("On your shortlist");
    await main.locator("[data-practice-finish]").click();
    await expect(main.locator("[data-practice-complete]")).toBeVisible();
    await expect(sales.locator("[data-practice-sale]")).toHaveCount(teams.length * (teamSize - 1));
    const rosters = main.locator("[data-practice-rosters]");
    await rosters.locator("[data-practice-compare]").selectOption(other.id);
    await expect(rosters.locator('[data-practice-detail="' + other.id + '"]')).toBeVisible();
    await page.setViewportSize({ width: 320, height: 740 });
    await expectNoHorizontalOverflow(page, "completed practice team comparison");
    await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
    await main.locator("[data-practice-copy]").click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain("Practice draft");
    await main.locator("[data-practice-retry]").click();
    await expect(first).toHaveCount(0);
    await expect(star).toHaveAttribute("aria-pressed", "true");
    await main.locator("[data-practice-undo]").click();
    await expect(main.locator("[data-practice-complete]")).toBeVisible();
    await sales.locator('[data-practice-rewind="0"]').click();
    await expect(first).toHaveCount(0);
    await expect(candidate).toBeEnabled();
    await expect(star).toHaveAttribute("aria-pressed", "true");
    expect(await liveState(seasonId)).toEqual(before);
    check();
  } finally {
    await db.registration.deleteMany({ where: { seasonId, id: { in: entries.map(r => r.id) } } });
  }
});
