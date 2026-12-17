import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";
import { MID_DB_URL } from "../playwright.midseason.config";
import { expectNoHorizontalOverflow, trackPageErrors, untilHydrated } from "./helpers";

const db = new PrismaClient({ datasources: { db: { url: MID_DB_URL } } });
test.afterAll(async () => { await db.$disconnect(); });

test("GGD2L TV lets a guest switch perspectives and watch several series without spoilers", async ({
  page, browser, baseURL, request,
}) => {
  test.slow();
  expect(MID_DB_URL).toBe(`file:${path.resolve(__dirname, "../prisma/e2e-fixture.db")}`);
  expect((await db.setting.findUnique({ where: { key: "liveWebhookUrl" } }))?.value).toBeFalsy();
  const checkViewer = trackPageErrors(page);
  // Playback requests stay local. The actual query string matters to Twitch.
  const requests: URL[] = [];
  await page.route("https://player.twitch.tv/**", route => {
    requests.push(new URL(route.request().url()));
    return route.fulfill({ contentType: "text/html", body: "<p>Test player</p>" });
  });
  const tv = page.locator("#main");
  const frames = tv.locator("iframe");
  const row = (login: string) => tv.locator(`[data-tv-channel="${login}"]`);
  const player = (login: string) => tv.locator(`iframe[src*="channel=${login}"]`);
  const button = (name: string) => tv.getByRole("button", { name, exact: true });
  const add = (login: string) => button(`Add @${login} to multiview`);

  await page.setViewportSize({ width: 1536, height: 975 });
  await page.goto("/watch?channel=tv_unlisted");
  await expect(tv.getByRole("heading", { name: /GGD2L.*TV/i })).toBeVisible();
  await expect(tv).toContainText(/No live streams/i);
  await expect(tv.locator('a[href*="twitch.tv/"], iframe')).toHaveCount(0);
  // Retire the empty guide before seeding live streams. Otherwise its
  // heartbeat can race the test's navigation with a refresh of its own.
  await page.goto("about:blank");

  const first = await db.match.findFirstOrThrow({
    where: { season: { isActive: true }, status: "LIVE" },
    include: { homeTeam: true, awayTeam: true },
  });
  const second = await db.match.findFirstOrThrow({
    where: { seasonId: first.seasonId, status: "SCHEDULED" },
    orderBy: { id: "asc" },
    include: { homeTeam: true, awayTeam: true },
  });
  const caster = await db.user.findUniqueOrThrow({ where: { steamId: "76561190000991003" } });
  const others = await db.user.findMany({
    where: { id: { not: caster.id }, streamChannel: null },
    orderBy: { id: "asc" }, take: 5, select: { id: true },
  });
  const owners = [caster, ...others];
  const ruleKey = { userId: caster.id, kind: "streamer", subjectId: "765423101" };
  const planned = { userId: caster.id, matchId: second.id };
  expect(await db.followRule.count({ where: ruleKey })).toBe(0);
  expect(await db.castInterest.count({ where: planned })).toBe(0);
  const feeds = [
    { login: "tv_cast", matchKind: "commentary", matchId: first.id },
    { login: "tv_carry", matchKind: "pov", matchId: first.id },
    { login: "tv_obs", matchKind: "spectator", matchId: second.id },
    { login: "tv_mid", matchKind: "pov", matchId: second.id },
    { login: "tv_support", matchKind: "pov", matchId: second.id },
    { login: "tv_stale", matchKind: "commentary", matchId: second.id },
  ];
  expect(owners).toHaveLength(feeds.length);
  const now = Date.now();
  await db.$transaction([
    db.castInterest.create({ data: planned }),
    db.match.update({
      where: { id: second.id }, data: { scheduledAt: new Date(now + 30 * 60_000) },
    }),
    ...feeds.map((feed, index) => db.streamChannel.create({
      data: {
        ...feed, userId: owners[index].id, announce: false,
        displayName: feed.login, twitchUserId: String(765423100 + index),
        matchSelectedAt: new Date(now - 60_000 + index),
        streams: { create: {
          twitchStreamId: String(765423200 + index), startedAt: new Date(now - 600_000),
          gameId: "29595", gameName: "Dota 2",
          verifiedAt: new Date(feed.login === "tv_stale" ? now - 360_000 : now),
        } },
      },
    })),
  ]);
  try {
    expect((await request.post("/api/test/cache")).ok()).toBe(true);
    await page.goto("/watch?channel=tv_stale");
    await expect(tv.locator("[data-tv-channel]")).toHaveCount(5);
    await expect(row("tv_cast")).toContainText("Commentary");
    await expect(row("tv_carry")).toContainText("Player POV");
    await expect(row("tv_obs")).toContainText("Spectator");
    await expect(row("tv_stale")).toHaveCount(0);
    await expect(tv.locator('a[href*="twitch.tv/tv_stale"]')).toHaveCount(0);
    for (const match of [first, second]) {
      await expect(tv).toContainText(match.homeTeam.name);
      await expect(tv).toContainText(match.awayTeam.name);
    }

    const scores = tv.locator("[data-tv-score]");
    const standings = tv.locator("[data-tv-standings]");
    await untilHydrated(page, button("Hide scores"));
    await expect(scores.first()).toBeVisible();
    await expect(standings.first()).toBeVisible();
    await button("Hide scores").click();
    await expect(scores.first()).toBeHidden();
    await expect(standings.first()).toBeHidden();
    // A channel can move to another series. The original series wins,
    // with an alternate angle and no autoplay.
    await page.goto("/watch?match=" + first.id + "&channel=tv_obs");
    await expect(tv).toContainText("That angle is unavailable");
    await expect(tv.locator("[data-tv-series]").first()).toHaveAttribute("data-tv-series", first.id);
    await expect(tv.locator("[data-tv-channel]").first()).toHaveAttribute("data-tv-channel", "tv_cast");
    await expect(frames).toHaveCount(0);
    await page.goto("/watch?channel=tv_obs");
    await expect(tv.locator("[data-tv-channel]").first()).toHaveAttribute("data-tv-channel", "tv_obs");
    await untilHydrated(page, button("Show scores"));
    await expect(scores.first()).toBeHidden();
    await expect(standings.first()).toBeHidden();
    await expect(frames).toHaveCount(0);
    expect(requests).toEqual([]);
    await button("Show scores").click();
    await expect(scores.first()).toBeVisible();
    await expect(standings.first()).toBeVisible();

    const search = tv.getByRole("searchbox", { name: "Search live channels" });
    await search.fill("tv_carry");
    await expect(tv.locator("[data-tv-channel]")).toHaveCount(1);
    await search.clear();
    await tv.getByRole("combobox", { name: "Preferred angle" }).selectOption("pov");
    const series = tv.locator('[data-tv-series="' + first.id + '"]');
    await expect(series.locator("[data-tv-channel]").first()).toHaveAttribute("data-tv-channel", "tv_carry");
    await button("Watch @tv_cast").click();
    await expect(player("tv_cast")).toBeVisible();
    await expect.poll(() => requests.length).toBe(1);
    expect(requests[0].searchParams.get("channel")).toBe("tv_cast");
    expect(requests[0].searchParams.get("parent")).toBe("localhost");
    // Navigating away and returning must preserve the actual Twitch frame.
    await player("tv_cast").evaluate(el => el.setAttribute("data-playing", "yes"));
    await button("Theater").click();
    await expect(tv.locator('[data-tv-mode="theater"]')).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(tv.locator('[data-tv-mode="inline"]')).toBeVisible();
    await tv.getByRole("navigation", { name: "TV guide" }).getByText("Highlights").click();
    await expect(page).toHaveURL(/\/highlights$/);
    await expect(tv.locator('[data-tv-mode="mini"]')).toBeVisible();
    await expect(player("tv_cast")).toHaveAttribute("data-playing", "yes");
    await tv.getByRole("link", { name: "Back to TV" }).click();
    await expect(tv.locator('[data-tv-mode="inline"]')).toBeVisible();
    await expect(player("tv_cast")).toHaveAttribute("data-playing", "yes");
    await button("Watch @tv_carry").click();
    await expect(player("tv_carry")).toBeVisible();
    await expect(frames).toHaveCount(1);
    // Mix another angle on the same game with two feeds for the other series.
    for (const login of ["tv_cast", "tv_obs", "tv_mid"]) {
      await add(login).click();
      await expect(player(login)).toHaveAttribute("src", /[?&]muted=true(?:&|$)/);
    }
    await expect(frames).toHaveCount(4);
    for (const frame of await frames.all()) {
      const bounds = await frame.boundingBox();
      expect(bounds?.width).toBeGreaterThanOrEqual(400);
      expect(bounds?.height).toBeGreaterThanOrEqual(300);
    }
    await expect(add("tv_support").and(page.locator("button:enabled:visible"))).toHaveCount(0);
    const replace = tv.getByRole("combobox", { name: "Replace @tv_mid" });
    await expect(replace.locator("option")).toHaveCount(2);
    await expect(replace).not.toContainText("tv_stale");
    await player("tv_carry").evaluate(el => el.setAttribute("data-playing", "yes"));
    await replace.selectOption(`match/${second.id}/tv_support`);
    await expect(frames).toHaveCount(4);
    await expect(player("tv_mid")).toHaveCount(0);
    await expect(player("tv_support")).toHaveAttribute("src", /[?&]muted=true(?:&|$)/);
    await expect(player("tv_carry")).toHaveAttribute("data-playing", "yes");
    await expect(button("Watch @tv_mid")).toBeEnabled();
    await button("Enlarge @tv_obs").click();
    await expect(button("Enlarge @tv_obs")).toHaveAttribute("aria-pressed", "true");
    await button("Enlarge @tv_obs").click();
    await button("Focus audio on @tv_support").click();
    await expect(player("tv_support")).not.toHaveAttribute("src", /[?&]muted=true/);
    await expect(player("tv_carry")).toHaveAttribute("src", /[?&]muted=true/);
    await button("Focus audio on @tv_carry").click();
    await expectNoHorizontalOverflow(page, "TV multiview");
    await button("Remove @tv_support").click();
    await expect(player("tv_support")).toHaveCount(0);
    await expect(add("tv_support")).toBeEnabled();
    // A shared multiview is an invitation. Only a click can start the players.
    await page.evaluate(() => {
      let link = "";
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
        writeText: async (text: string) => { link = text; }, readText: async () => link,
      } });
    });
    await button("Copy link to “Multiview”").click();
    const invite = new URL(await page.evaluate(() => navigator.clipboard.readText()));
    expect(invite.searchParams.getAll("view")).toEqual([
      `match/${first.id}/tv_carry`, `match/${first.id}/tv_cast`, `match/${second.id}/tv_obs`,
    ]);
    invite.searchParams.append("view", `match/${second.id}/tv_stale`);
    await page.goto(invite.href);
    const together = button("Watch 3 streams together");
    await untilHydrated(page, together);
    await expect(tv).toContainText("Some streams are no longer available");
    await expect(frames).toHaveCount(0);
    await together.click();
    await expect(frames).toHaveCount(3);
    await expect(frames.first()).toHaveAttribute("src", /[?&]channel=tv_carry(?:&|$)/);
    await expect(player("tv_stale")).toHaveCount(0);
    await expect(player("tv_obs")).toHaveAttribute("src", /[?&]muted=true(?:&|$)/);

    // A real Stop sharing changes the stream digest without changing any
    // result. Tabbing back should close only that feed on the guest's page.
    const broadcaster = await browser.newPage({ baseURL });
    const checkBroadcaster = trackPageErrors(broadcaster);
    try {
      const redirect = "/watch";
      await expect(row("tv_carry").getByText("Sign in to follow")).toHaveAttribute("href",
        "/login?next=" + encodeURIComponent("/watch?channel=tv_carry"));
      await broadcaster.goto("/api/auth/dev?" + new URLSearchParams({
        name: caster.name, steamId: caster.steamId, redirect,
      }));
      const plans = broadcaster.getByRole("button", { name: /^My plans/ });
      await untilHydrated(broadcaster, plans);
      await plans.click();
      await expect(broadcaster).toHaveURL(/\/watch\?plans=mine$/);
      const saved = broadcaster.locator(`[data-tv-plan="${second.id}"]`);
      await expect(saved).toHaveAttribute("href", `/matches/${second.id}#cast-plans`);
      await expect(saved).toContainText("Live coverage started");
      await expect(saved).toContainText("Following");
      await expect(tv.locator(`[data-tv-plan="${second.id}"]`)).toHaveCount(0);
      const follow = broadcaster.locator('[data-tv-channel="tv_carry"] [data-follow-control="streamer"]');
      await expect(broadcaster.locator('[data-follow-control="streamer"]')).toHaveCount(5);
      const toggle = follow.locator("[data-follow-toggle]");
      await untilHydrated(broadcaster, toggle);
      await toggle.click();
      await expect(follow.locator("[data-follow-category]")).toHaveCount(1);
      await expect(follow.locator('[data-follow-category="live"]')).toBeChecked();
      await follow.locator("[data-follow-submit]").click();
      await expect(toggle).toContainText("Following");
      await expect(toggle).toHaveAttribute("aria-disabled", "false");
      expect(await db.followRule.findFirst({ where: ruleKey })).toMatchObject({
        label: "tv_carry", discordId: null, categories: "live",
      });
      await broadcaster.goto("/me/following");
      const myPlans = broadcaster.getByRole("link", { name: /My casts and reminders/ });
      await expect(myPlans).toHaveAttribute("href", "/watch?plans=mine#tv-schedule");
      await myPlans.click();
      await expect(plans).toHaveAttribute("aria-pressed", "true");
      await expect(saved).toContainText("Following");
      await broadcaster.goto("/me/following");
      const watchFollow = broadcaster.locator("[data-follow-watch]");
      await expect(watchFollow).toHaveAttribute("href", "/watch?channel=tv_carry");
      await expect(broadcaster.locator('[data-follow-event="live"]')).toHaveCount(0);
      await watchFollow.click();
      await expect(broadcaster).toHaveURL(/watch\?channel=tv_carry$/);
      await expect(broadcaster.locator('[data-tv-channel="tv_carry"]')).toBeVisible();
      await broadcaster.goto("/me/following");
      const rule = broadcaster.locator('[data-follow-control="streamer"]');
      const options = rule.locator("[data-follow-toggle]");
      await untilHydrated(broadcaster, options);
      await options.click();
      await rule.locator("[data-follow-remove]").click();
      await expect(rule).toHaveCount(0);
      expect(await db.followRule.count({ where: ruleKey })).toBe(0);
      await broadcaster.goto("/watch?match=" + first.id + "&clip=1#tv-clip");
      await expect(broadcaster.locator("#tv-clip input[name=url]")).toBeVisible();
      await expect(broadcaster.locator('#tv-clip input[name="matchId"]')).toHaveValue(first.id);
      await broadcaster.goto(`/matches/${first.id}#streams`);
      const stop = broadcaster.locator("#streams").getByRole("button", { name: "Stop sharing" });
      await untilHydrated(broadcaster, stop);
      await stop.click();
      await expect(broadcaster.locator("#streams").getByRole("button", { name: "Stream this match" }))
        .toBeVisible();
      checkBroadcaster();
    } finally {
      await broadcaster.close();
    }
    await page.bringToFront();
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(row("tv_cast")).toHaveCount(0, { timeout: 20_000 });
    await expect(player("tv_cast")).toHaveCount(0);
    await expect(player("tv_carry")).toBeVisible();
    await expect(player("tv_obs")).toBeVisible();

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(frames).toHaveCount(0);
    await expect(tv.getByRole("link", { name: "Open @tv_carry on Twitch" }).first())
      .toHaveAttribute("href", "https://twitch.tv/tv_carry");
    await expectNoHorizontalOverflow(page, "TV on a phone");
    checkViewer();
  } finally {
    await db.$transaction([
      db.castInterest.deleteMany({ where: planned }),
      db.followRule.deleteMany({ where: ruleKey }),
      db.streamChannel.deleteMany({ where: { userId: { in: owners.map(owner => owner.id) } } }),
      db.match.update({ where: { id: second.id }, data: { scheduledAt: second.scheduledAt } }),
    ]);
    expect((await request.post("/api/test/cache")).ok()).toBe(true);
  }
});
