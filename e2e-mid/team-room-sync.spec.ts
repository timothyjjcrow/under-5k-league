import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";
import { MID_DB_URL } from "../playwright.midseason.config";
import { emptyNotes } from "../src/lib/room-notes";
import { expectNoHorizontalOverflow, trackPageErrors } from "./helpers";

if (!MID_DB_URL.startsWith("file:") || !MID_DB_URL.endsWith("/e2e-fixture.db")) {
  throw new Error("Expected the midseason fixture");
}
const db = new PrismaClient({ datasources: { db: { url: MID_DB_URL } } });
test.afterAll(async () => { await db.$disconnect(); });

test("a teammate's newer version can be inspected, accepted or replaced only after review", async ({ page }) => {
  test.setTimeout(90_000);
  const check = trackPageErrors(page);
  const { teamId, user, team } = await db.teamMember.findFirstOrThrow({
    where: { isCaptain: false, season: { isActive: true } },
    include: { user: true, team: true },
  });
  const key = { teamId, scope: "general", section: "notes" };
  const where = { teamId_scope_section: key };
  const field = page.locator('[data-room-note="scouting"]');
  const status = page.locator("[data-room-status]");
  const content = (scouting: string) => JSON.stringify({ ...emptyNotes(), scouting });
  const saveFromCaptain = (text: string) => db.teamRoomSection.update({
    where, data: { editorId: team.captainId, revision: randomUUID(), content: content(text) },
  });
  const preview = page.getByRole("button", { name: "Preview team version" });
  await page.setViewportSize({ width: 320, height: 760 });
  await db.teamRoomSection.create({ data: { ...key, revision: randomUUID(), content: content("Initial plan") } });
  try {
    await page.goto("/api/auth/dev?" + new URLSearchParams({
      steamId: user.steamId, name: user.name, redirect: "/teams/" + teamId + "/room?tab=notes",
    }));
    await expect(field).toHaveValue("Initial plan");
    await field.fill("Private draft");
    await saveFromCaptain("Captain edit");
    await expect(status).toHaveAttribute("data-room-status", "conflict", { timeout: 15_000 });
    await expect(page.locator("[data-room-replace]")).toBeDisabled();
    await preview.click();
    await expect(page.locator("[data-room-combined]")).toHaveCount(0);
    await expect(page.locator('[data-room-preview="notes"]')).toContainText("Captain edit");
    await expect(field).toHaveValue("Private draft");
    await expectNoHorizontalOverflow(page, "compare team versions on mobile");
    page.once("dialog", dialog => dialog.accept());
    await page.locator("[data-room-accept]").click();
    await expect(field).toHaveValue("Captain edit");
    await field.fill("Merged draft");
    await saveFromCaptain("Another change");
    await expect(status).toHaveAttribute("data-room-status", "conflict", { timeout: 15_000 });
    await preview.click();
    await expect(page.locator('[data-room-preview="notes"]')).toContainText("Another change");
    page.once("dialog", dialog => dialog.accept());
    await page.locator("[data-room-replace]").click();
    await expect(status).toHaveAttribute("data-room-status", "saved", { timeout: 15_000 });
    const result = await db.teamRoomSection.findUniqueOrThrow({ where });
    expect(result.editorId).toBe(user.id);
    expect(JSON.parse(result.content).scouting).toBe("Merged draft");
    await page.reload();
    await expect(field).toHaveValue("Merged draft");
    await saveFromCaptain("Final plan");
    await page.getByRole("button", { name: "Refresh", exact: true }).click();
    await expect(field).toHaveValue("Final plan");

    const bans = page.locator('[data-room-note="bans"]');
    await bans.fill("Our bans");
    await saveFromCaptain("New scouting");
    await expect(status).toHaveAttribute("data-room-status", "conflict", { timeout: 15_000 });
    await preview.click();
    const combined = page.locator("[data-room-combined]");
    await expect(combined).toContainText("New scouting");
    await expect(combined).toContainText("Our bans");
    await expectNoHorizontalOverflow(page, "combine edits on mobile");
    await combined.getByRole("button", { name: "Keep both and save" }).click();
    await expect(status).toHaveAttribute("data-room-status", "saved", { timeout: 15_000 });
    await page.reload();
    await expect(field).toHaveValue("New scouting");
    await expect(bans).toHaveValue("Our bans");
    check();
  } finally {
    await db.teamRoomSection.deleteMany({ where: key });
  }
});

test("room links open the right private plan from league pages", async ({ page }) => {
  test.setTimeout(90_000);
  const check = trackPageErrors(page);
  const { teamId, user, seasonId, team } = await db.teamMember.findFirstOrThrow({
    where: { isCaptain: false, season: { isActive: true } }, include: { user: true, team: true },
  });
  const match = await db.match.findFirstOrThrow({ where: { homeTeamId: teamId, seasonId } });
  // The team page holds it twice, in its toolbar and behind a phone's More;
  // only one shows at a time.
  const link = page.locator('#main [data-room-link="' + teamId + '"]').filter({ visible: true });
  const room = "/teams/" + teamId + "/room";
  const scrim = await db.scrim.create({
    data: { seasonId, hostTeamId: teamId, createdById: team.captainId,
      scheduledAt: new Date(Date.now() + 72 * 3600_000), opponentTeamId: match.awayTeamId, status: "SCHEDULED" },
  });
  try {
    await page.goto("/teams/" + teamId);
    await expect(link).toHaveCount(0);
    await page.goto("/api/auth/dev?" + new URLSearchParams({
      steamId: user.steamId, name: user.name, redirect: "/me",
    }));
    await expect(link).toHaveAttribute("href", room);
    await page.goto("/teams/" + teamId);
    await expect(link).toHaveAttribute("href", room);
    for (const [path, plan] of [["/matches/" + match.id, "match-" + match.id], ["/scrims/" + scrim.id, "scrim-" + scrim.id]]) {
      await page.goto(path);
      await expect(link).toHaveAttribute("href", room + "?plan=" + plan);
      await expect(page.locator('#main [data-room-link="' + match.awayTeamId + '"]')).toHaveCount(0);
      await link.click();
      await expect(page.locator("[data-room-open]")).toHaveAttribute("data-room-open", plan);
    }
    check();
  } finally {
    await db.scrim.delete({ where: { id: scrim.id } });
  }
});
