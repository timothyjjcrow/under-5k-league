import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { test, expect } from "@playwright/test";
import { MID_DB_URL } from "../playwright.midseason.config";
import { LEAGUE_CONFIG } from "../src/lib/league-config";
import { expectNoHorizontalOverflow, trackPageErrors, untilHydrated } from "./helpers";

const db = new PrismaClient({ datasources: { db: { url: MID_DB_URL } } });
test.afterAll(async () => { await db.$disconnect(); });

test("an upcoming cast accepts interest without promoting any channel before it goes live", async ({
  page, browser, baseURL, request,
}) => {
  test.setTimeout(120_000);
  expect(MID_DB_URL).toBe(`file:${path.resolve(__dirname, "../prisma/e2e-fixture.db")}`);
  const caster = await db.user.findUniqueOrThrow({ where: { steamId: "76561190000991003" } });
  const fan = await db.user.findUniqueOrThrow({ where: { steamId: "76561190000991002" } });
  const match = await db.match.findFirstOrThrow({
    where: { season: { isActive: true }, status: "SCHEDULED", phase: "REGULAR", forfeit: false },
    orderBy: { id: "asc" },
    include: { homeTeam: true, awayTeam: true },
  });
  const matchPath = "/matches/" + match.id;
  const planPath = matchPath + "#cast-plans";
  const guest = await browser.newPage({ baseURL });
  const viewer = await browser.newPage({ baseURL, viewport: { width: 375, height: 812 } });
  const errors = [page, guest, viewer].map(trackPageErrors);
  const noTwitch = async () => expect(guest.locator('a[href*="twitch.tv/"],iframe[src*="twitch.tv/"]')).toHaveCount(0);
  const studio = "/watch/studio?match=" + match.id;
  const plan = page.locator(`[data-plan-choice="${match.id}"]`);
  const upcoming = "/watch?tab=upcoming&match=" + match.id + "#tv-plan-" + match.id;
  const card = viewer.locator(`[data-tv-plan="${match.id}"]`);
  const watch = viewer.locator("#main #cast-plans");
  const guestPlan = guest.locator("#main #cast-plans");
  const tvTitle = `${LEAGUE_CONFIG.name} TV`;
  const homeTv = guest.getByRole("region", { name: tvTitle, exact: true });
  const homeCast = homeTv.locator(`a[href="${planPath}"]`);
  const signup = homeTv.getByRole("link", { name: "Plan a stream" });
  const login = (user: typeof caster) => "/api/auth/dev?" + new URLSearchParams({
    steamId: user.steamId, name: user.name, redirect: planPath,
  });
  let channelId: string | undefined;
  try {
    const kickoff = new Date(Date.now() + 2 * 60 * 60_000);
    await db.match.update({ where: { id: match.id }, data: { scheduledAt: kickoff } });
    expect((await request.post("/api/test/cache")).ok()).toBe(true);
    await page.goto(login(caster));
    const volunteer = page.locator("#main #cast-plans").getByRole("link", { name: /Volunteer to cast/ });
    await expect(volunteer).toHaveAttribute("href", studio);
    await expect(page.locator("#main #streams")).toHaveCount(0);
    await volunteer.click();
    await expect(page).toHaveURL(studio);
    await expect(page.getByRole("link", { name: "Connect Twitch" })).toHaveAttribute(
      "href", "/api/auth/twitch?studio=1&match=" + match.id,
    );
    const channel = await db.streamChannel.create({ data: {
      userId: caster.id, login: "fixture_unadvertised", displayName: "Fixture Unadvertised",
      twitchUserId: "765455200", announce: false,
    } });
    channelId = channel.id;
    await page.reload();
    const type = plan.getByRole("combobox", { name: "Planned stream type" });
    await untilHydrated(page, type);
    await type.selectOption("pov");
    await plan.getByRole("button", { name: "Volunteer to cast" }).click();
    await expect(plan).toContainText(caster.name + " · Player POV");
    await guest.goto("/");
    await expect(homeCast).toContainText(caster.name + " · Player POV");
    await expect(homeCast).toContainText(match.homeTeam.name);
    await expect(homeCast).toContainText(match.awayTeam.name);
    await expect(homeCast.locator("time")).toHaveAttribute("datetime", kickoff.toISOString());
    await expect(homeTv.getByRole("link", { name: tvTitle, exact: true })).toHaveAttribute("href", "/watch");
    await expect(guest.locator("#streams")).toHaveCount(0);
    await expect(homeTv).not.toContainText(channel.login);
    await noTwitch();
    const backup = plan.getByRole("checkbox", { name: "Backup only" });
    await backup.check();
    await plan.getByRole("button", { name: "Update plan" }).click();
    await expect(plan).toContainText(caster.name + " · Player POV · Backup");
    await guest.goto(planPath);
    await expect(guestPlan).toContainText("Player POV · Backup");
    await viewer.goto(login(fan));
    await viewer.goto(upcoming);
    const ask = card.getByRole("button", { name: "Request coverage" });
    await untilHydrated(viewer, ask);
    await ask.click();
    await expect(card).toContainText("1 interested");
    await expect(viewer).toHaveURL(upcoming);
    await expectNoHorizontalOverflow(viewer, "TV request coverage");
    await guest.goto(upcoming);
    const requested = guest.locator(`[data-tv-requested="${match.id}"]`);
    await expect(requested).toContainText("Primary caster needed · 1 interested");
    await expect(requested).toContainText("Backup coverage from " + caster.name);
    await expect(requested.getByRole("link", { name: /Volunteer to cast/ })).toHaveAttribute("href", studio);
    await expect(requested.getByRole("link", { name: /Sign in to request coverage/ })).toHaveAttribute("href",
      "/login?next=" + encodeURIComponent(upcoming));
    await guest.goto("/watch");
    await expect(guest.getByText(/^Next planned broadcast/)).toHaveCount(0);
    await noTwitch();
    await guest.goto("/");
    const requestCard = homeTv.locator(`[data-requested-stream="${match.id}"]`);
    await expect(requestCard).toHaveAttribute("href", studio);
    await expect(requestCard).toContainText("Needs a streamer · 1 interested");
    await expect(requestCard).toContainText("Backup coverage from " + caster.name);
    await guest.goto("/schedule?week=cast&team=all#fixtures");
    await expect(guest.locator(`#main a[href="${planPath}"]`).first()).toContainText("Backup only");
    await viewer.goto("/schedule?week=" + match.week + "&team=all#fixtures");
    const matchCard = viewer.locator("[data-broadcast-toggle='" + match.id + "']").first();
    await untilHydrated(viewer, matchCard);
    await matchCard.click();
    const scheduleOptions = viewer.locator(`[data-schedule-broadcast="${match.id}"]`).first();
    await scheduleOptions.getByRole("button", { name: "Remove interest" }).click();
    await expect(scheduleOptions.getByRole("button", { name: "Request coverage" })).toBeVisible();
    await expectNoHorizontalOverflow(viewer, "Schedule broadcast options");
    await viewer.goto(planPath);
    await expect(watch).toContainText("0 interested");
    await backup.uncheck();
    await type.selectOption("commentary");
    await plan.getByRole("button", { name: "Update plan" }).click();
    await expect(plan).toContainText(caster.name + " · Commentary");
    await expect(plan.getByRole("button", { name: "Cancel plan" })).toBeVisible();
    await expect(plan.getByRole("link", { name: "Set up OBS" })).toHaveAttribute("href", "#studio-obs");
    await expect(plan.locator("time").last()).toHaveAttribute("datetime", new Date(kickoff.getTime() - 3_600_000).toISOString());

    await guest.goto("/");
    await homeCast.click();
    await expect(guest).toHaveURL(planPath);
    await expect(guestPlan).toContainText(caster.name + " · Commentary");
    await expect(guestPlan.getByRole("link", { name: /^Sign in/ })).toHaveAttribute("href", "/login?next=" + encodeURIComponent(planPath));
    await noTwitch();
    await guest.goto("/watch?plans=mine#tv-schedule");
    await expect(guest.locator("[data-tv-no-plans] a")).toHaveAttribute("href",
      "/login?next=" + encodeURIComponent("/watch?plans=mine#tv-schedule"));
    // The viewer already has this match open from the backup-only case.
    // A same-document hash navigation would keep the old planning form.
    await viewer.reload();
    const interest = watch.getByRole("button", { name: "I’m interested" });
    await untilHydrated(viewer, interest);
    await interest.click();
    await expect(watch).toContainText("1 interested");
    const where = { matchId_userId: { userId: fan.id, matchId: match.id } };
    expect((await db.castInterest.findUniqueOrThrow({ where })).reminderDiscordId).toBeNull();
    if (process.env.MID_CAST_REMINDERS === "1") {
      if (!fan.discordId) {
        await expect(watch.getByRole("link", { name: "Link Discord for reminders" })).toBeVisible();
        await db.user.update({ where: { id: fan.id }, data: { discordId: "951640330180070400" } });
        await viewer.reload();
      }
      const remind = watch.getByRole("button", { name: "Remind me at kickoff" });
      await untilHydrated(viewer, remind);
      await remind.click();
      const cancel = watch.getByRole("button", { name: "Cancel kickoff reminder" });
      await expect(cancel).toBeVisible();
      expect((await db.castInterest.findUniqueOrThrow({ where })).reminderDiscordId).toBe(fan.discordId ?? "951640330180070400");
      viewer.once("dialog", dialog => dialog.dismiss());
      await watch.getByRole("button", { name: "Remove interest" }).click();
      await expect(cancel).toBeVisible();
      await cancel.click();
      await expect(remind).toBeVisible();
      await watch.getByRole("button", { name: "Notify me when live" }).click();
      const live = watch.getByRole("button", { name: "Cancel live alert" });
      await expect(live).toBeVisible();
      expect((await db.castInterest.findUniqueOrThrow({ where })).liveDiscordId).toBe(fan.discordId ?? "951640330180070400");
      await live.click();
      await expect(watch.getByRole("button", { name: "Notify me when live" })).toBeVisible();
      expect((await db.castInterest.findUniqueOrThrow({ where })).reminderDiscordId).toBeNull();
    }
    await expectNoHorizontalOverflow(viewer, "cast interest");
    await viewer.goto("/watch#tv-schedule");
    const myPlans = viewer.getByRole("button", { name: /^My plans/ });
    await untilHydrated(viewer, myPlans);
    await myPlans.click();
    await expect(myPlans).toHaveAttribute("aria-pressed", "true");
    await expect(viewer.locator(`[data-tv-plan="${match.id}"]`)).toContainText("Following");
    await expectNoHorizontalOverflow(viewer, "TV broadcast filters");
    await viewer.goto(planPath);
    await guest.goto("/watch?tab=upcoming");
    await expect(guest.getByRole("button", { name: /^My plans/ })).toHaveCount(0);
    const planned = guest.getByRole("button", { name: /^Planned casts/ });
    await untilHydrated(guest, planned);
    await planned.click();
    await expect(planned).toHaveAttribute("aria-pressed", "true");
    // The next-broadcast card and the guide must agree on the viewer's clock.
    const kickoffTime = `time[datetime="${kickoff.toISOString()}"]`;
    const localKickoff = await guest.evaluate(ts => new Date(ts).toLocaleString(undefined, {
      weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
    }), kickoff.getTime());
    await expect(guest.locator("#tv-schedule").locator(kickoffTime)).toHaveText(localKickoff);
    await guest.goto("/watch");
    await expect(guest.getByText(/^Next planned broadcast/).locator("..").locator(kickoffTime)).toHaveText(localKickoff);
    await expect(guest.getByRole("timer", { name: /^Kickoff/ })).toBeVisible();
    await expect(guest.getByText(/^Next planned broadcast/).locator("..").getByRole("link", { name: /^Sign in/ }))
      .toHaveAttribute("href", "/login?next=" + encodeURIComponent(upcoming));
    await expect(requested).toHaveCount(0);
    await guest.setViewportSize({ width: 375, height: 812 });
    await guest.goto("/");
    await expect(homeCast).toContainText(caster.name + " · Commentary");
    await expect(homeCast).toContainText("1 interested");
    await expectNoHorizontalOverflow(guest, "Upcoming streams on Home");
    await signup.click();
    await expect(guest).toHaveURL("/watch#tv-schedule");
    await expect(guest.locator("#tv-schedule")).toBeInViewport();
    const tv = guest.locator(`[data-tv-plan="${match.id}"]`);
    await expect(tv).toContainText(caster.name + " (Commentary)");
    await expect(tv).toContainText("1 interested");
    await noTwitch();
    await guest.goto("/schedule?week=" + match.week + "&team=all#fixtures");
    const row = guest.locator(`#main a[href="${planPath}"]`).first();
    await expect(row).toContainText(caster.name);
    await expect(row).toContainText("1 interested");
    await noTwitch();
    await watch.getByRole("button", { name: "Remove interest" }).click();
    await expect(watch).toContainText("0 interested");
    await db.match.update({ where: { id: match.id }, data: { scheduledAt: new Date(Date.now() + 30 * 60_000) } });
    expect((await request.post("/api/test/cache")).ok()).toBe(true);
    await page.reload();
    const sharing = page.locator(`[data-stream-choice="${match.id}"]`);
    await expect(sharing.getByRole("combobox", { name: "Stream type", exact: true })).toHaveValue("commentary");
    await expect(sharing.getByRole("button", { name: "Share this match" })).toBeVisible();
    expect((await db.streamChannel.findUniqueOrThrow({ where: { id: channel.id } })).matchId).toBeNull();
    await plan.getByRole("button", { name: "Cancel plan" }).click();
    await expect(plan.getByRole("button", { name: "Volunteer to cast" })).toBeVisible();
    await guest.goto(planPath);
    await expect(guestPlan).not.toContainText(caster.name);
    await noTwitch();
    await guest.goto("/");
    await expect(signup).toBeVisible();
    await expect(homeCast).toHaveCount(0);
    await expect(homeTv).not.toContainText(caster.name);
    errors.forEach((check) => check());
  } finally {
    await guest.close();
    await viewer.close();
    await db.castInterest.deleteMany({ where: { matchId: match.id, userId: fan.id } });
    if (channelId) await db.streamChannel.delete({ where: { id: channelId } });
    await db.user.update({ where: { id: fan.id }, data: { discordId: fan.discordId } });
    await db.match.update({ where: { id: match.id }, data: { scheduledAt: match.scheduledAt } });
    await request.post("/api/test/cache");
  }
});
