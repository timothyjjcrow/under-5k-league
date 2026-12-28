import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { test, expect } from "@playwright/test";
import { MID_DB_URL } from "../playwright.midseason.config";
import { expectNoHorizontalOverflow, trackPageErrors, untilHydrated } from "./helpers";

const db = new PrismaClient({ datasources: { db: { url: MID_DB_URL } } });
test.afterAll(async () => { await db.$disconnect(); });

test("a player shares a live series, switches in one tap and stops the listing", async ({
  page, browser, baseURL, request,
}) => {
  test.slow();
  expect(MID_DB_URL).toBe(`file:${path.resolve(__dirname, "../prisma/e2e-fixture.db")}`);
  const checkPlayer = trackPageErrors(page);
  const steamId = "76561190000991003"; // staged roster player
  const player = await db.user.findUniqueOrThrow({ where: { steamId } });
  const first = await db.match.findFirstOrThrow({
    where: { season: { isActive: true }, status: "LIVE" },
    include: { homeTeam: true, awayTeam: true },
  });
  const second = await db.match.findFirstOrThrow({
    where: { seasonId: first.seasonId, status: "SCHEDULED" },
    orderBy: { id: "asc" },
  });
  const panel = page.locator("#main #streams");
  const choice = (id: string) => page.locator(`[data-stream-choice="${id}"]`);
  const login = "e2e_caster";
  const watchPath = (id: string) => `/matches/${id}?stream=${login}#streams`;
  const tvPath = (id: string) => `/watch?match=${id}&channel=${login}`;
  const redirect = `/matches/${first.id}#streams`;
  await page.goto("/api/auth/dev?" + new URLSearchParams({ name: player.name, steamId, redirect }));
  await expect(panel.getByRole("link", { name: "Stream this match" }))
    .toHaveAttribute("href", `/watch/studio?match=${first.id}`);

  // Stand in for OAuth and Twitch's live confirmation. The isolated fixture
  // has no Discord webhook, and the second match opens for sharing tonight.
  expect((await db.setting.findUnique({ where: { key: "liveWebhookUrl" } }))?.value).toBeFalsy();
  const viewer = await browser.newPage({ baseURL });
  const [channel] = await db.$transaction([
    db.streamChannel.create({
      data: {
        userId: player.id, login, displayName: "E2E_Caster", twitchUserId: "765412301",
        announce: false,
        castPlans: { create: { matchId: second.id, kind: "commentary" } },
        streams: { create: {
          twitchStreamId: "765412302", startedAt: new Date(Date.now() - 600_000),
          gameId: "29595", gameName: "Dota 2", verifiedAt: new Date(),
        } },
      },
    }),
    db.match.update({
      where: { id: second.id }, data: { scheduledAt: new Date(Date.now() + 30 * 60_000) },
    }),
  ]);
  try {
    expect((await request.post("/api/test/cache")).ok()).toBe(true);
    await page.reload();
    const start = panel.getByRole("button", { name: "Stream this match" });
    await untilHydrated(page, start);
    // OAuth and a verified live Dota broadcast are insufficient by themselves.
    const twitchLinks = viewer.locator('a[href*="twitch.tv/"], iframe[src*="twitch.tv"]');
    await viewer.goto(watchPath(first.id));
    await expect(viewer.locator("#streams")).toContainText("no longer streaming this match");
    await expect(twitchLinks).toHaveCount(0);
    const type = panel.getByRole("combobox", { name: "Stream type" });
    await expect(type).toHaveValue("spectator");
    await type.selectOption("pov");
    await start.click();
    await expect(panel.getByRole("button", { name: "Stop sharing" })).toBeVisible();
    await expect(panel).toContainText(`Sharing @${login}`);
    await expect(panel).toContainText(`@${login} · Player POV`);
    await type.selectOption("commentary");
    await panel.getByRole("button", { name: "Update type" }).click();
    await expect(panel).toContainText(`@${login} · Commentary`);
    await expect(type).toHaveValue("commentary");
    await viewer.goto(watchPath(second.id));
    await expect(viewer.locator("#streams")).toContainText("switched to");
    await expect(twitchLinks).toHaveCount(0);
    await panel.getByRole("link", { name: "OBS overlay" }).click();
    await expect(page.locator("#match-overlay")).toHaveJSProperty("open", true);

    // An anonymous viewer follows Home to the match. Stub the player in
    // the browser and verify it only gets requested after pressing Watch.
    const checkViewer = trackPageErrors(viewer);
    const requests: string[] = [];
    await viewer.route("https://player.twitch.tv/**", route => {
      requests.push(route.request().url());
      return route.fulfill({ contentType: "text/html", body: "<p>Fixture player</p>" });
    });
    const listing = viewer.locator("#main #streams");
    await viewer.goto("/players/" + player.id);
    await expect(viewer.locator('[data-watch-live="player"]')).toHaveAttribute("href", tvPath(first.id));
    await expect(viewer.locator(`[data-player-avatar="${player.id}"]`).first()).toHaveCSS("outline-style", "solid");
    await viewer.goto("/teams/" + first.homeTeamId);
    await expect(viewer.locator('[data-watch-live="match"]').first()).toHaveAttribute("href", "/watch?match=" + first.id);
    await viewer.goto("/");
    const watch = listing.getByRole("link", { name: /Watch live/ });
    await expect(viewer.locator("header [data-tv-live]")).toHaveAttribute("href", "/watch");
    await expect(watch).toHaveAttribute("href", tvPath(first.id));
    await expect(watch).toContainText(player.name);
    await expect(watch).toContainText(first.homeTeam.name);
    await expect(watch).toContainText(first.awayTeam.name);
    await expect(watch).toContainText("1 – 0");
    await listing.getByRole("button", { name: "Hide scores" }).click();
    await expect(watch).not.toContainText("1 – 0");
    await listing.getByRole("button", { name: "Show scores" }).click();
    await expect(watch).toContainText("1 – 0");
    await expect(watch).toContainText("Commentary");
    await expect(listing.locator('a[href="/watch"]')).toBeVisible();
    const scheduled = `#upcoming-streams a[href="/matches/${second.id}#cast-plans"]`;
    await expect(viewer.locator(scheduled)).toContainText(player.name + " · Commentary");
    await listing.getByRole("link", { name: /Match page/ }).click();
    await expect(viewer).toHaveURL(watchPath(first.id));
    const play = listing.getByRole("button", { name: /^Watch .* here$/ });
    await expect(play).toBeVisible();
    await expect(listing.getByRole("link", { name: /Open in TV/ }))
      .toHaveAttribute("href", tvPath(first.id));
    await expect(listing.locator(`a[href="/watch/casters/${player.id}"]`)).toContainText(player.name);
    const frame = listing.locator("iframe");
    await expect(frame).toHaveCount(0);
    expect(requests).toHaveLength(0);
    await play.click();
    const src = `https://player.twitch.tv/?channel=${login}&parent=localhost&autoplay=true`;
    await expect(frame).toHaveAttribute("src", src);
    await expect.poll(() => requests).toEqual([src]);
    await viewer.setViewportSize({ width: 390, height: 844 });
    await expect(frame).toHaveCount(0);
    await expect(listing.getByRole("link", { name: /^Watch on Twitch/ }))
      .toHaveAttribute("href", `https://twitch.tv/${login}`);
    await expectNoHorizontalOverflow(viewer, "Narrow match stream");

    // Schedule opens Studio with the game selected. An old Discord link still
    // gets viewers to the new match without embedding the wrong game.
    await page.goto("/schedule#streams");
    const choose = choice(second.id);
    await expect(choose).toHaveAttribute("href", "/watch/studio?match=" + second.id);
    await untilHydrated(page, choose);
    await choose.click();
    await expect(page).toHaveURL("/watch/studio?match=" + second.id);
    const select = choice(second.id).getByRole("button", { name: "Switch to this match" });
    await untilHydrated(page, select);
    const switchType = choice(second.id).getByRole("combobox", { name: "Stream type", exact: true });
    await expect(switchType).toHaveValue("commentary");
    await switchType.selectOption("spectator");
    await select.click();
    await expect(choice(second.id)).toContainText(`Sharing @${login}`);
    await expect(choice(second.id).getByRole("link", { name: "Watch my stream" })).toHaveAttribute("href", tvPath(second.id));
    // A viewer returning to the tab gets the new destination via /api/sync
    // without reloading the match or manually checking for a new post.
    await viewer.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(watch).toHaveAttribute("href", tvPath(second.id));
    await expect(watch).toContainText("Spectator");
    await watch.click();
    await expect(viewer).toHaveURL(tvPath(second.id));
    await expect(viewer.locator(`[data-tv-channel="${login}"]`).getByRole("link", { name: "Open @" + login + " on Twitch" })).toBeVisible();

    // Cold tab with no successful heartbeat until after Stop. Its very
    // first response must retire the link that came from the server render.
    const cold = await browser.newPage({ baseURL });
    try {
      await cold.route("**/api/sync", route => route.abort());
      await cold.goto("/");
      const shown = cold.locator("#main #streams").getByRole("link", { name: /Watch live/ });
      await expect(shown).toHaveAttribute("href", tvPath(second.id));
      await expect(cold.locator(scheduled)).toHaveCount(0);
      await expect(cold.locator("[data-tv-cursor]")).toHaveCount(1);
      await choice(second.id).getByRole("button", { name: "Stop sharing" }).click();
      await expect(choice(second.id).getByRole("button", { name: "Share this match" })).toBeVisible();
      await cold.unroute("**/api/sync");
      await cold.bringToFront();
      await cold.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
      await expect(shown).toHaveCount(0, { timeout: 20_000 });
      await expect(cold.locator("header [data-tv-live]")).toHaveCount(0);
      await expect(cold.locator(scheduled)).toContainText(player.name + " · Commentary");
    } finally {
      await cold.close();
    }
    await page.goto("/");
    await expect(page.locator("#this-week").getByRole("link", { name: /Stream a match/ }))
      .toHaveAttribute("href", "/watch/studio");
    await page.setViewportSize({ width: 360, height: 800 });
    await expectNoHorizontalOverflow(page, "Streamer entry on Home");
    await viewer.goto(watchPath(second.id));
    await expect(listing).toContainText("no longer streaming this match");
    await viewer.goto("/");
    await expect(watch).toHaveCount(0);
    expect(await db.liveStream.count({ where: { channelId: channel.id, endedAt: null } })).toBe(1);
    checkViewer();
    checkPlayer();
  } finally {
    await viewer.close();
    await db.$transaction([
      db.streamChannel.delete({ where: { id: channel.id } }),
      db.match.update({ where: { id: second.id }, data: { scheduledAt: second.scheduledAt } }),
    ]);
    expect((await request.post("/api/test/cache")).ok()).toBe(true);
  }
});
