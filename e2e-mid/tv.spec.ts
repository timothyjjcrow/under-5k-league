import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";
import { MID_DB_URL } from "../playwright.midseason.config";
import { expectNoHorizontalOverflow, trackPageErrors, untilHydrated } from "./helpers";

const db = new PrismaClient({ datasources: { db: { url: MID_DB_URL } } });
test.afterAll(async () => { await db.$disconnect(); });

// Stand in for Twitch's interactive browser API. An iframe navigation
// increments the network count, while a real mute command never does.
const playerScript = `
  window.Twitch = { Player: class {
    static READY = "ready"; static PLAYING = "playing";
    static PLAYBACK_BLOCKED = "blocked"; static OFFLINE = "offline";
    constructor(id, {channel, parent, muted, width, height}) {
      const frame = this.frame = document.createElement("iframe");
      const params = new URLSearchParams({channel, parent: parent[0], autoplay: true});
      if (muted) params.set("muted", "true");
      frame.src = "https://player.twitch.tv/?" + params;
      frame.style.width = width;
      frame.style.height = height;
      document.getElementById(id).appendChild(frame);
      this.setMuted(muted);
    }
    addEventListener(event, fn) {
      const blocked = this.frame.src.includes("channel=tv_cast");
      if (event === "ready" || event === (blocked ? "blocked" : "playing")) queueMicrotask(fn);
      this.frame.addEventListener(event, fn);
    }
    getMuted() { return this.frame.dataset.muted === "true"; }
    setMuted(value) { this.frame.dataset.muted = String(value); }
  }};
`;

test("GGD2L TV lets a guest switch perspectives and watch several series without spoilers", async ({
  page, browser, baseURL, request,
}) => {
  test.slow();
  expect(MID_DB_URL).toBe(`file:${path.resolve(__dirname, "../prisma/e2e-fixture.db")}`);
  expect((await db.setting.findUnique({ where: { key: "liveWebhookUrl" } }))?.value).toBeFalsy();
  const checkViewer = trackPageErrors(page);
  // Playback requests stay local. The actual query string matters to Twitch.
  const requests: URL[] = [];
  const chatRequests: URL[] = [];
  const events: string[] = [];
  let scripts = 0;
  page.on("request", req => {
    if (req.url().endsWith("/api/tv/events")) events.push(req.headers()["x-tv-event"]);
  });
  await page.route("https://player.twitch.tv/**", route => {
    if (route.request().resourceType() === "script") {
      scripts++;
      return route.fulfill({ contentType: "application/javascript", body: playerScript });
    }
    requests.push(new URL(route.request().url()));
    return route.fulfill({ contentType: "text/html", body: "<p>Test player</p>" });
  });
  await page.route("https://www.twitch.tv/embed/**", route => {
    chatRequests.push(new URL(route.request().url()));
    return route.fulfill({ contentType: "text/html", body: "<p>Test chat</p>" });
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
    await expect(tv.locator('[data-tv-preset="cast-pov"]')).toContainText("@tv_cast + @tv_carry");
    await expect(tv.locator('[data-tv-preset="two-povs"]')).toContainText("@tv_mid");
    await expect(tv.locator('a[href*="twitch.tv/tv_stale"]')).toHaveCount(0);
    await page.goto("/watch");
    await untilHydrated(page, button("My teams first"));
    const favorite = [second.homeTeamId, second.awayTeamId].find(id => id !== first.homeTeamId && id !== first.awayTeamId);
    expect(favorite).toBeTruthy();
    await page.evaluate(({ key, id }) => {
      localStorage.setItem(key, JSON.stringify({ teams: [id] }));
      window.dispatchEvent(new StorageEvent("storage", { key }));
    }, { key: "ggd2l:follows:device", id: favorite });
    await button("My teams first").click();
    await expect(button("My teams first")).toHaveAttribute("aria-pressed", "true");
    await expect(tv.locator("[data-tv-series]").first()).toHaveAttribute("data-tv-series", second.id);
    await button("My teams first").click();
    await expect(tv.locator("[data-tv-series]").first()).toHaveAttribute("data-tv-series", first.id);
    await expect(tv.locator('a[href*="twitch.tv/tv_stale"]')).toHaveCount(0);
    for (const match of [first, second]) {
      await expect(tv).toContainText(match.homeTeam.name);
      await expect(tv).toContainText(match.awayTeam.name);
    }

    const scores = tv.locator("[data-tv-score]");
    const standings = tv.locator("[data-tv-standings]");
    await untilHydrated(page, button("Hide scores"));
    await expect(scores.first()).toBeVisible();
    await tv.locator("summary").filter({ hasText: "League standings" }).click();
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
    expect(scripts).toBe(0);
    await button("Show scores").click();
    await expect(scores.first()).toBeVisible();
    await tv.locator("summary").filter({ hasText: "League standings" }).click();
    await expect(standings.first()).toBeVisible();

    const search = tv.getByRole("searchbox", { name: "Search live channels" });
    await search.fill("tv_carry");
    await expect(tv.locator("[data-tv-channel]")).toHaveCount(1);
    await page.getByRole("banner").getByRole("button", { name: "Who's live" }).click();
    await page.getByRole("navigation", { name: "Live channels" }).getByRole("link", { name: "@tv_mid" }).click();
    await expect(page).toHaveURL(/channel=tv_mid#tv-live$/);
    await expect(tv.locator("[data-tv-channel]").first()).toHaveAttribute("data-tv-channel", "tv_mid");
    await expect(search).toHaveValue("");
    await expect(player("tv_mid")).toBeVisible();
    await expect.poll(() => requests.length).toBe(1);
    await button("Remove @tv_mid").click();
    await expect(frames).toHaveCount(0);
    requests.length = 0;
    const star = row("tv_carry").getByRole("button", { name: /^Follow / });
    await star.click();
    await expect(star).toHaveAttribute("aria-pressed", "true");
    await button("Following").click();
    await expect(tv.locator("[data-tv-channel]")).toHaveCount(4);
    await button("All live").click();
    await star.click();
    await tv.getByRole("combobox", { name: "Preferred angle" }).selectOption("pov");
    const series = tv.locator('[data-tv-series="' + first.id + '"]');
    await expect(series.locator("[data-tv-channel]").first()).toHaveAttribute("data-tv-channel", "tv_carry");
    await button("Watch @tv_cast").click();
    await expect(player("tv_cast")).toBeVisible();
    await expect(tv.getByText("Press play in Twitch to start @tv_cast.")).toBeVisible();
    await player("tv_cast").dispatchEvent("playing");
    await expect(tv.getByText("Press play in Twitch to start @tv_cast.")).toHaveCount(0);
    await expect.poll(() => requests.length).toBe(1);
    expect(requests[0].searchParams.get("channel")).toBe("tv_cast");
    expect(requests[0].searchParams.get("parent")).toBe("localhost");
    // Navigating away and returning must preserve the actual Twitch frame.
    await player("tv_cast").evaluate(el => el.setAttribute("data-playing", "yes"));
    await button("Theater").click();
    await expect(tv.locator('[data-tv-mode="theater"]')).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(tv.locator('[data-tv-mode="inline"]')).toBeVisible();
    const nav = tv.getByRole("navigation", { name: "TV guide" });
    await nav.getByText("Upcoming").click();
    await expect(nav.getByText("Upcoming")).toHaveAttribute("aria-current", "page");
    await tv.getByRole("link", { name: /Full schedule/ }).click();
    await expect(page).toHaveURL(/\/schedule$/);
    await expect(tv.locator('[data-tv-mode="mini"]')).toBeVisible();
    await expect(player("tv_cast")).toHaveAttribute("data-playing", "yes");
    await tv.getByRole("link", { name: "Back to TV" }).click();
    await expect(tv.locator('[data-tv-mode="inline"]')).toBeVisible();
    await expect(player("tv_cast")).toHaveAttribute("data-playing", "yes");
    await button("Watch @tv_carry").click();
    await expect(player("tv_carry")).toBeVisible();
    await expect(frames).toHaveCount(1);
    // Add an angle from inside the player without leaving theater.
    await button("Theater").click();
    await button("Add stream").click();
    const picker = tv.getByRole("dialog", { name: "Choose a live stream" });
    await picker.getByRole("searchbox").fill("@tv_cast");
    await expect(picker.getByRole("button", { name: /^Add @/ })).toHaveCount(1);
    await picker.getByRole("button", { name: "Add @tv_cast" }).click();
    await expect(player("tv_cast")).toHaveAttribute("src", /[?&]muted=true/);
    await player("tv_cast").dispatchEvent("playing");
    await expect.poll(() => requests.length).toBe(3);
    await expect(tv.locator('[data-tv-mode="theater"]')).toBeVisible();
    const carry = player("tv_carry");
    const cast = player("tv_cast");
    const positions = () => frames.evaluateAll(nodes =>
      nodes.map(node => { const { x, y, width, height } = node.getBoundingClientRect(); return { x, y, width, height }; }));
    const [left, right] = await positions();
    expect(left.width).toBeGreaterThan(740);
    expect(left.height).toBeGreaterThan(750);
    expect(left.width).toBeCloseTo(right.width);
    expect(left.y).toBe(right.y);
    await button("Swap sides").click();
    await expect.poll(async () => (await positions())[0].x).toBe(right.x);
    // Drag back by the handle. Moving the iframe DOM nodes would cause
    // Twitch to request both players again, even if the URLs were stable.
    const grip = button("Move @tv_carry to position 1");
    await grip.dragTo(cast);
    await expect.poll(async () => (await positions())[0].x).toBe(left.x);
    const divider = tv.getByRole("separator", { name: "Resize streams" });
    const gripBounds = (await divider.boundingBox())!;
    await page.mouse.move(gripBounds.x + gripBounds.width / 2, gripBounds.y + 100);
    await page.mouse.down();
    await page.mouse.move(left.x + left.width * 0.8, gripBounds.y + 100, { steps: 4 });
    await page.mouse.up();
    await expect.poll(async () => (await positions())[0].width).toBeLessThan(left.width * 0.9);
    await divider.dblclick();
    await expect(divider).toHaveAttribute("aria-valuenow", "50");
    await divider.press("ArrowRight");
    await expect(divider).toHaveAttribute("aria-valuenow", "55");
    expect((await positions())[0].width).toBeGreaterThan(left.width);
    await button("Equal split").click();
    await expect(divider).toHaveAttribute("aria-valuenow", "50");
    await button("Stack").click();
    await expect.poll(async () => (await positions())[1].y).toBeGreaterThan(left.y + 300);
    await button("Side by side").click();
    await button("Exit theater").click();
    await expect(tv.locator('[data-tv-mode="inline"]')).toBeVisible();
    await expect(carry).toBeInViewport({ ratio: 0.95 });
    await carry.evaluate(el => el.setAttribute("data-playing", "still-here"));
    await nav.getByText("Upcoming").click();
    await expect(nav.getByText("Upcoming")).toHaveAttribute("aria-current", "page");
    await nav.getByText("Replays").click();
    await expect(page).toHaveURL(/\/watch\/archive$/);
    await tv.getByRole("navigation", { name: "Replay format" }).getByText("Clips").click();
    await expect(page).toHaveURL(/\/watch\/archive\?type=clips$/);
    await expect(frames).toHaveCount(2);
    await expect(carry).toHaveAttribute("data-playing", "still-here");
    await nav.getByText("Live", { exact: true }).click();
    await expect(nav.getByText("Live", { exact: true })).toHaveAttribute("aria-current", "page");
    await expect(carry).toHaveAttribute("data-playing", "still-here");
    await tv.locator("#tv-stage").scrollIntoViewIfNeeded();
    await expect.poll(async () => (await positions())[0].width).toBeGreaterThan(740);
    await button("Fullscreen").click();
    await expect(button("Exit fullscreen")).toBeVisible();
    await button("Exit fullscreen").click();
    await expect(tv.locator('[data-tv-mode="inline"]')).toBeVisible();
    await page.setViewportSize({ width: 768, height: 1024 });
    await expect.poll(async () => {
      const [top, bottom] = await positions();
      return bottom.y - top.y;
    }).toBeGreaterThan(400);
    await expectNoHorizontalOverflow(page, "TV stacked tablet");
    await page.setViewportSize({ width: 412, height: 915 });
    await expect.poll(async () => (await positions())[0].width).toBeGreaterThanOrEqual(400);
    await expectNoHorizontalOverflow(page, "TV on a wide phone");
    await page.setViewportSize({ width: 1536, height: 975 });
    await expect(button("Swap sides")).toBeVisible();
    await expect(carry).not.toHaveAttribute("src", /[?&]muted=true/);
    expect(requests).toHaveLength(3);
    expect(chatRequests).toHaveLength(0);
    expect(scripts).toBe(1);
    const chat = tv.getByRole("combobox", { name: "Twitch chat" });
    await chat.selectOption("match/" + first.id + "/tv_cast");
    await expect(tv.locator('iframe[title="Twitch chat for @tv_cast"]')).toBeVisible();
    expect((await positions()).slice(0, 2).every(p => p.width >= 400 && p.height >= 300)).toBe(true);
    await expect.poll(() => chatRequests.length).toBe(1);
    expect(chatRequests[0].searchParams.get("parent")).toBe("localhost");
    await chat.selectOption("match/" + first.id + "/tv_carry");
    await expect(tv.locator('iframe[title^="Twitch chat"]')).toHaveCount(1);
    await expect(tv.locator('iframe[title="Twitch chat for @tv_carry"]')).toBeVisible();
    await button("Close chat").click();
    await expect(frames).toHaveCount(2);
    await cast.evaluate(el => el.setAttribute("data-muted", "false"));
    await expect(button("Focus audio on @tv_cast")).toHaveAttribute("aria-pressed", "true");
    await expect(carry).toHaveAttribute("data-muted", "true");
    await button("Mute all streams").click();
    await expect(cast).toHaveAttribute("data-muted", "true");
    await button("Focus audio on @tv_carry").click();
    await expect(carry).toHaveAttribute("data-muted", "false");
    expect(requests).toHaveLength(3);
    // Mix another two feeds for the other series.
    for (const login of ["tv_obs", "tv_mid"]) {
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
    await expect(button("Move @tv_obs to position 2")).toBeVisible();
    await button("Enlarge @tv_obs").click();
    await button("Focus audio on @tv_support").click();
    await expect(player("tv_support")).toHaveAttribute("data-muted", "false");
    await expect(player("tv_carry")).toHaveAttribute("data-muted", "true");
    expect(requests).toHaveLength(6);
    await button("One video").click();
    await expect(frames).toHaveCount(1);
    await expect(player("tv_support")).toBeVisible();
    expect(requests).toHaveLength(6);
    await button("@tv_carry").click();
    await expect(carry).toBeVisible();
    await expect(carry).toHaveAttribute("data-muted", "false");
    await expect(frames).toHaveCount(1);
    await button("Restore multiview").click();
    await expect(frames).toHaveCount(4);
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
    await page.goto("/watch");
    await expect(frames).toHaveCount(0);
    await button("Resume multiview · 3 streams").click();
    await expect(frames).toHaveCount(3);
    await button("Close all").click();
    await button("Watch two series").click();
    await expect(frames).toHaveCount(2);
    await expect(player("tv_carry")).toBeVisible();
    await expect(player("tv_mid")).toBeVisible();
    await page.goto(invite.href);
    const together = button("Watch 3 streams together");
    await untilHydrated(page, together);
    await expect(tv.locator("[data-tv-invitation]")).toContainText("@tv_carry");
    await expect(tv.locator("[data-tv-invitation] time").first()).toBeVisible();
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
    await broadcaster.route("https://player.twitch.tv/**", route => route.fulfill(
      route.request().resourceType() === "script"
        ? { contentType: "application/javascript", body: playerScript }
        : { contentType: "text/html", body: "<p>Test player</p>" },
    ));
    const checkBroadcaster = trackPageErrors(broadcaster);
    try {
      const redirect = "/watch?tab=upcoming";
      // A guest follows on this device, with no sign-in in the way.
      await expect(row("tv_carry").getByRole("button", { name: /^Follow / })).toHaveAttribute("aria-pressed", "false");
      await broadcaster.goto("/api/auth/dev?" + new URLSearchParams({
        name: caster.name, steamId: caster.steamId, redirect,
      }));
      const plans = broadcaster.getByRole("button", { name: /^My plans/ });
      await untilHydrated(broadcaster, plans);
      await plans.click();
      await expect(broadcaster).toHaveURL(/\/watch\?tab=upcoming&plans=mine$/);
      const saved = broadcaster.locator(`[data-tv-plan="${second.id}"]`);
      await expect(saved.getByRole("link", { name: "Watch live" })).toHaveAttribute("href", "/watch?match=" + second.id);
      await expect(saved).toContainText("Live coverage started");
      await expect(saved).toContainText("Following");
      await expect(tv.locator(`[data-tv-plan="${second.id}"]`)).toHaveCount(0);
      await broadcaster.getByRole("navigation", { name: "TV guide" }).getByText("Live", { exact: true }).click();
      const follow = broadcaster.locator('[data-tv-channel="tv_carry"] [data-follow-control="streamer"]');
      await expect(broadcaster.locator('[data-follow-control="streamer"]')).toHaveCount(5);
      const toggle = follow.locator("[data-follow-toggle]");
      await untilHydrated(broadcaster, toggle);
      // One tap follows with the live alert on; the button then opens it.
      await toggle.click();
      await expect(toggle).toContainText("Following");
      await expect(toggle).toHaveAttribute("aria-disabled", "false");
      await toggle.click();
      await expect(follow.locator("[data-follow-category]")).toHaveCount(1);
      await expect(follow.locator('[data-follow-category="live"]')).toBeChecked();
      await expect(follow.locator("[data-follow-submit]")).toBeDisabled();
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
      const channelPath = "/watch?match=" + first.id + "&channel=tv_carry";
      await expect(watchFollow).toHaveAttribute("href", channelPath);
      await expect(broadcaster.locator('[data-follow-event="live"]')).toHaveCount(0);
      await watchFollow.click();
      await expect(broadcaster).toHaveURL(channelPath);
      await expect(broadcaster.locator('iframe[src*="channel=tv_carry"]')).toBeVisible();
      await expect(broadcaster.getByRole("navigation", { name: "Followed broadcasters" })).toContainText("@tv_carry");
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
    await page.goto("/watch?match=" + first.id + "&channel=tv_carry");
    await expect(tv.locator("[data-tv-handoff] a")).toHaveCount(2);
    await page.setViewportSize({ width: 844, height: 390 });
    await button("Resume multiview · 2 streams").click();
    await expect(frames).toHaveCount(2);
    await expectNoHorizontalOverflow(page, "TV rotated to landscape");
    await button("Close all").click();
    await tv.getByText("How was your viewing experience?").click();
    await button("Easy to find a stream").click();
    await expect(tv.getByText("Thanks for the feedback.")).toBeVisible();
    expect(events).toEqual(expect.arrayContaining(["visit", "start", "playing", "blocked", "second", "back", "easy"]));

    // Let the last player expire inside fullscreen. A different channel
    // on the same series must still wait for the viewer to choose it.
    await page.setViewportSize({ width: 1280, height: 800 });
    await button("Watch @tv_obs").click();
    await button("Fullscreen").click();
    await expect(button("Exit fullscreen")).toBeVisible();
    await db.streamChannel.updateMany({ where: { userId: owners[2].id, login: "tv_obs" }, data: { matchId: null } });
    expect((await request.post("/api/test/cache")).ok()).toBe(true);
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    const theater = tv.locator('[data-tv-mode="theater"]');
    const alternate = theater.getByRole("button", { name: /^Continue with @tv_(mid|support)$/ });
    await expect(alternate).toBeVisible({ timeout: 20_000 });
    await expect(frames).toHaveCount(0);
    await expect(theater.getByRole("link", { name: "Replay archive" })).toHaveAttribute("href", "/watch/archive?match=" + second.id);
    await expect(theater.getByRole("link", { name: "Series highlights" })).toHaveAttribute("href", "/watch/archive?type=clips&match=" + second.id);
    await alternate.click();
    await expect(theater.locator("iframe")).toHaveCount(1);
    await button("Exit fullscreen").click();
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

test("TV feedback reaches the local system counters without sending account or channel data", async ({ page }) => {
  await page.goto("/watch?channel=private_example");
  const survey = page.locator("#main").getByText("How was your viewing experience?", { exact: true });
  await untilHydrated(page, survey);
  await survey.click();
  const answer = page.getByRole("button", { name: "Hard to find a stream" });
  await expect(answer).toBeVisible();
  const response = page.waitForResponse(r => r.url().endsWith("/api/tv/events") &&
    r.request().headers()["x-tv-event"] === "difficult");
  await answer.click();
  const result = await response;
  expect(result.status()).toBe(204);
  const headers = await result.request().allHeaders();
  expect(headers.cookie).toBeUndefined();
  expect(headers.referer).toBeUndefined();
  expect(result.request().postData()).toBeNull();
  await page.goto("/api/auth/dev?admin=1&name=TV+Admin&steamId=76561190000994080&redirect=/admin/system");
  const report = page.locator("details").filter({ hasText: "TV and spectator feedback" });
  await untilHydrated(page, report.locator("summary"));
  await report.locator("summary").click();
  await expect(report.locator('dt:has-text("Hard to find a stream") + dd')).toHaveText(/[1-9]/);
  await expect(report).not.toContainText("private_example");
});
