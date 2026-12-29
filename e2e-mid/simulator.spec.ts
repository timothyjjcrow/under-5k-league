import { PrismaClient } from "@prisma/client";
import { test, expect } from "@playwright/test";
import { MID_DB_URL } from "../playwright.midseason.config";
import { expectNoHorizontalOverflow, trackPageErrors, untilHydrated } from "./helpers";

const db = new PrismaClient({ datasources: { db: { url: MID_DB_URL } } });
test.afterAll(async () => { await db.$disconnect(); });

test("crawlers skip queued score permutations while shared scenarios still work", async ({ request }) => {
  test.setTimeout(90_000);
  const bot = { "user-agent": "Mozilla/5.0 (compatible; GPTBot/1.2; +https://example.org)" };
  const meta = { "user-agent": "meta-externalagent/1.1" };
  const robots = await (await request.get("/robots.txt")).text();
  for (const path of ["/schedule?whatif=", "/simulator?", "/rooting?"]) expect(robots).toContain("Disallow: " + path);
  // An old guide link costs a crawler one redirect, never a page.
  const old = await request.get("/rooting?team=example", { headers: bot, maxRedirects: 0 });
  expect(old.status()).toBe(308);
  expect(old.headers()["location"]).toContain("/simulator?team=example");
  for (const [query, headers] of [
    ["?season=example", bot],
    ["?team=example", meta],
    ["?via=share&p=stale.000", bot],
    ["?b=example", { "user-agent": "META-EXTERNALAGENT/1.1" }],
  ] as const) {
    const res = await request.get("/simulator" + query, { headers, maxRedirects: 0 });
    expect(res.status()).toBe(204);
    expect((await res.body()).length).toBe(0);
    expect(res.headers()["cache-control"]).toContain("no-store");
    expect(res.headers()["vary"].toLowerCase()).toContain("user-agent");
    expect(res.headers()["x-robots-tag"]).toContain("nofollow");
  }
  // Everyone else's old link opens Schedule with its team and picks.
  for (const ua of ["Discordbot/2.0", "ChatGPT-User/1.0", "meta-externalfetcher/1.1", "NotGPTBot/1.0"]) {
    const res = await request.get("/simulator?team=abc&p=stale.000&b=12.ab", { headers: { "user-agent": ua }, maxRedirects: 0 });
    expect(res.status()).toBe(307);
    expect(res.headers()["location"]).toBe("/schedule?whatif=abc&p=stale.000&b=12.ab");
  }
  const archived = await request.get("/simulator?season=missing", { maxRedirects: 0 });
  expect(archived.headers()["location"]).toBe("/seasons");
  // The page a crawler does read holds no scenario links and no projection.
  const html = await (await request.get("/schedule?whatif=1&p=stale.000", { headers: bot })).text();
  expect(html).not.toMatch(/data-sim-|href="[^"]*[?&]p=/);
  expect((await request.get("/schedule?team=example", { headers: meta })).status()).toBe(200);
});

test("hypothetical scores and bracket survive a Discord link and never change the league", async ({ page, browser, baseURL, request }) => {
  test.setTimeout(90_000);
  page.setDefaultTimeout(12_000);
  const check = trackPageErrors(page);
  const season = await db.season.findFirstOrThrow({ where: { isActive: true } });
  const snapshot = () => db.match.findMany({ where: { seasonId: season.id }, orderBy: { id: "asc" },
    select: { id: true, homeTeamId: true, awayTeamId: true, status: true, homeScore: true, awayScore: true, winnerTeamId: true } });
  const before = await snapshot();
  const live = before.find((m) => m.status === "LIVE")!;
  await page.goto("/schedule");
  const main = page.locator("#main");
  const views = main.getByRole("tablist", { name: "Schedule views" });
  const openView = (name: string) => views.getByRole("tab", { name, exact: true }).click();
  await untilHydrated(page, views);
  await openView("Table");
  await main.locator("[data-what-if]:visible").click();
  await expect(main.getByRole("heading", { name: "What if?" })).toBeVisible();
  await expect(main.locator("#standings-table")).toBeHidden();
  await main.locator(`[data-sim-team="${live.homeTeamId}"] button`).click();
  await expect(main.locator(`[data-sim-focus="${live.homeTeamId}"]`)).toBeVisible();
  const row = (id: string) => main.locator(`[data-sim-match="${id}"]`);
  const active = row(live.id);
  await expect(active.locator('[data-sim-result="0-2"]')).toHaveCount(0);
  await expect(row(before.find((m) => m.status === "COMPLETED")!.id)).toHaveCount(0);
  const filters = main.getByRole("group", { name: "Filter remaining series" });
  await filters.getByText("Followed team").click();
  await expect(main.locator("[data-sim-match]:visible")).toHaveCount(
    before.filter(m => m.status !== "COMPLETED" && [m.homeTeamId, m.awayTeamId].includes(live.homeTeamId)).length);
  await filters.getByText("All").click();
  const points = main.locator(`[data-sim-team="${live.homeTeamId}"] [data-sim-points]`);
  const original = Number(await points.getAttribute("data-sim-points"));
  // A pick is worked out here, without asking the server for anything.
  const asked: string[] = [];
  const watch = (request: import("@playwright/test").Request) => {
    if (/[?&]p=/.test(request.url())) asked.push(request.url());
  };
  page.on("request", watch);
  await active.locator('[data-sim-result="1-1"]').click();
  await expect(points).toHaveAttribute("data-sim-points", String(original + 1));
  await expect(page).toHaveURL(/whatif=[^&]+&p=/);
  expect(asked).toEqual([]);
  page.off("request", watch);
  await filters.getByText("Unpicked").click();
  await expect(active).toBeHidden();
  await filters.getByText("All").click();
  await expect(active).toBeVisible();
  const compare = main.locator("[data-compare-scenarios]");
  await compare.locator("summary").click();
  await compare.getByRole("button", { name: "Save scenario" }).click();
  const saved = page.url();
  await expect(compare).toContainText("When saved · 1 pick");
  await main.getByRole("button", { name: "Win out", exact: true }).click();
  await expect(points).toHaveAttribute("data-sim-points", String(original + 3));
  await expect(compare.getByRole("button", { name: "Restore picks" })).toBeVisible();
  await page.reload();
  await untilHydrated(page, compare);
  await compare.locator("summary").click();
  await compare.getByRole("button", { name: "Restore picks" }).click();
  await expect(page).toHaveURL(saved);
  await expect(points).toHaveAttribute("data-sim-points", String(original + 1));
  await compare.getByRole("button", { name: "Clear saved scenario" }).click();
  await expect(compare.getByRole("button", { name: "Save scenario" })).toBeVisible();
  await main.getByRole("button", { name: "Win out", exact: true }).click();
  await expect(points).toHaveAttribute("data-sim-points", String(original + 3));
  for (const match of before.filter((m) => m.status === "SCHEDULED")) {
    const score = row(match.id).locator('[data-sim-result="2-0"]');
    await score.click();
    await expect(score).toHaveAttribute("aria-pressed", "true");
  }
  await main.getByRole("button", { name: "See the bracket with these scores" }).click();
  await expect(views.getByRole("tab", { name: "Bracket" })).toHaveAttribute("aria-selected", "true");
  const slots = main.locator("[data-sim-slot]");
  await expect(slots).toHaveCount(3);
  for (const i of [0, 1, 2]) {
    const score = slots.nth(i).locator("[data-sim-score]").first();
    await score.click();
    await expect(score).toHaveAttribute("aria-pressed", "true");
  }
  const champion = main.locator("[data-sim-champion]");
  await expect(champion).toBeVisible();
  await expect(main.locator('[data-sim-count="6"]')).toBeVisible();
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await main.getByRole("button", { name: "Copy for Discord" }).click();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain("**Playoff scenario**");
  const link = copied.split("\n").at(-1)!;
  expect(link).toBe(page.url().split("#")[0] + "#sim-bracket");
  expect(copied.length).toBeLessThan(2000);
  const preview = await request.get(link.split("#")[0], { headers: { "user-agent": "Discordbot/2.0" } });
  expect(await preview.text()).toContain('property="og:title"');
  const friend = await browser.newPage({ baseURL, viewport: { width: 375, height: 812 } });
  const friendCheck = trackPageErrors(friend);
  try {
    await friend.goto(link);
    await expect(friend.locator("[data-sim-champion]")).toHaveAttribute("data-sim-champion",
      (await champion.getAttribute("data-sim-champion"))!);
    await expectNoHorizontalOverflow(friend, "mobile projected playoff bracket");
    await friend.setViewportSize({ width: 320, height: 720 });
    await expect(friend.getByRole("combobox", { name: "Follow a team" })).toHaveValue(live.homeTeamId);
    await expectNoHorizontalOverflow(friend, "narrow projected playoff bracket");
    await slots.first().locator("[data-sim-score]").last().click();
    await expect(champion).toHaveCount(0);
    await main.getByRole("button", { name: "Reset picks" }).click();
    await expect(main.locator('[data-sim-count="0"]')).toBeVisible();
    await openView("Table");
    await expect(points).toHaveAttribute("data-sim-points", String(original));
    await main.getByRole("button", { name: "Back to the real table" }).click();
    await expect(main.locator("#standings-table")).toBeVisible();
    await expect(page).not.toHaveURL(/whatif=/);
    await friend.goto("/simulator?p=stale.000#sim-bracket");
    await expect(friend).toHaveURL(/\/schedule\?whatif=1&p=stale\.000#sim-bracket$/);
    await expect(friend.locator("#main")).toContainText("Some picks no longer fit");
    // On a phone the rounds nobody has reached wait behind one button.
    const rounds = friend.locator("[data-sim-slot]:visible");
    await expect(rounds).toHaveCount(2);
    const later = friend.getByRole("button", { name: "Show 1 round waiting for teams" });
    await untilHydrated(friend, later);
    await later.click();
    await expect(rounds).toHaveCount(3);
    await friend.setViewportSize({ width: 1280, height: 800 });
    await expect(friend.getByRole("button", { name: /waiting for teams$/ })).toBeHidden();
    await expect(rounds).toHaveCount(3);
    expect(await snapshot()).toEqual(before);
    check();
    friendCheck();
  } finally { await friend.close(); }
});
