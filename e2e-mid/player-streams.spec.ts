import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";
import { MID_DB_URL } from "../playwright.midseason.config";
import { STREAM_RECONNECT_MS } from "../src/lib/match-stream";
import { LEAGUE_CONFIG } from "../src/lib/league-config";
import { expectNoHorizontalOverflow, trackPageErrors, untilHydrated } from "./helpers";

const db = new PrismaClient({ datasources: { db: { url: MID_DB_URL } } });
test.afterAll(async () => { await db.$disconnect(); });

test("a player can share Dota 2 on Home and TV independently of #live and match coverage", async ({
  page, browser, baseURL, request,
}) => {
  test.slow();
  expect(MID_DB_URL).toBe(`file:${path.resolve(__dirname, "../prisma/e2e-fixture.db")}`);
  expect((await db.setting.findUnique({ where: { key: "liveWebhookUrl" } }))?.value).toBeFalsy();
  const steamId = "76561190000991003";
  const player = await db.user.findUniqueOrThrow({ where: { steamId } });
  const login = "pub_streamer";
  const tvPath = `/watch?channel=${login}`;
  const homeLink = page.locator(`#streams a[href="${tvPath}"]`);
  const channel = page.locator(`[data-tv-channel="${login}"]`);
  const frame = page.locator("#main iframe");
  const checkViewer = trackPageErrors(page);
  const requests: URL[] = [];
  await page.route("https://player.twitch.tv/**", route => {
    // A blocked SDK still allows the ordinary click-to-play frame.
    if (route.request().resourceType() === "script") return route.fulfill({ contentType: "application/javascript", body: "" });
    requests.push(new URL(route.request().url()));
    return route.fulfill({ contentType: "text/html", body: "<p>Test player</p>" });
  });

  const owner = await browser.newPage({ baseURL, viewport: { width: 375, height: 800 } });
  const checkOwner = trackPageErrors(owner);
  const sharing = owner.locator("[data-player-stream-sharing]");
  const show = sharing.getByRole("button", { name: "Show on TV" });
  const hide = sharing.getByRole("button", { name: "Hide from TV" });
  const announcements = owner.getByRole("group", { name: "Post my streams in Discord’s #live" });

  // A linked, already-live player opted into Discord alerts only.
  const { id } = await db.streamChannel.create({
    data: {
      userId: player.id, login, displayName: login, twitchUserId: "765412305", announce: true,
      streams: { create: {
        twitchStreamId: "765412306", startedAt: new Date(Date.now() - 600_000),
        gameId: "29595", gameName: "Dota 2", verifiedAt: new Date(),
      } },
    },
  });
  const settings = () => db.streamChannel.findUniqueOrThrow({ where: { id } });
  try {
    expect((await request.post("/api/test/cache")).ok()).toBe(true);
    await page.goto(tvPath);
    await expect(page.locator("#main")).toContainText("No live streams");
    await expect(channel).toHaveCount(0);
    await expect(page.locator('#main a[href*="twitch.tv/"], #main iframe')).toHaveCount(0);

    await owner.goto("/api/auth/dev?" + new URLSearchParams({
      name: player.name, steamId, redirect: "/me#profile-streaming",
    }));
    const toStudio = owner.locator('#profile-streaming a[href="/watch/studio"]');
    await untilHydrated(owner, toStudio);
    await expect(sharing).toHaveCount(0);
    await toStudio.click();
    await untilHydrated(owner, show);
    await show.click();
    await expect(hide).toBeVisible();
    await expect(sharing.getByRole("link", { name: "Watch my stream" })).toHaveAttribute("href", tvPath);
    await expect(sharing.getByRole("button", { name: /Copy link/ })).toBeVisible();
    await expectNoHorizontalOverflow(owner, "Player stream settings");
    expect(await settings()).toMatchObject({ shareDota: true, announce: true, matchId: null });
    await announcements.getByRole("button", { name: "Turn off" }).click();
    await expect(announcements.getByRole("button", { name: "Turn on" })).toBeVisible();
    expect(await settings()).toMatchObject({ shareDota: true, announce: false });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");
    await expect(homeLink).toBeVisible();
    const liveBadge = page.locator("header [data-tv-live]");
    await expect(liveBadge).toHaveAttribute("href", "/watch");
    await expect(liveBadge).toHaveAttribute("data-tv-live", "1");
    await expect(liveBadge).toBeInViewport();
    await expect(homeLink.locator("[data-player-avatar]")).toHaveCSS("outline-style", "solid");
    await expectNoHorizontalOverflow(page, "Player stream on Home");
    await homeLink.click();
    await expect(page).toHaveURL(tvPath);
    await expect(page.getByRole("heading", { name: "Player streams" })).toBeVisible();
    await expect(channel).toContainText(player.name);
    await expect(channel.getByRole("link", { name: `Open @${login} on Twitch` }))
      .toHaveAttribute("href", `https://twitch.tv/${login}`);
    await expectNoHorizontalOverflow(page, "Player stream on TV");

    await page.setViewportSize({ width: 1440, height: 960 });
    const watch = channel.getByRole("button", { name: `Watch @${login}`, exact: true });
    await untilHydrated(page, watch);
    await expect(frame).toHaveCount(0);
    expect(requests).toHaveLength(0);
    await watch.click();
    await expect(frame).toBeVisible();
    await expect.poll(() => requests.map(url => url.searchParams.get("channel"))).toEqual([login]);

    // Hiding the listing should close the player's screen on a returning
    // viewer's tab, without stopping Twitch or changing the Discord opt-in.
    await announcements.getByRole("button", { name: "Turn on" }).click();
    await expect(announcements.getByRole("button", { name: "Turn off" })).toBeVisible();
    await hide.click();
    await expect(show).toBeVisible();
    expect(await settings()).toMatchObject({ shareDota: false, announce: true, matchId: null });
    expect(await db.liveStream.count({ where: { channelId: id, endedAt: null } })).toBe(1);
    await page.bringToFront();
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(channel).toHaveCount(0, { timeout: 20_000 });
    await expect(liveBadge).toHaveCount(0);
    await expect(frame).toHaveCount(0);
    await expect(page.locator("#main")).toContainText("No live streams");
    checkOwner();
    checkViewer();
  } finally {
    await owner.close();
    await db.streamChannel.delete({ where: { id } });
    expect((await request.post("/api/test/cache")).ok()).toBe(true);
  }
});

test("the TV badge and player expire together while Twitch checks are paused", async ({ page, request }) => {
  test.slow();
  expect(MID_DB_URL).toBe(`file:${path.resolve(__dirname, "../prisma/e2e-fixture.db")}`);
  const player = await db.user.findUniqueOrThrow({ where: { steamId: "76561190000991003" } });
  const login = "paused_streamer";
  const twitchStreamId = "765412308";
  const badge = page.locator("header [data-tv-live]");
  const frame = page.locator("#main iframe");
  const guide = page.locator("[data-tv-cursor]");
  const sync = async () => (await request.get("/api/sync")).json();
  await page.route("https://player.twitch.tv/**", route => route.request().resourceType() === "script"
    ? route.fulfill({ contentType: "application/javascript", body: "" })
    : route.fulfill({ contentType: "text/html", body: "<p>Test player</p>" }));
  const { id } = await db.streamChannel.create({
    data: {
      userId: player.id, login, displayName: login, twitchUserId: "765412307", shareDota: true,
      streams: { create: {
        twitchStreamId, startedAt: new Date(Date.now() - 600_000),
        gameId: "29595", gameName: "Dota 2", verifiedAt: new Date(),
      } },
    },
  });
  try {
    expect((await request.post("/api/test/cache")).ok()).toBe(true);
    await page.goto("/watch");
    await expect(badge).toHaveAttribute("data-tv-live", "1");
    await page.locator(`[data-tv-channel="${login}"]`).getByRole("button", { name: `Watch @${login}` }).click();
    await expect(frame).toBeVisible();

    // Leave a few seconds on the verification only after the player loads.
    // Prime the cache once, then let time alone retire the listing.
    await db.liveStream.update({
      where: { twitchStreamId },
      data: { verifiedAt: new Date(Date.now() - STREAM_RECONNECT_MS + 4_000) },
    });
    expect((await request.post("/api/test/cache")).ok()).toBe(true);
    const live = await sync();
    expect(live.tv).toEqual([{ login, userId: player.id, matchId: null }]);
    await expect(guide).toHaveAttribute("data-tv-cursor", live.streamCursor);
    await expect.poll(async () => (await sync()).tv).toBeUndefined();
    const expired = await sync();
    expect(expired.streamCursor).not.toBe(live.streamCursor);
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(badge).toHaveCount(0);
    await expect(frame).toHaveCount(0);
    await expect(guide).toContainText(`The stream from @${login} is unavailable on ${LEAGUE_CONFIG.name} TV.`);
    await expect(page.getByRole("heading", { name: "No live streams" })).toBeVisible();
    await expect(guide).toHaveAttribute("data-tv-cursor", expired.streamCursor);
  } finally {
    await db.streamChannel.delete({ where: { id } });
    expect((await request.post("/api/test/cache")).ok()).toBe(true);
  }
});
