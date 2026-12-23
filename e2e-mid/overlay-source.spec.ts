import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";
import { MID_DB_URL } from "../playwright.midseason.config";
import { expectNoHorizontalOverflow, trackPageErrors, untilHydrated } from "./helpers";

const db = new PrismaClient({ datasources: { db: { url: MID_DB_URL } } });
test.afterAll(async () => { await db.$disconnect(); });

test("one private OBS source follows a caster’s selections, delay, stop and replacement", async ({
  page, browser, request, baseURL,
}) => {
  test.slow();
  expect(MID_DB_URL).toBe(`file:${path.resolve(__dirname, "../prisma/e2e-fixture.db")}`);
  expect((await db.setting.findUnique({ where: { key: "liveWebhookUrl" } }))?.value).toBeFalsy();
  const steamId = "76561190000991003";
  const player = await db.user.findUniqueOrThrow({ where: { steamId } });
  const first = await db.match.findFirstOrThrow({
    where: { season: { isActive: true }, status: "LIVE" },
    include: { homeTeam: true, awayTeam: true },
  });
  const second = await db.match.findFirstOrThrow({
    where: { seasonId: first.seasonId, status: "SCHEDULED" },
    include: { homeTeam: true, awayTeam: true },
    orderBy: { id: "asc" },
  });
  const obs = await browser.newPage({ baseURL, viewport: { width: 1620, height: 650 } });
  const checkCaster = trackPageErrors(page);
  const checkObs = trackPageErrors(obs);
  const login = "overlay_fixture";
  // Deliberately offline. The private source works during setup without
  // listing a stream publicly or announcing a caster to Discord.
  const [channel] = await db.$transaction([
    db.streamChannel.create({
      data: { userId: player.id, login, displayName: login, twitchUserId: "765412304", announce: false },
    }),
    db.match.update({ where: { id: second.id }, data: { scheduledAt: new Date(Date.now() + 20 * 60_000) } }),
  ]);
  try {
    expect((await request.post("/api/test/cache")).ok()).toBe(true);
    await page.goto("/api/auth/dev?" + new URLSearchParams({
      name: player.name, steamId, redirect: "/watch/studio#studio-obs",
    }));
    const settings = page.locator("#studio-obs");
    const preview = settings.getByRole("link", { name: "Preview" });
    const delay = settings.getByRole("spinbutton", { name: "Delay in seconds" });
    const openSettings = async () => {
      const summary = settings.locator(":scope > summary");
      await untilHydrated(page, summary);
      if (!(await settings.evaluate((el) => (el as HTMLDetailsElement).open))) await summary.click();
      await expect(preview).toBeVisible();
    };
    await openSettings();
    const original = new URL((await preview.getAttribute("href"))!, page.url());
    expect(original.pathname).toBe("/overlay/channel");
    expect(original.searchParams.get("preview")).toBe("1");
    const token = original.hash.slice(1);
    expect(token.length).toBeGreaterThan(40);
    const layouts = settings.getByRole("combobox", { name: "Layout" });
    await layouts.selectOption("players");
    await expect(preview).toHaveAttribute("href", /[?&]widget=players&/);
    await layouts.selectOption("both");
    // Sandbox clipboard access so the browser test never overwrites the
    // developer's clipboard, even in headed mode.
    await page.evaluate(() => {
      let contents = "";
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: async (value: string) => { contents = value; },
          readText: async () => contents,
        },
      });
    });
    await settings.getByRole("button", { name: "Copy OBS link" }).click();
    await expect(settings.getByText("OBS link copied.")).toBeVisible();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    const sourceUrl = new URL(copied);
    expect(sourceUrl.pathname + sourceUrl.search).toBe("/overlay/channel");
    expect(sourceUrl.origin).toBe(new URL(page.url()).origin);
    expect(sourceUrl.hash === original.hash).toBe(true);
    await page.setViewportSize({ width: 375, height: 800 });
    await settings.getByText("Customize overlay").click();
    const side = settings.getByRole("combobox", { name: "Players to show" });
    await side.selectOption("away");
    await settings.getByRole("combobox", { name: "Time per player" }).selectOption("15");
    await settings.getByRole("checkbox", { name: "Show matchup ticker" }).uncheck();
    await expect(settings.getByText("OBS link copied.")).toHaveCount(0);
    await settings.getByRole("button", { name: "Copy OBS link" }).click();
    await expect(settings.getByText("OBS link copied.")).toBeVisible();
    const custom = new URL(await page.evaluate(() => navigator.clipboard.readText()));
    expect(custom.search).toBe("?side=away&seconds=15&notes=0");
    expect(custom.hash === original.hash).toBe(true);
    await layouts.selectOption("matchup");
    await expect(side).toHaveCount(0);
    const barPreview = new URL((await preview.getAttribute("href"))!, page.url());
    expect(barPreview.search).toBe("?widget=matchup&notes=0&preview=1");
    expect(barPreview.hash === original.hash).toBe(true);
    await page.evaluate(() => Object.defineProperty(navigator, "clipboard", { value: undefined }));
    await settings.getByRole("button", { name: "Copy OBS link" }).click();
    const manual = settings.getByLabel("Select and copy your private link");
    await expect(manual).toBeHidden();
    await settings.getByText("Clipboard blocked. Reveal private link").click();
    await expect(manual).toBeVisible();
    await layouts.selectOption("both");
    await expect(manual).toHaveCount(0);
    await expectNoHorizontalOverflow(page, "Private OBS source settings");
    await delay.fill("3");
    await settings.getByRole("button", { name: "Save delay" }).click();
    const source = (value: string) => request.get("/api/overlay-source", {
      headers: { Authorization: `Bearer ${value}` },
    });
    expect((await request.get("/api/overlay-source")).status()).toBe(404);
    await expect.poll(async () => (await source(token)).json()).toEqual({ matchId: null, delaySeconds: 3 });
    await page.reload();
    await openSettings();
    await expect(delay).toHaveValue("3");
    expect(new URL((await preview.getAttribute("href"))!, page.url()).hash === original.hash).toBe(true);

    await expect(layouts).toHaveValue("both");
    await expect(preview).toHaveAttribute("href", /[?&]side=away&seconds=15&notes=0&preview=1/);
    expect(await page.evaluate(() => localStorage.getItem("ggd2l:studio-layout"))).not.toContain(token);

    await page.goto("/watch/studio?match=" + first.id);
    const choice = (id: string, name: string) => page.locator(`[data-stream-choice="${id}"]`).getByRole("button", { name });
    const start = choice(first.id, "Share this match");
    await untilHydrated(page, start);
    await start.click();
    await expect(choice(first.id, "Stop sharing")).toBeVisible();
    const publicTv = await request.get("/watch");
    expect(publicTv.ok()).toBe(true);
    expect((await publicTv.text()).includes(login)).toBe(false);

    // OBS has no logged-in browser session. Even a cookie on this origin
    // must stay out of the private source read. Only the header authenticates.
    await obs.context().addCookies([{ url: baseURL!, name: "obs_test", value: "1" }]);
    await obs.addInitScript(() => {
      Object.assign(window, { obsstudio: { pluginVersion: "2.24.0" } });
      // Measure actual hold time in the page, excluding network and CI latency.
      const firstPaint = new MutationObserver(() => {
        if (!document.querySelector(".ov-matchup")) return;
        performance.mark("first-matchup");
        firstPaint.disconnect();
      });
      firstPaint.observe(document, { childList: true, subtree: true });
    });
    let leaked = false;
    let navigations = 0;
    obs.on("request", (req) => {
      if (req.isNavigationRequest()) navigations++;
      const url = new URL(req.url());
      if ((url.pathname + url.search).includes(token)) leaked = true;
    });
    const wake = (visible = true) => obs.evaluate((visible) => {
      window.dispatchEvent(new CustomEvent("obsSourceVisibleChanged", { detail: { visible } }));
      // Snapshot synchronously, before the source lookup can finish.
      return getComputedStyle(document.getElementById("overlay")!).visibility;
    }, visible);
    const bar = obs.getByRole("region", { name: / versus / });
    const card = obs.getByRole("article").last();
    const read = obs.waitForResponse("**/api/overlay-source");
    await obs.goto(copied);
    const response = await read;
    expect(response.status()).toBe(200);
    expect(response.headers()["cache-control"]).toContain("no-store");
    const headers = await response.request().allHeaders();
    expect(headers.authorization === `Bearer ${token}`).toBe(true);
    expect(headers.cookie).toBeUndefined();
    expect(await response.json()).toEqual({ matchId: first.id, delaySeconds: 3 });
    await expect(bar).toHaveAccessibleName(`${first.homeTeam.name} versus ${first.awayTeam.name}`, { timeout: 20_000 });
    await expect(bar.locator(".ov-score-home")).toHaveText(String(first.homeScore));
    await expect(bar.locator(".ov-team-meta")).toHaveCount(2);
    await expect(card.locator(".ov-name")).not.toBeEmpty();
    const holdMs = await obs.evaluate((id) => {
      const payload = performance.getEntriesByType("resource").find((entry) =>
        new URL(entry.name).pathname.startsWith(`/api/overlay/${id}/`));
      return performance.getEntriesByName("first-matchup")[0].startTime -
        (payload as PerformanceResourceTiming).responseEnd;
    }, first.id);
    expect(holdMs).toBeGreaterThanOrEqual(2900);
    await obs.keyboard.press("s");
    await expect(bar).toHaveAccessibleName(`${first.awayTeam.name} versus ${first.homeTeam.name}`);
    await expect(bar.locator(".ov-score-num").first()).toHaveText(String(first.awayScore));

    // Switch without touching OBS. No prior team's score or player card
    // should survive while the new feed is buffered.
    expect(await wake(false)).toBe("hidden");
    await choice(second.id, "Switch to this match").click();
    await expect(choice(second.id, "Stop sharing")).toBeVisible();
    expect(await wake()).toBe("hidden");
    await expect(bar).toHaveCount(0);
    await expect(card).toHaveCount(0);
    await expect(bar).toHaveAccessibleName(`${second.homeTeam.name} versus ${second.awayTeam.name}`);
    await expect(card.locator(".ov-name")).not.toBeEmpty();
    await choice(second.id, "Stop sharing").click();
    await expect(choice(second.id, "Share this match")).toBeVisible();
    await wake();
    await expect(bar).toHaveCount(0);
    await expect(card).toHaveCount(0);
    // The link can be invalidated even during use. Verify that the old
    // source clears and the new one is authorized for the current game.
    await start.click();
    await expect(choice(first.id, "Stop sharing")).toBeVisible();
    await wake();
    await expect(bar).toHaveAccessibleName(`${first.homeTeam.name} versus ${first.awayTeam.name}`);
    await page.goto("/watch/studio#studio-obs");
    await openSettings();
    page.once("dialog", (dialog) => dialog.accept());
    await settings.getByRole("button", { name: "Replace link" }).click();
    await expect.poll(async () => (await source(token)).status()).toBe(404);
    await wake();
    await expect(bar).toHaveCount(0);
    await expect(card).toHaveCount(0);
    await openSettings();
    const previewKey = async () => new URL((await preview.getAttribute("href"))!, page.url()).hash.slice(1);
    await expect.poll(async () => (await previewKey()) === token).toBe(false);
    expect(await (await source(await previewKey())).json()).toEqual({ matchId: first.id, delaySeconds: 3 });
    expect(navigations).toBe(1);
    expect(leaked).toBe(false);
    checkObs();
    checkCaster();
  } finally {
    await obs.close();
    await db.$transaction([
      db.streamChannel.delete({ where: { id: channel.id } }),
      db.match.update({ where: { id: second.id }, data: { scheduledAt: second.scheduledAt } }),
    ]);
    expect((await request.post("/api/test/cache")).ok()).toBe(true);
  }
});

test("pasting a preview link in OBS cannot put setup messages on stream", async ({ page }) => {
  await page.addInitScript(() => {
    Object.assign(window, { obsstudio: { pluginVersion: "2.24.0" } });
  });
  await page.goto("/overlay/channel?preview=1");
  await expect(page.locator(".ov-notice")).toHaveText("");
  await expect(page.locator(".ov-preview-hint")).toBeHidden();
});
