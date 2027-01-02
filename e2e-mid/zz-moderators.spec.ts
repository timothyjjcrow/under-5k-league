import { expect, test } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { MID_DB_URL } from "../playwright.midseason.config";
import { MOD_TABS } from "../src/lib/mod-tabs";
import { expectNoHorizontalOverflow, trackPageErrors, untilHydrated } from "./helpers";

// An admin picks a moderator, who works from /mod and nowhere else. Every
// person here is this file's own and is deleted afterwards.
const db = new PrismaClient({ datasources: { db: { url: MID_DB_URL } } });
const BOSS = "76561190000994611";
const MOD = "76561190000994612";
const ROGUE = "76561190000994613";
const login = (name: string, steamId: string, to: string, admin = false) =>
  `/api/auth/dev?name=${name}&steamId=${steamId}${admin ? "&admin=1" : ""}&redirect=${to}`;

test.beforeAll(async () => {
  const season = await db.season.findFirstOrThrow({ where: { isActive: true } });
  await db.user.create({ data: { steamId: MOD, name: "ModHelper" } });
  await db.user.create({
    data: {
      steamId: ROGUE, name: "RoguePlayer",
      registrations: { create: { seasonId: season.id, type: "STANDIN", mmr: 3000 } },
    },
  });
});
test.afterAll(async () => {
  const mine = await db.user.findMany({
    where: { steamId: { in: [BOSS, MOD, ROGUE] } },
    select: { id: true },
  });
  const ids = mine.map((u) => u.id);
  await db.adminAction.deleteMany({ where: { actorId: { in: ids } } });
  await db.user.deleteMany({ where: { id: { in: ids } } });
  await db.$disconnect();
});

test("an admin adds a moderator, who bans from /mod, and removing them closes it", async ({ page, browser }) => {
  test.setTimeout(180_000);
  const noErrors = trackPageErrors(page);
  await page.goto(login("ModBoss", BOSS, "/admin/people?mod=ModHelper", true));
  const card = page.locator("#adm-moderators");
  const add = card.getByRole("button", { name: "Make moderator" });
  await untilHydrated(page, add);
  page.on("dialog", (dialog) => void dialog.accept());
  await add.click();
  await expect(card).toContainText("Moderators (1)");

  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const mod = await context.newPage();
  const modErrors = trackPageErrors(mod);
  mod.on("dialog", (dialog) => void dialog.accept());
  await mod.goto(login("ModHelper", MOD, "/mod"));
  await expect(mod.getByRole("heading", { level: 1, name: "Moderator" })).toBeVisible();
  for (const tab of MOD_TABS) {
    await mod.goto(tab.path);
    await expect(
      mod.getByRole("navigation", { name: "Moderator sections" }).getByRole("link", { name: tab.label }),
    ).toHaveAttribute("aria-current", "page");
    await expectNoHorizontalOverflow(mod, tab.path);
  }
  // The admin pages stay shut, and nothing of theirs leaks into the shared cards.
  await mod.goto("/admin/people");
  await expect(mod.locator("#adm-signups")).toHaveCount(0);
  await mod.goto("/mod/people");
  await expect(mod.getByText(/team withdrawal|Withdraw team/i)).toHaveCount(0);

  await mod.goto("/mod/players?q=RoguePlayer");
  const fold = mod.locator("[data-league-ban-editor]");
  await expect(fold).toHaveCount(1);
  await untilHydrated(mod, fold.locator("summary"));
  await fold.locator("summary").click();
  await fold.getByLabel("League ban reason for RoguePlayer").fill("Abusing teammates");
  await fold.getByRole("button", { name: "Ban from the league" }).click();
  await expect(mod.locator("[data-league-ban]")).toContainText("Abusing teammates");
  await expectNoHorizontalOverflow(mod, "a running league ban");
  const reg = await db.registration.findFirstOrThrow({ where: { user: { steamId: ROGUE } } });
  expect(reg.status).toBe("WITHDRAWN");
  await mod.goto("/mod/log");
  await expect(mod.locator("#main")).toContainText("Banned RoguePlayer from the league");

  // The banned player reads why on their own page, and has no form.
  const rogue = await (await browser.newContext()).newPage();
  const rogueErrors = trackPageErrors(rogue);
  await rogue.goto(login("RoguePlayer", ROGUE, "/me"));
  await expect(rogue.getByText(/banned from the league.*Abusing teammates/)).toBeVisible();
  await rogue.goto("/mod");
  await expect(rogue.getByRole("heading", { level: 1 })).toHaveText("Moderators only");

  await page.goto("/admin/people?mod=nobody-by-this-name");
  const remove = card.getByRole("button", { name: "Remove" });
  await untilHydrated(page, remove);
  await remove.click();
  await expect(card).toContainText("Moderators (0)");
  await mod.goto("/mod");
  await expect(mod.getByRole("heading", { level: 1 })).toHaveText("Moderators only");

  noErrors();
  modErrors();
  rogueErrors();
});
