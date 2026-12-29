import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";
import { MID_DB_URL } from "../playwright.midseason.config";
import { expectNoHorizontalOverflow, openPageTab, trackPageErrors, untilHydrated } from "./helpers";

const db = new PrismaClient({ datasources: { db: { url: MID_DB_URL } } });
test.afterAll(async () => { await db.$disconnect(); });

test("a caster manages their series, public availability and replay permissions from the mobile studio", async ({
  page, browser, baseURL, request,
}) => {
  test.setTimeout(120_000);
  expect(MID_DB_URL).toBe(`file:${path.resolve(__dirname, "../prisma/e2e-fixture.db")}`);
  expect((await db.setting.findUnique({ where: { key: "liveWebhookUrl" } }))?.value).toBeFalsy();
  const caster = await db.user.findUniqueOrThrow({ where: { steamId: "76561190000991003" } });
  const live = await db.match.findFirstOrThrow({ where: { season: { isActive: true }, status: "LIVE" } });
  const previous = await db.match.findFirstOrThrow({
    where: { seasonId: live.seasonId, status: "COMPLETED", games: { some: {} } },
    select: { id: true, homeTeamId: true, games: { take: 1, select: { players: true } } },
  });
  // The fixture writes original box scores before the participant backfill.
  const [{ userId: participant }] = JSON.parse(previous.games[0].players) as { userId: string }[];
  const viewport = { width: 375, height: 812 };
  await page.setViewportSize(viewport);
  const guest = await browser.newPage({ baseURL, viewport });
  const checks = [page, guest].map(trackPageErrors);
  const main = page.locator("#main");
  const publicView = guest.locator("#main");
  const studio = "/watch/studio";
  const profile = "/watch/casters/" + caster.id;
  const archive = "/watch/archive?caster=" + caster.id;
  const login = "fixture_studio";
  const note = "Sunday evenings · Commentary";
  const videoId = "765455894";
  const replay = publicView.locator(`a[href*="twitch.tv/videos/${videoId}"]`);
  let channelId: string | undefined;
  let povChannelId: string | undefined;
  try {
    await guest.goto(studio);
    await expect(guest).toHaveURL("/login?next=" + encodeURIComponent(studio));
    await page.goto("/api/auth/dev?" + new URLSearchParams({
      name: caster.name, steamId: caster.steamId, redirect: studio,
    }));
    await expect(main.getByRole("link", { name: "Connect Twitch" })).toHaveAttribute("href", "/api/auth/twitch?studio=1");

    // Seed verified Dota video and a previous public VOD. The VOD must stay
    // private on the league site until the owner explicitly enables it.
    const startedAt = new Date(Date.now() - 600_000);
    const airedAt = new Date(Date.now() - 86_400_000);
    const channel = await db.streamChannel.create({ data: {
      userId: caster.id, login, displayName: login, twitchUserId: "765455891", announce: false,
      streams: { create: {
        twitchStreamId: "765455892", gameName: "Dota 2", gameId: "29595", startedAt, verifiedAt: new Date(),
      } },
      broadcasts: { create: {
        matchId: previous.id, twitchStreamId: "765455893", kind: "commentary",
        startedAt: airedAt, airedAt, videoId, durationSecs: 7200, checkedAt: new Date(),
      } },
    } });
    channelId = channel.id;
    expect((await request.post("/api/test/cache")).ok()).toBe(true);
    await page.reload();
    const start = main.locator(`button[name="matchId"][value="${live.id}"]`);
    await untilHydrated(page, start);
    await expect(main.getByRole("heading", { name: "Before you go live" })).toBeVisible();
    await main.getByLabel("Overlay visible in OBS").check();
    await main.getByLabel("0s delay matches the game feed").check();
    await expect(main.getByRole("link", { name: "Preview overlay and adjust delay" })).toHaveAttribute("href", "#studio-obs");
    await expect(main).toContainText("Live in Dota 2");
    await expect(main).toContainText("Off TV");
    await expect(main.getByRole("link", { name: "Watch my stream" })).toHaveCount(0);
    await start.click();
    await expect(main).toContainText("Showing your series");
    await expect(main.getByRole("link", { name: "Turn on replay sharing" })).toHaveAttribute("href", "#studio-replays");
    await expect(main.getByRole("button", { name: "Mark game 1 start" })).toHaveCount(0);
    await expect(main.getByRole("link", { name: "Watch my stream" }))
      .toHaveAttribute("href", "/watch?match=" + live.id + "&channel=" + login);
    await expectNoHorizontalOverflow(page, "Studio with a live selection");
    await main.getByRole("button", { name: "Stop sharing" }).click();
    await expect(main).toContainText("Off TV");

    const availability = main.getByRole("link", { name: "Caster availability" });
    await availability.click();
    const duration = main.getByLabel("Available to cast");
    const save = main.getByRole("button", { name: "Save preferences" });
    await duration.selectOption("7");
    await main.getByLabel("Preferred team").selectOption(live.homeTeamId);
    await main.getByLabel("Public note").fill(note);
    await save.click();
    await expect(duration).toHaveValue("keep");
    const settings = () => db.streamChannel.findUniqueOrThrow({ where: { id: channel.id } });
    expect(await settings()).toMatchObject({
      casterNote: note, favoriteTeamId: live.homeTeamId, announce: false, shareDota: false,
      archiveVods: false, matchId: null,
    });
    await guest.goto("/watch/casters");
    await expect(publicView.getByRole("heading", { name: "Casters" })).toBeVisible();
    await publicView.getByRole("link", { name: "Available now" }).click();
    await expect(guest).toHaveURL("/watch/casters?available=1");
    const card = publicView.locator(`a[href="${profile}"]`).first();
    await expect(card).toBeVisible();
    await expectNoHorizontalOverflow(guest, "Caster directory");
    const star = publicView.getByRole("button", { name: "Follow " + caster.name });
    await untilHydrated(guest, star);
    await star.click();
    await expect(star).toHaveAttribute("aria-pressed", "true");
    await publicView.getByRole("searchbox", { name: "Search casters" }).fill("@" + login);
    await publicView.getByRole("button", { name: "Search", exact: true }).click();
    await expect(guest).toHaveURL(url => url.searchParams.get("available") === "1" && url.searchParams.get("q") === "@" + login);
    await card.click();
    await expect(guest).toHaveURL(profile);
    // The same follow, on the channel's own page.
    await expect(publicView.locator("[data-follow-device]")).toHaveAttribute("aria-pressed", "true");
    await expect(publicView).toContainText(caster.name);
    await expect(publicView).toContainText(note);
    await expect(publicView).toContainText("Available to cast");
    await expect(publicView.getByRole("button", { name: "Save preferences" })).toHaveCount(0);
    await expect(replay).toHaveCount(0);
    await expectNoHorizontalOverflow(guest, "Caster profile");

    await guest.goto(archive);
    await expect(publicView.getByRole("heading", { name: "Replays", exact: true })).toBeVisible();
    await expect(publicView).toContainText("No shared replays here yet");
    await expect(replay).toHaveCount(0);
    await publicView.getByRole("link", { name: "Include broadcast history" }).click();
    await expect(publicView).toContainText("No replay shared");
    await expect(replay).toHaveCount(0);
    await main.getByRole("link", { name: "Replay settings" }).click();
    await main.getByRole("button", { name: "Share my replays" }).click();
    const hide = main.getByRole("button", { name: "Hide all replay links" });
    await expect(hide).toBeVisible();
    await start.click();
    const gameStart = main.getByRole("button", { name: "Mark game 1 start" });
    await expect(gameStart).toBeVisible();
    await expect.poll(() => db.broadcast.count({ where: { channelId: channel.id, matchId: live.id } })).toBe(1);
    await gameStart.click();
    await expect(main).toContainText(/Game 1 · 00:\d+:\d+/);
    await main.getByRole("button", { name: /Mark moment/ }).click();
    await expect(main).toContainText("Mark moment · 1/8");
    await expectNoHorizontalOverflow(page, "Live markers");
    await main.getByRole("button", { name: "Stop sharing" }).click();
    await expect(main).toContainText("Off TV");
    await guest.reload();
    await expect(replay.first()).toBeVisible();
    await expectNoHorizontalOverflow(guest, "Filtered archive");
    await expect(publicView.getByText("Edit game timestamps")).toHaveCount(0);
    // Only the owner can publish timestamps. A viewer can use the deep
    // link without needing an account or opening any Twitch player here.
    await page.goto(archive);
    await main.getByText("Edit game timestamps").click();
    const firstGame = main.locator('input[name="game0"]');
    await untilHydrated(page, firstGame);
    await firstGame.fill("02:15");
    await main.getByText("Add or edit moments").click();
    await main.locator('input[name="moment0"]').fill("03:40");
    await main.getByRole("button", { name: "Save timestamps" }).click();
    await expect(main.getByRole("link", { name: /Game 1 · 00:02:15/ })).toBeVisible();
    await expect(main.getByRole("link", { name: /Moment 1 · 00:03:40/ })).toBeVisible();

    const povOwner = await db.user.findFirstOrThrow({ where: { streamChannel: null } });
    const povStart = new Date(+airedAt - 60_000);
    const pov = await db.streamChannel.create({ data: {
      userId: povOwner.id, login: "fixture_pov", displayName: "fixture_pov",
      twitchUserId: "765455895", archiveVods: true, announce: false,
      broadcasts: { create: {
        matchId: previous.id, twitchStreamId: "765455896", kind: "pov", startedAt: povStart,
        airedAt: povStart, videoId: "765455897", durationSecs: 7200, chapters: "[90]",
      } },
    } });
    povChannelId = pov.id;
    const recent = await db.broadcast.findFirstOrThrow({ where: { channelId: channel.id, videoId } });
    expect((await request.post("/api/test/cache")).ok()).toBe(true);
    await guest.goto("/watch");
    const latest = publicView.locator('[data-tv-next] a[href^="/watch/archive?match="]');
    await expect(latest).toHaveAttribute("href", `/watch/archive?match=${previous.id}&replays=1#broadcast-${recent.id}`);
    await latest.click();
    const angles = publicView.getByRole("group", { name: "Choose a perspective" });
    await untilHydrated(guest, angles);
    await expect(publicView.getByRole("link", { name: /Moment 1 · 00:03:40/ }))
      .toHaveAttribute("href", "https://www.twitch.tv/videos/" + videoId + "?t=00h03m40s");
    await angles.getByRole("link", { name: /Player POV/ }).click();
    await expect(publicView.getByRole("link", { name: /Game 1 · 00:01:30/ }))
      .toHaveAttribute("href", "https://www.twitch.tv/videos/765455897?t=00h01m30s");
    await expectNoHorizontalOverflow(guest, "Replay angles");
    await angles.getByRole("link", { name: /Commentary/ }).click();
    await expect(replay.first()).toBeVisible();
    // Only an explicit play action starts a Twitch frame. Changing cameras
    // stops the old recording and a phone keeps direct chapter links.
    const frame = publicView.locator('iframe[src*="player.twitch.tv"]');
    await guest.route("https://player.twitch.tv/**", route => route.fulfill({ contentType: "text/html", body: "Replay" }));
    await guest.setViewportSize({ width: 1200, height: 850 });
    await expect(frame).toHaveCount(0);
    await publicView.getByRole("button", { name: /Watch replay/ }).click();
    await expect(frame).toHaveAttribute("src", /video=v765455894&parent=localhost&time=00h00m00s/);
    await publicView.getByRole("link", { name: /Moment 1 · 00:03:40/ }).click();
    await expect(frame).toHaveAttribute("src", /time=00h03m40s/);
    await angles.getByRole("link", { name: /Player POV/ }).click();
    await expect(frame).toHaveCount(0);
    await guest.setViewportSize(viewport);
    const formats = publicView.getByRole("navigation", { name: "TV guide" });
    await formats.getByRole("link", { name: "Clips" }).click();
    await expect(guest).toHaveURL("/watch/archive?type=clips&match=" + previous.id);
    await formats.getByRole("link", { name: "Replays" }).click();
    await expect(guest).toHaveURL("/watch/archive?match=" + previous.id);
    await expect(replay.first()).toBeVisible();
    await page.goto(studio + "#studio-replays");
    await untilHydrated(page, hide);
    await guest.goto("/teams/" + previous.homeTeamId);
    await openPageTab(guest, "Team pages", "Matches");
    await expect(publicView.locator(`a[href="/watch/archive?team=${previous.homeTeamId}"]`)).toBeVisible();
    await guest.goto("/players/" + participant);
    await publicView.locator(`a[href="/watch/archive?player=${participant}"]`).click();
    await expect(replay.first()).toBeVisible();
    await expect(publicView.getByRole("link", { name: /Game 1 · 00:02:15/ }))
      .toHaveAttribute("href", "https://www.twitch.tv/videos/" + videoId + "?t=00h02m15s");
    await hide.click();
    await expect(main.getByRole("button", { name: "Share my replays" })).toBeVisible();
    await guest.reload();
    await expect(replay).toHaveCount(0);

    await availability.click();
    await duration.selectOption("0");
    await save.click();
    await expect.poll(async () => (await settings()).availableUntil).toBeNull();
    await guest.goto(profile);
    await expect(publicView).not.toContainText("Available to cast");
    await guest.goto("/watch/casters?available=1");
    await expect(card).toHaveCount(0);
    // An actual viewer can thank the caster once, then undo it. Only a
    // count belongs on the public profile.
    const fan = await db.user.findUniqueOrThrow({ where: { steamId: "76561190000991002" } });
    await guest.goto("/api/auth/dev?" + new URLSearchParams({
      name: fan.name, steamId: fan.steamId, redirect: profile,
    }));
    const thank = publicView.getByRole("button", { name: "Thank this caster" });
    await untilHydrated(guest, thank);
    await thank.click();
    const undo = publicView.getByRole("button", { name: "Remove thanks" });
    await expect(undo).toBeVisible();
    await page.goto(profile);
    await expect(main).toContainText("1 thanks");
    await expect(main.getByRole("button", { name: "Thank this caster" })).toHaveCount(0);
    await undo.click();
    await expect(thank).toBeVisible();
    expect(await db.casterStar.count({ where: { channelId: channel.id } })).toBe(0);
    checks.forEach(check => check());
  } finally {
    await guest.close();
    if (povChannelId) await db.streamChannel.delete({ where: { id: povChannelId } });
    if (channelId) await db.streamChannel.delete({ where: { id: channelId } });
    expect((await request.post("/api/test/cache")).ok()).toBe(true);
  }
});
