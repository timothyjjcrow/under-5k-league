import { expect, test } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import path from "node:path";
import { trackPageErrors, untilHydrated } from "../e2e-mid/helpers";

// The roll call (Tim, 2026-10-20), in a real browser: an admin opens it on
// /admin, a signed-up player sees the season's match night on their own
// clock on Home, taps "I'm in", and lands in the "Locked in" list; closing it
// takes the card off Home. Everything is put back at the end, so the specs
// after this one see the Home they expect.

// Explicitly pinned to Playwright's disposable database, never an .env URL.
const db = new PrismaClient({
  datasources: { db: { url: `file:${path.resolve("prisma/e2e.db")}` } },
});

const EUROPE = process.env.NEXT_PUBLIC_LEAGUE_REGION === "eu";
// The night as each league's pages print it, and a viewer an hour or three
// away from the league's clock, so the card has something to convert.
const NIGHT = EUROPE ? "Saturdays at 20:00 Berlin time" : "Saturdays at 2:00 PM Pacific time";
const VIEWER_ZONE = EUROPE ? "Europe/London" : "America/New_York";
const YOUR_TIME = EUROPE
  ? "That's Saturday at 19:00 in your local time (London)."
  : "That's Saturday at 5 PM in your local time (Eastern).";
// A seeded player (prisma/seed.ts), signed up for the season.
const PLAYER = { name: "Dendi", steamId: "7656119800001002" };
const ADMIN_LOGIN = "/api/auth/dev?name=Admin&steamId=76561190000000001&admin=1";

test.use({ timezoneId: VIEWER_ZONE });
test.afterAll(async () => {
  await db.$disconnect();
});

test("an admin opens the roll call and a player locks in for the match night from Home", async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const season = await db.season.findFirstOrThrow({ where: { isActive: true } });
  await db.rollCallAnswer.deleteMany({ where: { seasonId: season.id } });
  await db.season.update({
    where: { id: season.id },
    data: { matchSchedule: NIGHT, rollCallOpenedAt: null },
  });
  const player = await browser.newContext({ timezoneId: VIEWER_ZONE });
  try {
    const assertAdminErrors = trackPageErrors(page);
    page.on("dialog", (dialog) => dialog.accept());
    // Follow the actual deep link. Setting details.open directly can race
    // hydration and makes the test pass even if the link stops working.
    await page.goto(`${ADMIN_LOGIN}&redirect=${encodeURIComponent("/admin/season#adm-roll-call")}`);
    const section = page.locator("#adm-roll-call");
    await expect(section).toHaveJSProperty("open", true);
    await expect(section).toBeInViewport();
    await section.getByRole("button", { name: "Open the roll call", exact: true }).click();
    await expect(page.getByText(/^Roll call open:/)).toBeVisible();
    await expect(section.getByRole("button", { name: "Close the roll call" })).toBeVisible();

    const home = await player.newPage();
    const assertPlayerErrors = trackPageErrors(home);
    await home.goto(
      `/api/auth/dev?name=${PLAYER.name}&steamId=${PLAYER.steamId}&redirect=${encodeURIComponent("/#roll-call")}`,
    );
    const card = home.locator("#roll-call");
    await expect(card.getByRole("heading", { name: `Are you in for ${season.name}?` })).toBeVisible();
    await expect(card).toContainText(`Match night is ${NIGHT}.`);
    await expect(card.getByText(YOUR_TIME)).toBeVisible();
    const notYet = card.getByRole("heading", { name: /^Not yet/ }).locator("..");
    await expect(notYet.getByRole("link", { name: PLAYER.name })).toBeVisible();

    await card.getByRole("button", { name: "I'm in, lock me in" }).click();
    await expect(home.getByText(`You're in. Match night is ${NIGHT}. See you on the first one.`)).toBeVisible();
    await expect(card.getByText("You're locked in")).toBeVisible();
    const lockedIn = card.getByRole("heading", { name: /^Locked in/ }).locator("..");
    await expect(lockedIn.getByRole("link", { name: PLAYER.name })).toBeVisible();
    await expect(card.getByRole("progressbar", { name: "Players in" })).toHaveAttribute(
      "aria-valuenow",
      "1",
    );
    await expect
      .poll(async () => db.rollCallAnswer.count({ where: { seasonId: season.id } }))
      .toBe(1);

    // On a phone, nothing scrolls sideways.
    await home.setViewportSize({ width: 390, height: 844 });
    await home.reload();
    await expect(card.getByText("You're locked in")).toBeVisible();
    expect(
      await home.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBe(0);

    // The admin sees the answer, and closing takes the card off Home.
    await page.reload();
    await expect(section).toContainText(/1 of \d+ players are in/);
    // On reload the server already shows the count and expanded section.
    // Wait for the confirmation and submit handlers before clicking.
    const close = section.getByRole("button", { name: "Close the roll call", exact: true });
    await untilHydrated(page, close);
    await close.click();
    await expect(page.getByText(/^Roll call closed\./)).toBeVisible();
    await home.reload();
    await expect(home.getByRole("heading", { name: /^Are you in for/ })).toHaveCount(0);

    assertAdminErrors();
    assertPlayerErrors();
  } finally {
    await player.close();
    await db.rollCallAnswer.deleteMany({ where: { seasonId: season.id } });
    await db.season.update({
      where: { id: season.id },
      data: { matchSchedule: season.matchSchedule, rollCallOpenedAt: null },
    });
  }
});

// The draft line (Tim, 2026-12-01: first come, first served): with captains
// set, the roll call numbers the players in the order they locked in, the
// first one per seat are the draft, and Start draft waits for every captain.
test("with captains set, the roll call is the draft line: places, captains and the Start gate", async ({
  page,
  browser,
}) => {
  test.setTimeout(120_000);
  const season = await db.season.findFirstOrThrow({ where: { isActive: true } });
  const [puppey, miracle, ceb] = await Promise.all(
    ["Puppey", "Miracle", "Ceb"].map((name) => db.user.findFirstOrThrow({ where: { name } })),
  );
  await db.rollCallAnswer.deleteMany({ where: { seasonId: season.id } });
  await db.season.update({
    where: { id: season.id },
    data: { matchSchedule: NIGHT, rollCallOpenedAt: new Date() },
  });
  const teams = [];
  for (const [order, captain] of [puppey, miracle].entries()) {
    const team = await db.team.create({
      data: { seasonId: season.id, name: `${captain.name}'s Line Team`, captainId: captain.id, draftOrder: order },
    });
    await db.teamMember.create({
      data: { seasonId: season.id, teamId: team.id, userId: captain.id, isCaptain: true, price: 0 },
    });
    teams.push(team);
  }
  // One captain and one player are already in, a minute apart.
  const t0 = Date.now() - 120_000;
  await db.rollCallAnswer.create({
    data: { seasonId: season.id, userId: miracle.id, matchNight: NIGHT, answeredAt: new Date(t0) },
  });
  await db.rollCallAnswer.create({
    data: { seasonId: season.id, userId: ceb.id, matchNight: NIGHT, answeredAt: new Date(t0 + 60_000) },
  });
  const player = await browser.newContext({ timezoneId: VIEWER_ZONE });
  try {
    const home = await player.newPage();
    const assertPlayerErrors = trackPageErrors(home);
    await home.goto(
      `/api/auth/dev?name=${PLAYER.name}&steamId=${PLAYER.steamId}&redirect=${encodeURIComponent("/#roll-call")}`,
    );
    const card = home.locator("#roll-call");
    await expect(card).toContainText("First come, first served: the first 8 players to lock in go into the draft.");
    await expect(card).toContainText("Captains: 1 of 2 in");
    await expect(card.getByText("7 of 8 draft spots left.")).toBeVisible();

    await card.getByRole("button", { name: "I'm in, lock me in" }).click();
    await expect(card.getByText("You're #2 of 8: you're in the draft.")).toBeVisible();
    const inDraft = card.getByRole("heading", { name: /^In the draft/ }).locator("..");
    await expect(inDraft.getByRole("link", { name: `1. ${ceb.name}` })).toBeVisible();
    await expect(inDraft.getByRole("link", { name: `2. ${PLAYER.name}` })).toBeVisible();
    await expect(card.getByRole("progressbar", { name: "Draft spots taken" })).toHaveAttribute(
      "aria-valuenow",
      "2",
    );
    const lookup = card.getByRole("searchbox", { name: "Find a player" });
    await lookup.fill(PLAYER.name);
    await expect(inDraft.getByRole("link")).toHaveCount(1);
    await expect(inDraft.getByRole("link", { name: `2. ${PLAYER.name}` })).toBeVisible();
    await lookup.fill("absent-player-for-test");
    await expect(card.getByText(/No players found/)).toBeVisible();
    await card.getByRole("button", { name: "My spot" }).click();
    await expect(inDraft.getByRole("link", { name: `2. ${PLAYER.name}` })).toBeVisible();
    await card.getByRole("button", { name: "My spot" }).click();
    await expect(inDraft.getByRole("link")).toHaveCount(2);
    // Captains sit on their own row, never in the numbered line.
    const captains = card.getByRole("heading", { name: "Captains: 1 of 2 in" }).locator("..");
    await expect(captains.getByRole("link", { name: miracle.name })).toBeVisible();
    await expect(captains.getByRole("link", { name: puppey.name })).toBeVisible();
    await expect(inDraft.getByRole("link", { name: new RegExp(miracle.name) })).toHaveCount(0);

    await home.setViewportSize({ width: 390, height: 844 });
    await home.reload();
    await expect(card.getByText("You're #2 of 8: you're in the draft.")).toBeVisible();
    expect(
      await home.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      ),
    ).toBe(0);

    // The admin's Draft card waits for the captain who hasn't locked in.
    const assertAdminErrors = trackPageErrors(page);
    await page.goto(`${ADMIN_LOGIN}&redirect=${encodeURIComponent("/admin/season")}`);
    await expect(page.getByText(`Start waits for ${puppey.name}: they tap I'm in on Home.`)).toBeVisible();
    await expect(page.getByRole("button", { name: "Start draft", exact: true })).toBeDisabled();
    await expect(page.getByText(/Player pool:.*the roll call's draft line, first come, first served/)).toBeVisible();
    await page.goto("/admin");
    const next = page.getByRole("region", { name: "Next step" });
    await expect(next.getByText(/Waiting for captains to confirm/)).toBeVisible();
    await next.getByRole("link", { name: /Review roll call/ }).click();
    await expect(page.locator("#adm-roll-call")).toBeInViewport();

    assertPlayerErrors();
    assertAdminErrors();
  } finally {
    await player.close();
    await db.rollCallAnswer.deleteMany({ where: { seasonId: season.id } });
    await db.teamMember.deleteMany({ where: { teamId: { in: teams.map((t) => t.id) } } });
    await db.team.deleteMany({ where: { id: { in: teams.map((t) => t.id) } } });
    await db.season.update({
      where: { id: season.id },
      data: { matchSchedule: season.matchSchedule, rollCallOpenedAt: null },
    });
  }
});
