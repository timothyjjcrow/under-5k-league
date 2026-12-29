import { randomUUID } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { expect, test, type APIRequestContext, type Page } from "@playwright/test";
import type { Locator } from "@playwright/test";
import { MID_DB_URL } from "../playwright.midseason.config";
import { openPageTab,
  expectNoHorizontalOverflow,
  trackPageErrors,
  untilHydrated,
} from "./helpers";

// The Captains page (/captains): a captain runs their team from one page with
// the site's own controls. This drives each of them through its real form:
// book a standin from "Needs you", check in, send a ready check, post and
// cancel a scrim, manage a booked scrim (lobby setup, a guest), rename the
// team. Direct writes only stage the suite's own
// two teams and their fixture, and the finally block removes them.
// This suite writes only to the explicitly configured disposable fixture.
const db = new PrismaClient({ datasources: { db: { url: MID_DB_URL } } });
const CHANGE_KEYS = ["resultChangedAt", "publicGameRevision"];
test.use({ actionTimeout: 10_000 });
test.afterAll(async () => {
  await db.$disconnect();
});

type User = { id: string; steamId: string; name: string };
type Fixture = {
  matchId: string;
  homeId: string;
  awayId: string;
  awayCaptain: User;
  homeName: string;
  awayName: string;
  captain: User;
  out: User;
  standin: User;
  teammate: User;
};

async function withFixture(
  request: APIRequestContext,
  run: (f: Fixture) => Promise<void>,
) {
  const suffix = randomUUID();
  const prefix = `captains-browser-${suffix}`;
  const label = suffix.slice(0, 6);
  const season = await db.season.findFirstOrThrow({ where: { isActive: true } });
  const size = season.teamSize;
  const homeId = `${prefix}-home`;
  const awayId = `${prefix}-away`;
  const matchId = `${prefix}-match`;
  const homeName = `Captains Home ${label}`;
  const awayName = `Captains Away ${label}`;
  // Home seats 0..size-1 (0 captains), away seats size..2size-1 (size
  // captains), then one standin.
  const users: User[] = Array.from({ length: size * 2 + 1 }, (_, i) => ({
    id: `${prefix}-user-${i}`,
    steamId: `76561190000993${String(i).padStart(3, "0")}`,
    name: `Captains ${label} player ${i + 1}`,
  }));
  const savedSettings = await db.setting.findMany({
    where: { key: { in: CHANGE_KEYS } },
  });
  try {
    await db.$transaction(async (tx) => {
      await tx.user.createMany({ data: users });
      await tx.team.createMany({
        data: [
          { id: homeId, seasonId: season.id, name: homeName, captainId: users[0].id },
          { id: awayId, seasonId: season.id, name: awayName, captainId: users[size].id },
        ],
      });
      await tx.registration.createMany({
        data: users.map((user, i) => ({
          seasonId: season.id,
          userId: user.id,
          mmr: 2800,
          roles: "4,5",
          type: i === size * 2 ? "STANDIN" : "PLAYER",
        })),
      });
      await tx.teamMember.createMany({
        data: users.slice(0, size * 2).map((user, i) => ({
          seasonId: season.id,
          teamId: i < size ? homeId : awayId,
          userId: user.id,
          isCaptain: i === 0 || i === size,
        })),
      });
      await tx.match.create({
        data: {
          id: matchId,
          seasonId: season.id,
          homeTeamId: homeId,
          awayTeamId: awayId,
          week: 97,
          bestOf: 3,
          status: "SCHEDULED",
          scheduledAt: new Date(Date.now() + 2 * 86400_000),
        },
      });
      // One home player can't make it and has no cover: the thing waiting.
      await tx.matchAvailability.create({
        data: { matchId, userId: users[1].id, status: "OUT" },
      });
    });
    expect((await request.post("/api/test/cache")).ok()).toBe(true);
    await run({
      matchId,
      homeId,
      awayId,
      awayCaptain: users[size],
      homeName,
      awayName,
      captain: users[0],
      out: users[1],
      standin: users[size * 2],
      teammate: users[2],
    });
  } finally {
    await db.$transaction(async (tx) => {
      const ids = users.map((user) => user.id);
      await tx.adminAction.deleteMany({ where: { actorId: { in: ids } } });
      await tx.setting.deleteMany({
        where: { key: { contains: prefix } },
      });
      await tx.match.deleteMany({ where: { id: matchId } });
      await tx.scrim.deleteMany({
        where: { OR: [{ hostTeamId: homeId }, { opponentTeamId: homeId }] },
      });
      await tx.team.deleteMany({ where: { id: { in: [homeId, awayId] } } });
      await tx.user.deleteMany({ where: { id: { in: ids } } });
    });
    try {
      expect((await request.post("/api/test/cache")).ok()).toBe(true);
    } finally {
      await db.$transaction(async (tx) => {
        await tx.setting.deleteMany({ where: { key: { in: CHANGE_KEYS } } });
        if (savedSettings.length) await tx.setting.createMany({ data: savedSettings });
      });
    }
  }
}

async function login(page: Page, user: User, path: string) {
  const params = new URLSearchParams({
    steamId: user.steamId,
    name: user.name,
    redirect: path,
  });
  await page.goto(`/api/auth/dev?${params}`);
}

/** "2026-11-14T19:30" on the browser's own clock, `days` from now. */
async function localInput(page: Page, days: number) {
  return page.evaluate((d) => {
    const at = new Date(Date.now() + d * 24 * 3600_000);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}T${pad(at.getHours())}:00`;
  }, days);
}

/** Open a step of the match if it isn't already. */
async function openStep(step: Locator) {
  await expect(step).toBeVisible();
  if (!(await step.evaluate((el: HTMLDetailsElement) => el.open)))
    await step.locator(":scope > summary").click();
  await expect(step).toHaveJSProperty("open", true);
}

test("a captain runs their team from My Team", async ({ page, request }) => {
  test.setTimeout(120_000);
  await withFixture(request, async (f) => {
    const noErrors = trackPageErrors(page);
    await page.setViewportSize({ width: 1280, height: 900 });
    await login(page, f.captain, "/");
    await expect(page).toHaveURL(/\/$/);

    // The header and Home both lead here.
    const primary = page.locator('header > div nav[aria-label="Primary"]');
    await expect(
      primary.getByRole("link", { name: "My Team", exact: true }),
    ).toHaveAttribute("href", "/my-team");
    const waiting = page.getByRole("region", { name: "Waiting on you" });
    await expect(waiting).toContainText("2 things");
    const homeCover = waiting.getByRole("listitem").filter({ hasText: `${f.out.name} needs a standin` });
    await expect(homeCover).toContainText(`vs ${f.awayName}`);
    await expect(homeCover.getByRole("link")).toHaveAttribute("href", `/standins?match=${f.matchId}`);
    await untilHydrated(page, waiting);
    await waiting.getByRole("link", { name: /^Remind:/ }).click();
    await expect(page).toHaveURL(/\/my-team#needs-you$/);
    const main = page.locator("#main");
    await expect(
      main.getByRole("heading", { level: 1, name: f.homeName, exact: true }),
    ).toBeVisible();
    // The old address still works, and keeps the match it named.
    await page.goto(`/captains?match=${f.matchId}`);
    await expect(page).toHaveURL(new RegExp(`/my-team\\?match=${f.matchId}`));

    // The match is four steps, and each says where it stands while closed.
    const hub = `/standins?match=${f.matchId}`;
    const steps = main.getByRole("list", { name: "This match, step by step" });
    await expect(steps.locator("summary h3")).toHaveText([/Check in$/, /Needs you: Lineup$/, /Kickoff$/, /Lobby and result$/]);
    const checkin = page.locator("#captain-check-in");
    const lineup = page.locator("#step-lineup");
    await expect(checkin).toHaveJSProperty("open", true);
    await expect(lineup.locator("summary")).toContainText("Needs you");
    await untilHydrated(page, steps);
    await openStep(lineup);
    const cover = lineup.getByRole("link", { name: /Find a standin/ });
    await expect(cover).toHaveAttribute("href", hub);
    await cover.click();
    await expect(page).toHaveURL(new RegExp(`/standins\\?match=${f.matchId}$`));
    const standins = page.locator(`#cover-${f.matchId}`);
    await untilHydrated(page, standins);
    await expect(standins.getByRole("link", { name: /My Team/ }))
      .toHaveAttribute("href", `/my-team?match=${f.matchId}#matches`);
    // Nobody has offered yet: the card says to share the game.
    await expect(standins).toContainText("Nobody has said they can play yet.");
    await standins
      .getByRole("combobox", { name: "Standin to bring in", exact: true })
      .selectOption(f.standin.id);
    await standins
      .getByRole("combobox", { name: "Player they cover", exact: true })
      .selectOption(f.out.id);
    await expect(standins).toContainText("Books straight away.");
    await standins.getByRole("button", { name: "Assign standin", exact: true }).click();
    await expect
      .poll(() =>
        db.standinAssignment.count({
          where: {
            matchId: f.matchId,
            teamId: f.homeId,
            standinUserId: f.standin.id,
            replacingUserId: f.out.id,
          },
        }),
      )
      .toBe(1);
    await expect(standins).toContainText(`${f.standin.name} in for ${f.out.name}`);
    await page.goto("/my-team");
    // Cover is sorted, so what's left is who hasn't answered for the match.
    const everyone = await db.teamMember.count({ where: { teamId: f.homeId } });
    await expect(lineup.locator("summary")).toContainText(`${f.standin.name} for ${f.out.name}`);
    await expect(checkin).toHaveJSProperty("open", true);
    await expect(checkin.locator("summary").first()).toContainText("You haven't answered yet");
    await expect(checkin).toContainText(f.teammate.name);
    await expect(checkin).toContainText(f.standin.name);

    // The captain's own check-in.
    await main.getByRole("button", { name: "✓ I'm in", exact: true }).first().click();
    await expect
      .poll(() =>
        db.matchAvailability.findUnique({
          where: { matchId_userId: { matchId: f.matchId, userId: f.captain.id } },
          select: { status: true },
        }),
      )
      .toEqual({ status: "IN" });
    await expect(checkin.locator("summary").first()).toContainText(`You're in · 1 of ${everyone} in`);
    // Once the whole side has answered, nothing is left to do.
    const side = await db.teamMember.findMany({ where: { teamId: f.homeId }, select: { userId: true } });
    const playing = [...side.map((m) => m.userId), f.standin.id]
      .filter((id) => id !== f.captain.id && id !== f.out.id);
    await db.matchAvailability.createMany({
      data: playing.map((userId) => ({ matchId: f.matchId, userId, status: "IN" })),
    });
    await page.reload();
    await expect(checkin.locator("summary").first()).toContainText(`${everyone} of ${everyone} in`);
    await expect(page.getByRole("tab", { name: "Match", exact: true })).toBeVisible();
    await db.matchAvailability.deleteMany({ where: { matchId: f.matchId, userId: { in: playing } } });

    // The public team page leads the captain back here, even at phone width.
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto(`/teams/${f.homeId}`);
    const back = main.getByRole("link", { name: /^My Team/ });
    await expect(back).toHaveAttribute("href", "/my-team");
    await expectNoHorizontalOverflow(page, "own team page");
    // The captain's Share sits in More, whose panel stays on the screen.
    await expect(main.getByRole("button", { name: "Share", exact: true })).toHaveCount(0);
    await main.locator('summary[aria-label="More for this team"]').click();
    const share = main.getByRole("button", { name: "Share", exact: true });
    await expect(share).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Escape");
    await back.click();
    await expect(checkin).toBeVisible();
    const brief = main.locator("summary").filter({ hasText: "Match brief for Discord" });
    await brief.click();
    const draft = main.getByRole("textbox", { name: "Match brief for Discord" });
    await expect(draft).toHaveValue(/<t:\d+:F>/);
    expect(await draft.inputValue()).toContain(`/matches/${f.matchId}>`);
    expect(await draft.inputValue()).not.toContain(f.standin.name);
    await expectNoHorizontalOverflow(page, "captain match brief");
    await brief.click();
    await page.setViewportSize({ width: 1280, height: 900 });

    // Move the match: a ready check sent from here.
    await openStep(page.locator("#step-time"));
    await main.locator("summary").filter({ hasText: "Propose new times" }).click();
    await main.locator('input[name="customTime"]').fill(await localInput(page, 3));
    await main.getByRole("button", { name: "+ Add time" }).click();
    await main.getByRole("button", { name: /^Send ready check/ }).click();
    await expect(
      page.getByText("Ready check sent. Waiting on everyone else"),
    ).toBeVisible();
    expect(
      await db.rescheduleRequest.count({
        where: { matchId: f.matchId, status: "PENDING" },
      }),
    ).toBe(1);

    // Scrims: post a time, see it, cancel it.
    await openPageTab(page, "My Team", "Scrims");
    const scrims = page.locator("#scrims");
    const start = scrims.locator('input[name="scheduledAt"]');
    const epoch = scrims.locator('input[name="scheduledAtTs"]');
    await start.fill(await localInput(page, 2));
    const warning = scrims.getByRole("alert").filter({ hasText: "Too close" });
    await expect(warning.getByRole("link")).toHaveAttribute("href", `/matches/${f.matchId}`);
    await warning.getByRole("button", { name: /^Use / }).click();
    await expect(warning).toHaveCount(0);
    await expect(epoch).toHaveValue(/^\d+$/);
    await expect(scrims.getByText(/League time ·/)).toBeVisible();

    // Keep an exact typed minute on dismissal. On a phone all four quarter
    // hours should be available together, without scrolling a minute wheel.
    const date = (await localInput(page, 4)).slice(0, 10);
    const open = scrims.getByRole("button", { name: "Choose date and time" });
    const picker = page.getByRole("dialog");
    const minutes = picker.getByRole("group", { name: "Minute" });
    await start.fill(`${date}T18:56`);
    await open.click();
    await minutes.getByRole("button", { name: "15", exact: true }).click();
    await page.keyboard.press("Escape");
    await expect(picker).toBeHidden();
    await expect(start).toHaveValue(`${date}T18:56`);
    await expect(epoch).toHaveValue(await page.evaluate(d => String(Date.parse(d + "T18:56")), date));

    await page.setViewportSize({ width: 390, height: 844 });
    await open.click();
    await expect(picker).toBeInViewport({ ratio: 0.99 });
    expect(await picker.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
    await expect(minutes.getByRole("button")).toHaveText(["00", "15", "30", "45"]);
    await expect(minutes).toBeInViewport({ ratio: 0.99 });
    await picker.getByRole("group", { name: "Hour" })
      .getByRole("button", { name: "19", exact: true }).click();
    await minutes.getByRole("button", { name: "45", exact: true }).click();
    await picker.getByRole("button", { name: "Apply" }).click();
    const picked = await page.evaluate(d => Date.parse(d + "T19:45"), date);
    await expect(start).toHaveValue(`${date}T19:45`);
    await expect(epoch).toHaveValue(String(picked));
    expect(await db.scrim.count({ where: { hostTeamId: f.homeId } })).toBe(0);
    await page.setViewportSize({ width: 1280, height: 900 });
    await scrims.getByRole("button", { name: "Post availability", exact: true }).click();
    await expect(
      page.getByText("Scrim availability posted — another captain can claim it."),
    ).toBeVisible();
    const mine = scrims.getByRole("list", { name: "Your scrims" });
    await expect(mine).toContainText("Your open time");
    expect(await db.scrim.count({ where: { hostTeamId: f.homeId, scheduledAt: new Date(picked) } })).toBe(1);
    await expect(mine).toContainText("Waiting for a team");
    page.once("dialog", (dialog) => dialog.accept());
    await mine.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect
      .poll(() =>
        db.scrim.count({ where: { hostTeamId: f.homeId, status: "CANCELLED" } }),
      )
      .toBe(1);
    await expect(scrims.getByRole("list", { name: "Your scrims" })).toHaveCount(0);

    // A booked scrim is run from here too: the other team posted a time and
    // this team claimed it (staged; claiming is the scrims suite's job).
    const season = await db.season.findFirstOrThrow({ where: { isActive: true } });
    const members = await db.teamMember.findMany({
      where: { teamId: { in: [f.homeId, f.awayId] } },
      select: { teamId: true, userId: true, user: { select: { name: true } } },
    });
    const scrim = await db.scrim.create({
      data: {
        seasonId: season.id,
        hostTeamId: f.awayId,
        opponentTeamId: f.homeId,
        createdById: f.awayCaptain.id,
        scheduledAt: new Date(Date.now() + 5 * 86400_000),
        bestOf: 3,
        status: "SCHEDULED",
        participants: {
          create: members.map((m, i) => ({
            teamId: m.teamId,
            userId: m.userId,
            displayName: m.user.name,
            dotaAccountId: 990_000_000 + i,
          })),
        },
      },
    });
    // Only the address's # changes from here, so load the staged scrim.
    await page.goto("/my-team#scrims");
    await page.reload();
    const desk = page.getByTestId("scrim-desk");
    await expect(
      desk.getByRole("heading", { name: `Your scrim vs ${f.awayName}` }),
    ).toBeVisible();
    await expect(desk.getByTestId("scrim-next-step")).toContainText(
      `${f.awayCaptain.name} hosts`,
    );
    await expect(desk.getByRole("heading", { name: "Lobby setup" })).toBeVisible();
    await expect(desk).toContainText("Lobby name");
    await expect(
      page
        .locator("#scrims")
        .getByRole("list", { name: "Your scrims" })
        .getByRole("link", { name: /Open below/ }),
    ).toHaveAttribute(
      "href",
      new RegExp(`/my-team\\?match=${f.matchId}&scrim=${scrim.id}#scrim-desk$`),
    );
    // A casual guest for this side, added and removed without leaving.
    await untilHydrated(page, desk);
    await desk.getByRole("textbox", { name: "Guest name" }).fill("Captains Guest");
    await desk.getByRole("textbox", { name: "Dota or Steam ID" }).fill("123456789");
    await desk.getByRole("button", { name: "Add casual guest", exact: true }).click();
    const guests = () =>
      db.scrimParticipant.count({
        where: { scrimId: scrim.id, teamId: f.homeId, guest: true },
      });
    await expect.poll(guests).toBe(1);
    await expect(desk).toContainText("Captains Guest");
    page.once("dialog", (dialog) => dialog.accept());
    await desk.getByRole("button", { name: "Remove", exact: true }).click();
    await expect.poll(guests).toBe(0);
    // The fallback for a game that didn't record is here as well, folded
    // away while a ticketed season's games still record by themselves.
    const missing = desk.locator("summary").filter({ hasText: "Game missing?" });
    if (await missing.count()) await missing.click();
    await expect(
      desk.getByRole("button", { name: "Search for games", exact: true }),
    ).toBeVisible();

    // The team: rename it with the team page's own form.
    const renamed = `${f.homeName} Renamed`;
    await openPageTab(page, "My Team", "Manage");
    const team = page.locator("#team");
    await team
      .getByRole("textbox", { name: `Name for ${f.homeName}`, exact: true })
      .fill(renamed);
    await team.getByRole("button", { name: "Save team", exact: true }).click();
    await expect
      .poll(() =>
        db.team.findUniqueOrThrow({ where: { id: f.homeId }, select: { name: true } }),
      )
      .toEqual({ name: renamed });
    await expect(main.getByRole("heading", { level: 1 })).toHaveText(renamed);

    // A phone: the dock's team tab opens it, and every tab fits.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/my-team");
    const dock = page.getByRole("navigation", { name: "Quick navigation" });
    await expect(
      dock.getByRole("link", { name: "My Team", exact: true }),
    ).toHaveAttribute("aria-current", "page");
    for (const [label, hash] of [["Roster", "roster"], ["Scrims", "scrims"], ["Manage", "team"], [/^Match/, "matches"]] as const) {
      await openPageTab(page, "My Team", label);
      await expect(page).toHaveURL(new RegExp(`#${hash}$`));
      await expect(main.locator(`#${hash}`)).toBeInViewport();
      await expectNoHorizontalOverflow(page, `My Team ${label} at 390px`);
    }
    // Prep is a page of its own in the same bar.
    await main.getByRole("link", { name: "Prep", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/teams/${f.homeId}/room`));
    await expect(main.getByRole("navigation", { name: "My Team" }).getByText("Prep", { exact: true }))
      .toHaveAttribute("aria-current", "page");
    await expectNoHorizontalOverflow(page, "Prep at 390px");
    noErrors();
  });
});

test("a player runs their own week from My Team, without the captain's tools", async ({
  page,
  request,
}) => {
  await withFixture(request, async (f) => {
    const noErrors = trackPageErrors(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await login(page, f.teammate, "/");
    await expect(page).toHaveURL(/\/$/);
    // Two days out, with nothing else to answer: the next match, no card.
    await expect(page.getByText(/Your next match · /)).toBeVisible();
    await expect(page.getByRole("region", { name: "Waiting on you" })).toHaveCount(0);
    await page.getByRole("navigation", { name: "Quick navigation" })
      .getByRole("link", { name: "My Team", exact: true }).click();
    await expect(page).toHaveURL(/\/my-team$/);
    const main = page.locator("#main");
    await expect(main.getByRole("heading", { level: 1, name: f.homeName, exact: true })).toBeVisible();
    await expect(main.getByRole("tablist", { name: "My Team" }).getByRole("tab"))
      .toHaveText(["Match", "Roster", "Scrims"]);
    const checkin = page.locator("#captain-check-in");
    await expect(checkin).toHaveJSProperty("open", true);
    await untilHydrated(page, checkin);
    await checkin.getByRole("button", { name: "✓ I'm in", exact: true }).click();
    await expect
      .poll(() => db.matchAvailability.findUnique({
        where: { matchId_userId: { matchId: f.matchId, userId: f.teammate.id } }, select: { status: true },
      }))
      .toEqual({ status: "IN" });
    await expect(checkin.locator("summary").first()).toContainText("You're in");
    // Nothing a captain does is offered.
    await openStep(page.locator("#step-lineup"));
    await expect(main.getByRole("link", { name: /Find a standin/ })).toHaveCount(0);
    await openStep(page.locator("#step-time"));
    await expect(main.locator("summary").filter({ hasText: "Propose new times" })).toHaveCount(0);
    await openStep(page.locator("#match-report"));
    await expect(main.getByRole("heading", { name: "Report your result" })).toHaveCount(0);
    await openPageTab(page, "My Team", "Scrims");
    await expect(main.getByRole("button", { name: "Post availability" })).toHaveCount(0);
    await expectNoHorizontalOverflow(page, "a player's My Team");
    noErrors();
  });
});

test("a signed-out visitor is sent to sign in first", async ({ page }) => {
  await page.goto("/captains");
  await expect(page).toHaveURL(/\/login\?next=(%2F|\/)my-team/);
});

test("private availability powers a captain's existing ready check without auto voting", async ({ page, request }) => {
  test.setTimeout(100_000);
  expect(MID_DB_URL.startsWith("file:") && MID_DB_URL.endsWith("/e2e-fixture.db")).toBe(true);
  await withFixture(request, async f => {
    const check = trackPageErrors(page);
    const main = page.locator("#main");
    const editor = main.locator("[data-time-editor]");
    const day = main.locator('[data-time-day="1"]');
    await page.setViewportSize({ width: 320, height: 800 });
    await page.goto("/me/availability");
    await expect(page).toHaveURL(url => url.pathname === "/login" && url.searchParams.get("next") === "/me/availability");
    await login(page, f.teammate, "/me");
    await main.getByRole("navigation", { name: "Account pages" }).getByRole("link", { name: "Availability" }).click();
    await untilHydrated(page, editor);
    await main.locator("[data-time-zone]").selectOption("America/New_York");
    await day.locator("[data-time-add]").click();
    await day.locator('[data-time-start="0"]').selectOption("990");
    await day.locator("[data-time-copy]").click();
    await day.locator('[data-time-target="2"]').click();
    await day.locator("[data-time-apply]").click();
    await main.locator("[data-time-date]").fill("2010-08-19");
    await main.locator("[data-time-out]").click();
    await expect(editor.getByRole("alert")).toContainText("Choose today or a future date");
    const exception = main.locator("[data-time-date]");
    await exception.fill("2030-08-18");
    await editor.getByRole("button", { name: "Choose date" }).click();
    const calendar = page.getByRole("dialog");
    await expect(calendar).toBeInViewport({ ratio: 0.99 });
    await expect(calendar.getByRole("group", { name: "Minute" })).toHaveCount(0);
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("Enter");
    await calendar.getByRole("button", { name: "Apply" }).click();
    await expect(exception).toHaveValue("2030-08-19");
    await main.locator("[data-time-out]").click();
    const preview = main.locator("[data-hours-preview]");
    await preview.locator("summary").click();
    await expect(preview.locator("[data-hours-start]").first()).toBeVisible();
    await preview.locator("[data-hours-format]").selectOption("7");
    await expect(preview.getByRole("status")).toContainText("No full Bo7 fits");
    await preview.locator("[data-hours-format]").selectOption("3");
    await expectNoHorizontalOverflow(page, "availability on a phone");
    page.once("dialog", dialog => dialog.dismiss());
    await main.getByRole("link", { name: "Away dates" }).click();
    await expect(page).toHaveURL(url => url.pathname === "/me/availability");
    await expect(day.locator('[data-time-start="0"]')).toHaveValue("990");
    await main.locator("[data-hours-save]").click();
    await expect(main.locator('[data-hours-state="enabled"]')).toBeVisible();
    await page.reload();
    await expect(main.locator('[data-time-day="2"] [data-time-start="0"]')).toHaveValue("990");
    await expect(main.locator('[data-time-exception="2030-08-19"]')).toBeVisible();
    await expect(main.locator("[data-time-zone]")).toHaveValue("America/New_York");

    // Another tab edited Tuesday while this tab changed Monday.
    const where = { userId: f.teammate.id };
    const other = JSON.parse((await db.playerPlayTimes.findUniqueOrThrow({ where })).content);
    other.week[2][0].start = 960;
    await db.playerPlayTimes.update({ where, data: { revision: randomUUID(), content: JSON.stringify(other) } });
    await day.locator('[data-time-start="0"]').selectOption("930");
    await main.locator("[data-hours-save]").click();
    const review = main.locator("[data-hours-conflict]");
    await expect(review).toContainText("Monday");
    await expect(review).toContainText("Tuesday");
    await expectNoHorizontalOverflow(page, "availability conflict on a phone");
    await review.locator("[data-hours-combine]").click();
    await expect(day.locator('[data-time-start="0"]')).toHaveValue("930");
    await expect(main.locator('[data-time-day="2"] [data-time-start="0"]')).toHaveValue("960");
    expect(JSON.parse((await db.playerPlayTimes.findUniqueOrThrow({ where })).content)).toEqual(other);
    await main.locator("[data-hours-save]").click();
    await expect(main.locator("[data-hours-message]")).toContainText("Your availability is saved");
    await page.reload();
    await expect(day.locator('[data-time-start="0"]')).toHaveValue("930");
    await expect(main.locator('[data-time-day="2"] [data-time-start="0"]')).toHaveValue("960");
    page.once("dialog", d => d.accept());
    await main.locator("[data-hours-clear]").click();
    await expect(main.locator('[data-hours-state="off"]')).toBeVisible();
    expect(await db.playerPlayTimes.count({ where: { userId: f.teammate.id } })).toBe(0);

    const shared = JSON.stringify({ zone: "Pacific/Chatham", exceptions: [],
      week: Array.from({ length: 7 }, () => [{ start: 0, end: 1440 }]) });
    await db.playerPlayTimes.createMany({ data: [f.captain, f.out, f.teammate, f.awayCaptain].map(u => ({
      userId: u.id, revision: randomUUID(), content: shared,
    })) });
    await page.goto("/matches/" + f.matchId);
    await expect(main.locator("[data-overlap-picks]")).toHaveCount(0);
    expect(await page.content()).not.toContain("Pacific/Chatham");
    await login(page, f.captain, "/captains?match=" + f.matchId);
    await openStep(page.locator("#step-time"));
    const toggle = main.locator("summary").filter({ hasText: "Propose new times" });
    await untilHydrated(page, toggle);
    await toggle.click();
    const overlaps = main.locator("[data-overlap-picks]");
    await expect(overlaps).toBeVisible();
    expect(await page.content()).not.toContain("Pacific/Chatham");
    await overlaps.locator("[data-overlap-top]").click();
    const offered = await overlaps.locator('[data-overlap-slot][aria-pressed="true"]').evaluateAll(nodes =>
      nodes.map(n => Number(n.getAttribute("data-overlap-slot"))).sort((a, b) => a - b));
    expect(offered).toHaveLength(3);
    await expectNoHorizontalOverflow(page, "ready-check overlap picks");
    expect(await db.rescheduleRequest.count({ where: { matchId: f.matchId } })).toBe(0);
    await main.getByRole("button", { name: /^Send ready check/ }).click();
    await expect(page.getByText("Ready check sent. Waiting on everyone else")).toBeVisible();
    const sent = await db.rescheduleRequest.findFirstOrThrow({ where: { matchId: f.matchId, status: "PENDING" },
      include: { votes: true } });
    expect(JSON.parse(sent.options!)).toEqual(offered);
    expect(sent.votes.filter(v => v.userId !== f.captain.id)).toHaveLength(0);
    check();
  });
});
