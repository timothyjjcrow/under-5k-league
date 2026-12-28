import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { expectNoHorizontalOverflow, trackPageErrors, untilHydrated } from "./helpers";

test("career scopes link to real games and post the selected season's downloadable PNG", async ({
  page, request, browser, baseURL,
}) => {
  test.setTimeout(90_000);
  const check = trackPageErrors(page);
  await page.goto("/leaders");
  await page.locator('#main a[href^="/players/"]:not([href*="compare"])').first().click();
  const entry = page.getByRole("navigation", { name: "Player pages" }).getByRole("link", { name: "Career" });
  await untilHydrated(page, entry);
  const path = (await entry.getAttribute("href"))!;
  await entry.click();
  const main = page.locator("#main");
  const preview = main.locator("[data-career-preview]");
  await expect(main.locator('[data-career-view="all"]')).toBeVisible();
  await expect(preview).toHaveAttribute("src", path + "/card");
  await expect(main.locator("[data-career-best]").first()).toBeVisible();
  await expect(main.locator("[data-career-best] [data-career-context]").first()).toContainText(/Week|Playoffs|Grand final|Tiebreaker/);
  await expect(main.locator("[data-career-standout]")).toHaveAttribute("href", /^\/matches\/[^#]+#game-.+$/);
  const kda = main.locator('[data-career-metric="kda"]');
  await untilHydrated(page, kda);
  await kda.click();
  await expect(kda).toHaveAttribute("aria-pressed", "true");
  const seasonLink = main.locator("[data-career-season]").first();
  const id = (await seasonLink.getAttribute("data-career-season"))!;
  await seasonLink.click();
  const scope = "?season=" + id;
  await expect(main.locator('[data-career-view="' + id + '"]')).toBeVisible();
  const player = path.replace(/\/career$/, "");
  const tabs = main.getByRole("navigation", { name: "Player pages" });
  await expect(tabs.getByRole("link", { name: "Overview" })).toHaveAttribute("href", player + scope);
  await expect(main.getByRole("link", { name: /Game history/ })).toHaveAttribute("href", player + "/games" + scope);
  await expect(tabs.getByRole("link", { name: "Rivals" })).toHaveAttribute("href", player + "/rivals" + scope);
  await expect(main.locator("[data-wrapped-entry]")).toHaveAttribute("href", player + "/wrapped" + scope);
  await expect(preview).toHaveAttribute("src", path + "/card" + scope);
  await expect.poll(() => preview.evaluate(el => (el as HTMLImageElement).naturalWidth), { timeout: 20_000 }).toBe(1200);
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
  const file = page.waitForEvent("download");
  await main.locator("[data-career-download]").click();
  const download = await file;
  expect(download.suggestedFilename()).toMatch(/season\.png$/);
  const png = await readFile(await download.path());
  expect(png.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  await main.locator("[data-career-copy]").click();
  await expect(main.locator("[data-career-copy]")).toContainText("Copied for Discord");
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  const shared = copied.split("\n").at(-1)!;
  expect(shared).toBe(page.url());
  // A Discord link preview reads the original HTML without running scripts.
  // Request the exact URL copied by the player and check its head in isolation.
  const unfurl = await request.get(shared, { headers: { "User-Agent": "Discordbot/2.0" }, maxRedirects: 0 });
  expect(unfurl.status()).toBe(200);
  const images = await page.evaluate(html => {
    const doc = new DOMParser().parseFromString(html, "text/html");
    return [...doc.head.querySelectorAll<HTMLMetaElement>('meta[property="og:image"]')].map(tag => tag.content);
  }, await unfurl.text());
  expect(images).toHaveLength(1);
  const image = new URL(images[0]);
  expect(image.pathname + image.search).toBe(path + "/card" + scope);
  // During a client transition Next can retain the layout's branding tag.
  // Require exactly one player card and reject any stale season's card.
  const cards = page.locator('meta[property="og:image"][content*="/career/card"]');
  await expect(cards).toHaveCount(1);
  await expect(cards).toHaveAttribute("content", images[0]);
  const friend = await browser.newPage({ baseURL, viewport: { width: 320, height: 780 } });
  try {
    const friendCheck = trackPageErrors(friend);
    // A recipient starts with a new document. Require just the same image
    // that the Discord crawler received, including its full season query.
    await friend.goto(shared);
    const previewTags = friend.locator('meta[property="og:image"]');
    await expect(previewTags).toHaveCount(1);
    await expect(previewTags).toHaveAttribute("content", images[0]);
    await expect(friend.locator('[data-career-view="' + id + '"]')).toBeVisible();
    await expectNoHorizontalOverflow(friend, "season player card");
    const friendTabs = friend.getByRole("navigation", { name: "Player pages" });
    await friendTabs.getByRole("link", { name: "Overview" }).click();
    const shortcuts = friend.getByRole("navigation", { name: "Player stats and stories" });
    await expect(friendTabs.getByRole("link", { name: "Career" })).toHaveAttribute("href", path + scope);
    await expect(friendTabs.getByRole("link", { name: "Rivals" })).toHaveAttribute("href", player + "/rivals" + scope);
    await expect(shortcuts.getByText("Wrapped")).toHaveAttribute("href", player + "/wrapped" + scope);
    await expectNoHorizontalOverflow(friend, "guest profile with a season selected");
    await friendTabs.getByRole("link", { name: "Career" }).click();
    await expect(friend.locator('[data-career-view="' + id + '"]')).toBeVisible();
    await friend.locator("[data-career-all]").click();
    await expect(friend.locator('[data-career-view="all"]')).toBeVisible();
    await expectNoHorizontalOverflow(friend, "career and timeline");
    friendCheck();
  } finally { await friend.close(); }
  const best = main.locator('[data-career-best="kills"]');
  const original = (await best.getAttribute("href"))!;
  expect(original).toMatch(/^\/matches\/[^/]+#game-.+/);
  await best.click();
  await expect(page.locator("#" + original.split("#")[1])).toBeVisible();
  for (const suffix of ["?season=missing", scope + "&season=" + id]) {
    expect((await request.get(path + "/card" + suffix)).status()).toBe(404);
  }
  check();
});
