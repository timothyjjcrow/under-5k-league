import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";
import { MID_DB_URL } from "../playwright.midseason.config";
import { expectNoHorizontalOverflow, trackPageErrors, untilHydrated } from "./helpers";

const db = new PrismaClient({ datasources: { db: { url: MID_DB_URL } } });
test.afterAll(async () => { await db.$disconnect(); });

test("rivals browse teammates, opponents and hero picks from either perspective", async ({ page }) => {
  test.setTimeout(90_000);
  const check = trackPageErrors(page);
  const member = await db.teamMember.findFirstOrThrow({
    where: { season: { isActive: true }, isCaptain: false },
    include: { team: { include: { captain: true } } },
  });
  const { userId: me, seasonId: season, team: { captain } } = member;
  const main = page.locator("#main");
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/players/" + me);
  const entry = main.getByRole("navigation", { name: "Player pages" }).getByRole("link", { name: "Rivals" });
  await untilHydrated(page, entry);
  await expect(entry).toHaveAttribute("href", "/players/" + me + "/rivals");
  await entry.click();
  const directory = main.locator("[data-rival-directory]");
  await expect(directory).toBeVisible();
  await expect(main.locator('[data-season-captain="' + captain.id + '"]')).toHaveCount(1);
  await expect(main.locator("#enemy-heroes")).toBeVisible();
  const search = directory.locator("[data-rival-search]");
  await untilHydrated(page, search);
  await directory.locator('[data-rival-filter="with"]').click();
  // The staged captain can be on the roster without a single joint
  // appearance. Pick a real teammate from the box-score directory.
  const ally = (await directory.locator("[data-rival-peer]").first().getAttribute("data-rival-peer"))!;
  const teammate = await db.user.findUniqueOrThrow({ where: { id: ally } });
  await search.fill(teammate.name);
  await expect(directory.locator("[data-rival-peer]")).toHaveCount(1);
  await expect(directory.locator("[data-rival-peer]")).toHaveAttribute("data-rival-peer", teammate.id);
  await search.clear();
  await directory.locator('[data-rival-filter="against"]').click();
  await expect(directory.locator('[data-rival-peer="' + teammate.id + '"]')).toHaveCount(0);
  const link = directory.locator("[data-rival-peer]").first();
  const peer = (await link.getAttribute("data-rival-peer"))!;
  await link.click();
  const detail = main.locator("#meetings");
  await expect(detail).toHaveAttribute("data-rival-detail", peer);
  await expect(detail.locator("[data-rival-game]").first()).toHaveAccessibleName(/\d+\/\d+\/\d+ K\/D\/A.*\d+\/\d+\/\d+ K\/D\/A/);
  const hero = detail.locator("[data-rival-hero]").first();
  await hero.click();
  await expect(hero).toHaveAttribute("aria-pressed", "true");
  await expect(detail.getByRole("region", { name: "Game history" })).toBeFocused();
  await detail.locator("[data-rival-reset]").click();
  await expect(detail.locator("[data-rival-game]").first()).toBeVisible();
  await page.setViewportSize({ width: 320, height: 740 });
  await expectNoHorizontalOverflow(page, "shared games on a phone");
  // One season on record: the season buttons only show once a link names one.
  await expect(main.getByRole("navigation", { name: "Rivalry seasons" })).toHaveCount(0);
  const scoped = new URL(page.url());
  scoped.searchParams.set("season", season);
  await page.goto(scoped.pathname + scoped.search);
  await expect(main.getByRole("navigation", { name: "Rivalry seasons" }).locator('a[href*="season=' + season + '"]'))
    .toHaveAttribute("aria-current", "page");
  await expect(main.locator('[data-rival-scope="' + season + '"]')).toBeVisible();
  await expect(main.getByRole("navigation", { name: "Player pages" }).getByRole("link", { name: "Career" }))
    .toHaveAttribute("href", "/players/" + me + "/career?season=" + season);
  await expect(detail.locator('a[href="/players/' + peer + '?season=' + season + '"]')).toBeVisible();
  await expect(detail).toHaveAttribute("data-rival-detail", peer);
  await detail.locator("[data-rival-swap]").click();
  await expect(detail).toHaveAttribute("data-rival-detail", me);
  expect(new URL(page.url()).searchParams.get("season")).toBe(season);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await main.getByRole("button", { name: "Copy for Discord" }).click();
  await expect(main.getByRole("button", { name: "Copied for Discord" })).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied.split("\n").at(-1)).toBe(page.url().split("#")[0]);
  await detail.locator("[data-rival-compare]").click();
  const history = main.locator("[data-rival-compare-entry]");
  await expect(history).toBeVisible();
  await history.click();
  await expect(detail).toHaveAttribute("data-rival-detail", me);
  const game = detail.locator("[data-rival-game]").first();
  const id = await game.getAttribute("data-rival-game");
  await game.click();
  await expect(page.locator("#game-" + id)).toBeVisible();
  check();
});
