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
  for (const path of ["/simulator", "/rooting"]) expect(robots).toContain("Disallow: " + path + "?");
  // An old guide link costs a crawler one redirect, never a page.
  const old = await request.get("/rooting?team=example", { headers: bot, maxRedirects: 0 });
  expect(old.status()).toBe(308);
  expect(old.headers()["location"]).toContain("/simulator?team=example");
  for (const path of ["/simulator"]) {
    const base = await request.get(path, { headers: bot });
    expect(base.status()).toBe(200);
    const html = await base.text();
    expect(html).toMatch(/<link rel="canonical" /);
    const scenarios = html.match(/<a\b[^>]*href="\/simulator\?[^>]*>/g) ?? [];
    expect(scenarios.length).toBeGreaterThan(0);
    for (const link of scenarios) expect(link).toContain('rel="nofollow"');
    for (const [query, headers] of [
      ["?season=example", bot],
      ["?team=example", meta],
      ["?via=share&p=stale.000", bot],
      ["?b=example", { "user-agent": "META-EXTERNALAGENT/1.1" }],
    ] as const) {
      const res = await request.get(path + query, { headers, maxRedirects: 0 });
      expect(res.status()).toBe(204);
      expect((await res.body()).length).toBe(0);
      expect(res.headers()["cache-control"]).toContain("no-store");
      expect(res.headers()["vary"].toLowerCase()).toContain("user-agent");
      expect(res.headers()["x-robots-tag"]).toContain("nofollow");
    }
  }

  const shared = "/simulator?via=share&p=stale.000";
  for (const ua of ["Discordbot/2.0", "ChatGPT-User/1.0", "meta-externalfetcher/1.1", "NotGPTBot/1.0"]) {
    const res = await request.get(shared, { headers: { "user-agent": ua } });
    expect(res.status()).toBe(200);
    expect(await res.text()).toContain("Some picks no longer fit");
  }
  const flight = await request.get(shared, { headers: { ...bot, rsc: "1" } });
  expect(flight.status()).toBe(200);
  expect(flight.headers()["content-type"]).toContain("text/x-component");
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
  const entry = page.locator('#main a[href="/simulator"]').first();
  await untilHydrated(page, entry);
  await entry.click();
  const main = page.locator("#main");
  await expect(main.getByRole("heading", { level: 1, name: "Playoff race" })).toBeVisible();
  await main.locator(`[data-sim-team="${live.homeTeamId}"] a`).click();
  await expect(main.locator(`[data-sim-focus="${live.homeTeamId}"]`)).toBeVisible();
  const row = (id: string) => main.locator(`[data-sim-match="${id}"]`);
  const active = row(live.id);
  await expect(active.locator('[data-sim-result="0-2"]')).toHaveCount(0);
  await expect(row(before.find((m) => m.status === "COMPLETED")!.id)).toHaveCount(0);
  const filters = main.getByRole("group", { name: "Filter remaining series" });
  await expect(active.locator("[data-sim-result]").first()).toHaveAttribute("rel", "nofollow");
  await filters.getByText("Focus team").click();
  await expect(main.locator("[data-sim-match]:visible")).toHaveCount(
    before.filter(m => m.status !== "COMPLETED" && [m.homeTeamId, m.awayTeamId].includes(live.homeTeamId)).length);
  await filters.getByText("All").click();
  const points = main.locator(`[data-sim-team="${live.homeTeamId}"] [data-sim-points]`);
  const original = Number(await points.getAttribute("data-sim-points"));
  // Delay one response. A second click must never submit the stale link
  // from the previous board while the first score is being calculated.
  let release!: () => void;
  const pending = new Promise<void>((resolve) => { release = resolve; });
  await page.route(/\/simulator\?.*?[?&]p=/, async (route) => {
    await pending;
    await route.continue();
  }, { times: 1 });
  await active.locator('[data-sim-result="1-1"]').click();
  try {
    await expect(main.locator("[data-sim-navigation]")).toHaveAttribute("aria-busy", "true");
    await expect(main.locator('[data-sim-result="2-0"]').first()).toHaveCSS("pointer-events", "none");
  } finally { release(); }
  await expect(points).toHaveAttribute("data-sim-points", String(original + 1));
  await filters.getByText("Unpicked").click();
  await expect(active).toBeHidden();
  await filters.getByText("All").click();
  await expect(active).toBeVisible();
  const compare = main.locator("[data-compare-scenarios]");
  await compare.locator("summary").click();
  await compare.getByRole("button", { name: "Save scenario" }).click();
  const saved = page.url();
  await expect(compare).toContainText("When saved · 1 pick");
  await main.getByRole("link", { name: "Win out", exact: true }).click();
  await expect(points).toHaveAttribute("data-sim-points", String(original + 3));
  await expect(compare.getByRole("link", { name: "Restore picks" })).toBeVisible();
  await page.reload();
  await untilHydrated(page, compare);
  await compare.locator("summary").click();
  await compare.getByRole("link", { name: "Restore picks" }).click();
  await expect(page).toHaveURL(saved);
  await expect(points).toHaveAttribute("data-sim-points", String(original + 1));
  await compare.getByRole("button", { name: "Clear saved scenario" }).click();
  await expect(compare.getByRole("button", { name: "Save scenario" })).toBeVisible();
  await main.getByRole("link", { name: "Win out", exact: true }).click();
  await expect(points).toHaveAttribute("data-sim-points", String(original + 3));
  for (const match of before.filter((m) => m.status === "SCHEDULED")) {
    const score = row(match.id).locator('[data-sim-result="2-0"]');
    await score.click();
    await expect(score).toHaveAttribute("aria-current", "true");
  }
  const slots = main.locator("[data-sim-slot]");
  await expect(slots).toHaveCount(3);
  for (const i of [0, 1, 2]) {
    const score = slots.nth(i).locator("[data-sim-score]").first();
    await score.click();
    await expect(score).toHaveAttribute("aria-current", "true");
  }
  const champion = main.locator("[data-sim-champion]");
  await expect(champion).toBeVisible();
  await expect(main.locator('[data-sim-count="6"]')).toBeVisible();
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await main.getByRole("button", { name: "Copy for Discord" }).click();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain("**Playoff scenario**");
  const link = copied.split("\n").at(-1)!;
  expect(link).toBe(page.url());
  expect(copied.length).toBeLessThan(2000);
  const crawler = await request.get(link, { headers: { "user-agent": "meta-externalagent/1.1" } });
  expect(await crawler.text()).not.toContain("data-sim-result");
  const preview = await request.get(link, { headers: { "user-agent": "Discordbot/2.0" } });
  const html = await preview.text();
  expect(html).toContain("data-sim-result");
  expect(html).toContain('property="og:title"');
  const robots = await request.get("/robots.txt");
  expect(await robots.text()).toContain("Disallow: /simulator?");
  const friend = await browser.newPage({ baseURL, viewport: { width: 375, height: 812 } });
  const friendCheck = trackPageErrors(friend);
  try {
    await friend.goto(link);
    await expect(friend.locator("[data-sim-champion]")).toHaveAttribute("data-sim-champion",
      (await champion.getAttribute("data-sim-champion"))!);
    await expectNoHorizontalOverflow(friend, "mobile projected playoff bracket");
    await friend.setViewportSize({ width: 320, height: 720 });
    const picker = friend.getByRole("navigation", { name: "Focus team" });
    const teamCount = await picker.getByRole("link").count();
    const expand = picker.getByRole("button", { name: "Show all " + teamCount + " teams" });
    await expand.click();
    await expect(picker.getByRole("button")).toHaveAttribute("aria-expanded", "true");
    await expect(friend).toHaveURL(link);
    await expectNoHorizontalOverflow(friend, "narrow projected playoff bracket");
    await picker.getByRole("button", { name: "Collapse team list" }).click();
    await expect(expand).toHaveAttribute("aria-expanded", "false");
    await slots.first().locator("[data-sim-score]").last().click();
    await expect(champion).toHaveCount(0);
    await main.getByRole("link", { name: "Reset picks" }).click();
    await expect(main.locator('[data-sim-count="0"]')).toBeVisible();
    await expect(points).toHaveAttribute("data-sim-points", String(original));
    await friend.goto("/simulator?p=stale.000");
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
