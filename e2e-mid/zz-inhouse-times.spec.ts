import { PrismaClient } from "@prisma/client";
import { test, expect, type Page } from "@playwright/test";
import { MID_DB_URL } from "../playwright.midseason.config";
import { expectNoHorizontalOverflow, openPageTab, trackPageErrors } from "./helpers";

// Play later end to end: a signed-out visitor finds a quiet line under the
// queue that opens the Play later tab, with a sign-in to post; a player posts
// a time (the box starts on the next whole hour on their clock), which the
// thin bar under the queue then shows, sees it with its calendar links and
// copies its link; a second player opens that link, which unfurls as the time
// and opens the Play later tab with the time outlined; they say they're in;
// back on the queue they say so from the bar, which shows at most three
// times, stays one row high and never stands above the queue (Tim,
// 2026-12-28); then both take it back and the time is gone, which the tab
// says on its link. Nothing posts to Discord. A zz- spec because it writes state the inhouse page renders; it
// leaves no times behind.

const POSTER = "name=Time+Poster&steamId=76561190000995201";
const JOINER = "name=Time+Joiner&steamId=76561190000995202";

const db = new PrismaClient({ datasources: { db: { url: MID_DB_URL } } });
test.afterAll(async () => {
  await db.inhouseTimeRsvp.deleteMany();
  await db.$disconnect();
});

async function signIn(page: Page, query: string, redirect: string) {
  await page.goto(`/api/auth/dev?${query}&redirect=${encodeURIComponent(redirect)}`);
}

const top = async (page: Page, selector: string) =>
  (await page.locator(selector).boundingBox())!.y;

/**
 * The bar is a sliver: one button high, never a second row. Measured on the
 * whole bar (#inhouse-plans), not the times inside it.
 */
const BANNER_MAX_PX = 64;
const bannerHeight = async (page: Page) =>
  (await page.locator("#inhouse-plans").boundingBox())!.height;

type Box = { x: number; y: number; width: number; height: number };
const overlaps = (a: Box, b: Box) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

// The card and the banner both name Play later; the card's region is exactly it.
const theCard = (page: Page) => page.getByRole("region", { name: "Play later", exact: true });
const theStrip = (page: Page) => page.getByRole("region", { name: "Play later times" });
const openTab = (page: Page, name: "Queue" | RegExp) => openPageTab(page, "Inhouse", name);
const LATER = /^Play later/;
/** The bar is under the queue card, never above it. */
const expectUnderQueue = async (page: Page) => {
  await expect(page.getByRole("region", { name: "Inhouse queue" })).toBeVisible();
  expect(await top(page, "#inhouse-plans")).toBeGreaterThan(
    await top(page, 'section[aria-label="Inhouse queue"]'),
  );
};

test("players post an inhouse time, say they're in on it through its link, and take it back", async ({
  page,
  context,
  baseURL,
}) => {
  test.slow();
  const noErrors = trackPageErrors(page);
  await db.inhouseTimeRsvp.deleteMany();

  // 1. Signed out, nothing open: no bar, just the line under the queue that
  //    opens the tab, where the card has a sign-in to post.
  await page.goto("/inhouse");
  await expect(theStrip(page)).toHaveCount(0);
  await expect(page.getByRole("tab", { name: "Queue" })).toHaveAttribute("aria-selected", "true");
  await page.getByText("Can't play now?").getByRole("link", { name: "Post a time" }).click();
  await expect(page.getByRole("tab", { name: LATER })).toHaveAttribute("aria-selected", "true");
  let card = theCard(page);
  await expect(card.getByRole("heading", { name: "Play later", level: 2 })).toBeVisible();
  await expect(card.getByText(/^Nobody has posted a time yet\./)).toBeVisible();
  await expect(card.getByRole("link", { name: "Sign in to post a time" })).toHaveAttribute(
    "href",
    "/login?next=%2Finhouse%23play-later",
  );

  // 2. A player posts the time the box starts on; the line under it says
  //    which time that is before they press anything.
  await signIn(page, POSTER, "/inhouse#play-later");
  card = theCard(page);
  await expect(card.getByLabel("Post a time")).toHaveValue(/^\d{2}:00$/);
  await expect(card.getByText(/^(Today|Tomorrow), .+ · in \d/)).toBeVisible();
  // The worked-out start survives the line's re-render, not just the submit.
  await expect(card.locator('input[name="at"]')).toHaveValue(/^\d{4}-\d{2}-\d{2}T\d{2}:00Z$/);
  await card.getByRole("button", { name: "Post time" }).click();
  await expect(
    page.getByRole("status").filter({
      hasText: /^You posted .+\. Copy its link to share it in Discord\.$/,
    }),
  ).toBeVisible();
  let row = card.getByRole("listitem").filter({ hasText: "1 in · 9 more for a game" });
  await expect(row.getByRole("button", { name: "I'm in" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  // The box is back on its starting time, which the line says they're in on.
  await expect(card.getByText(/ · you're already in on it$/)).toBeVisible();
  await expect(row.getByRole("link", { name: "Time Poster" })).toHaveAttribute(
    "href",
    /^\/players\//,
  );
  // In on it and waiting: the calendar links are the reminder.
  await expect(row.getByRole("link", { name: "Add to Google Calendar" })).toHaveAttribute(
    "href",
    /^https:\/\/calendar\.google\.com\/calendar\/render\?action=TEMPLATE&/,
  );
  const icsHref = await row.getByRole("link", { name: "Apple or Outlook (.ics)" }).getAttribute("href");
  const ics = await page.request.get(icsHref!);
  expect(ics.status()).toBe(200);
  expect(ics.headers()["content-type"]).toBe("text/calendar; charset=utf-8");
  expect(await ics.text()).toContain("BEGIN:VEVENT");
  // The tab counts it, and the bar under the queue shows it too: the time,
  // its count, the poster's pressed "I'm in" and a link to the tab to post
  // more. No faces and no countdown: those are the card's.
  await expect(page.getByRole("tab", { name: "Play later 1 plan" })).toBeVisible();
  await openTab(page, "Queue");
  let strip = theStrip(page);
  await expect(strip.getByText("Play later", { exact: true })).toBeVisible();
  await expectUnderQueue(page);
  await expect(strip.getByRole("listitem")).toHaveCount(1);
  await expect(strip.getByText("1 in", { exact: true })).toBeVisible();
  await expect(strip.getByRole("button", { name: "I'm in" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(strip.getByRole("img")).toHaveCount(0);
  await expect(strip.getByRole("timer")).toHaveCount(0);
  await expect(strip.getByRole("link", { name: "Post a time" })).toHaveAttribute(
    "href",
    "#play-later",
  );
  expect(await bannerHeight(page)).toBeLessThanOrEqual(BANNER_MAX_PX);

  // 3. Its link, copied from the row.
  await strip.getByRole("link", { name: "Post a time" }).click();
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await row.getByRole("button", { name: "Copy link" }).click();
  await expect(
    page.getByRole("status").filter({ hasText: /paste it in Discord and it shows this time/ }),
  ).toBeVisible();
  const link = new URL(await page.evaluate(() => navigator.clipboard.readText()));
  expect(link.origin).toBe(new URL(baseURL!).origin);
  expect(link.pathname).toBe("/inhouse");
  expect(link.searchParams.get("at")).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z$/);
  const timeId = `#inhouse-time-${Date.parse(link.searchParams.get("at")!)}`;

  // 4. A second player opens it: it unfurls as the time with the league's
  //    picture (the page's own is the night's), and the page opens on the
  //    Play later tab with it outlined; nobody is signed up until they press
  //    "I'm in".
  await page.context().clearCookies();
  await signIn(page, JOINER, `${link.pathname}${link.search}`);
  // The sign-in's redirect may percent-encode the colons; the time is the same.
  await expect
    .poll(() => {
      const url = new URL(page.url());
      return `${url.pathname} ${url.searchParams.get("at")}`;
    })
    .toBe(`/inhouse ${link.searchParams.get("at")}`);
  await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
    "content",
    /^Inhouse · /,
  );
  await expect(page.locator('meta[property="og:description"]')).toHaveAttribute(
    "content",
    /^1 in · 9 more for a game\. Open this to say you're in/,
  );
  expect(
    new URL((await page.locator('meta[property="og:image"]').getAttribute("content"))!).pathname,
  ).toMatch(/^\/(opengraph-image\.png|brand\/ggd2l-europe-og\.png)$/);
  await expect(page.getByRole("tab", { name: LATER })).toHaveAttribute("aria-selected", "true");
  const tileId = `inhouse-time-next-${Date.parse(link.searchParams.get("at")!)}`;
  card = theCard(page);
  await expect(card.getByText(/The time in that link is over/)).toHaveCount(0);
  row = card.getByRole("listitem").filter({ has: page.locator(timeId) });
  await expect(row).toHaveClass(/border-accent/);
  const toggle = row.getByRole("button", { name: "I'm in" });
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await expect(toggle).toHaveAttribute("aria-describedby", timeId.slice(1));
  await toggle.click();
  await expect(page.getByRole("status").filter({ hasText: /^You're in for / })).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await expect(row.getByText("2 in · 8 more for a game")).toBeVisible();
  await expect(row.getByRole("link", { name: "Time Joiner" })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoHorizontalOverflow(page, "/inhouse opened from a Play later link");
  await page.setViewportSize({ width: 1280, height: 900 });

  // 5. They take it back on the card; the time stays while anyone is in.
  await toggle.click();
  await expect(
    page.getByRole("status").filter({ hasText: /^Okay, you're off / }),
  ).toBeVisible();
  await expect(row.getByText("1 in · 9 more for a game")).toBeVisible();

  // 6. On /inhouse itself the bar sits under the queue, and its "I'm in" is
  //    the card's: the same toggle, described by the chip's own time, and
  //    both agree.
  await page.goto("/inhouse");
  strip = theStrip(page);
  await expectUnderQueue(page);
  const tile = strip.getByRole("listitem").filter({ has: page.locator(`#${tileId}`) });
  const stripToggle = tile.getByRole("button", { name: "I'm in" });
  await expect(stripToggle).toHaveAttribute("aria-pressed", "false");
  await expect(stripToggle).toHaveAttribute("aria-describedby", tileId);
  await stripToggle.click();
  await expect(page.getByRole("status").filter({ hasText: /^You're in for / })).toBeVisible();
  await expect(stripToggle).toHaveAttribute("aria-pressed", "true");
  await expect(tile.getByText("2 in", { exact: true })).toBeVisible();
  await openTab(page, LATER);
  card = theCard(page);
  row = card.getByRole("listitem").filter({ has: page.locator(timeId) });
  await expect(row.getByText("2 in · 8 more for a game")).toBeVisible();
  await expect(row.getByRole("button", { name: "I'm in" })).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  //    Four times open: the banner shows the soonest three and counts the
  //    rest (written straight to the table, under a player of the fixture).
  const other = await db.user.findFirstOrThrow({
    where: { steamId: { notIn: ["76561190000995201", "76561190000995202"] } },
    select: { id: true },
  });
  const firstMs = Date.parse(link.searchParams.get("at")!);
  const later = [2, 3, 4].map((hours) => new Date(firstMs + hours * 60 * 60_000));
  await db.inhouseTimeRsvp.createMany({
    data: later.map((startsAt) => ({ startsAt, userId: other.id })),
  });
  await page.goto("/inhouse");
  await expect(strip.getByRole("listitem")).toHaveCount(3);
  await expect(strip.getByRole("link", { name: "1 more" })).toHaveAttribute(
    "href",
    "#play-later",
  );
  await expect(tile).toBeVisible();
  //    Three chips stay one row, one button high, on a desktop and on a
  //    phone, where they swipe inside the bar.
  expect(await bannerHeight(page)).toBeLessThanOrEqual(BANNER_MAX_PX);
  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoHorizontalOverflow(page, "/inhouse with the Play later banner");
  expect(await bannerHeight(page)).toBeLessThanOrEqual(BANNER_MAX_PX);
  await page.setViewportSize({ width: 1280, height: 900 });

  //    A link to the latest of the four, past the soonest three, opens the
  //    tab with it outlined.
  const latest = later[2].getTime();
  await page.goto(`/inhouse?at=${new Date(latest).toISOString().slice(0, 16)}Z`);
  await expect(
    theCard(page).getByRole("listitem").filter({ has: page.locator(`#inhouse-time-${latest}`) }),
  ).toHaveClass(/border-accent/);
  await page.goto("/inhouse");

  //    Signed out, the bar shows too, with a sign-in that comes back to the
  //    time.
  const visitor = await context.browser()!.newContext({ baseURL });
  const guest = await visitor.newPage();
  const guestErrors = trackPageErrors(guest);
  await guest.goto("/inhouse");
  const guestStrip = theStrip(guest);
  await expect(guestStrip.getByRole("listitem")).toHaveCount(3);
  await expect(
    guestStrip.getByRole("link", { name: "I'm in" }).first(),
  ).toHaveAttribute("href", /^\/login\?next=%2Finhouse%3Fat%3D/);
  guestErrors();
  await visitor.close();
  await db.inhouseTimeRsvp.deleteMany({ where: { userId: other.id } });

  //    Taking it back from the banner.
  await page.reload();
  await expect(strip.getByRole("listitem")).toHaveCount(1);
  await stripToggle.click();
  await expect(
    page.getByRole("status").filter({ hasText: /^Okay, you're off / }),
  ).toBeVisible();
  await expect(stripToggle).toHaveAttribute("aria-pressed", "false");
  await expect(tile.getByText("1 in", { exact: true })).toBeVisible();

  // 7. The poster takes theirs back: the time is gone, the bar with it, and
  //    on its link the card says so, once.
  await signIn(page, POSTER, "/inhouse#play-later");
  card = theCard(page);
  row = card.getByRole("listitem").filter({ has: page.locator(timeId) });
  await row.getByRole("button", { name: "I'm in" }).click();
  await expect(card.getByText(/^Nobody has posted a time yet\./)).toBeVisible();
  await expect(theStrip(page)).toHaveCount(0);
  await page.goto(`${link.pathname}${link.search}`);
  await expect(
    theCard(page).getByText("The time in that link is over, or everyone on it dropped out."),
  ).toBeVisible();
  await expect(page.getByText(/The time in that link is over/)).toHaveCount(1);
  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoHorizontalOverflow(page, "/inhouse opened from a Play later link that's over");
  await page.setViewportSize({ width: 1280, height: 900 });
  expect((await page.request.get(icsHref!)).status()).toBe(404);

  // 8. A time that started a few minutes ago, the only one open, which this
  //    player is in on: its chip offers "Join the queue" (a short "Join"
  //    jump to the room) and the pressed "I'm in" (taking it back is never
  //    hidden), side by side, clear of each other and the time, and the
  //    banner stays one row, on a phone, a tablet and a desktop.
  const poster = await db.user.findFirstOrThrow({
    where: { steamId: "76561190000995201" },
    select: { id: true },
  });
  const startedAt = new Date(Math.floor((Date.now() - 5 * 60_000) / 60_000) * 60_000);
  await db.inhouseTimeRsvp.create({ data: { startsAt: startedAt, userId: poster.id } });
  for (const width of [390, 768, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/inhouse");
    const onChip = theStrip(page).getByRole("listitem");
    await expect(onChip).toHaveCount(1);
    await expect(onChip).toHaveClass(/border-success/);
    const join = onChip.getByRole("link", { name: "Join the queue" });
    const taken = onChip.getByRole("button", { name: "I'm in" });
    await expect(join).toBeVisible();
    await expect(join).toHaveAttribute("href", "#live-room");
    await expect(taken).toHaveAttribute("aria-pressed", "true");
    // Measured together: the time's text changes width when the viewer's
    // clock takes over, and one read each side of that looked like an overlap.
    const time = await onChip.locator(`#inhouse-time-next-${startedAt.getTime()}`).elementHandle();
    const joinEl = await join.elementHandle();
    const takenEl = await taken.elementHandle();
    const [when, joinBox, takenBox] = await page.evaluate(
      (els) =>
        els.map((el) => {
          const { x, y, width, height } = el!.getBoundingClientRect();
          return { x, y, width, height };
        }),
      [time, joinEl, takenEl],
    );
    for (const [a, b, what] of [
      [when, joinBox, "the time and Join"],
      [when, takenBox, "the time and I'm in"],
      [joinBox, takenBox, "Join and I'm in"],
    ] as const) {
      expect(overlaps(a, b), `${what} overlap at ${width}px`).toBe(false);
    }
    // One row: Join sits beside the time, not under it.
    expect(Math.abs(joinBox.y + joinBox.height / 2 - (takenBox.y + takenBox.height / 2))).toBeLessThan(4);
    expect(await bannerHeight(page)).toBeLessThanOrEqual(BANNER_MAX_PX);
    await expectNoHorizontalOverflow(page, `/inhouse with a Play later time that's on (${width}px)`);
  }
  await page.setViewportSize({ width: 1280, height: 900 });
  await db.inhouseTimeRsvp.deleteMany({ where: { startsAt: startedAt } });
  noErrors();
});
