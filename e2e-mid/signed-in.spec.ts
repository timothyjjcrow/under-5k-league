import { test, expect } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { decodeGamePlayers, trustedGamePlayers } from "../src/lib/player-stats";
import { MID_DB_URL } from "../playwright.midseason.config";
import {
  expectNoHorizontalOverflow,
  expectNoSqueezedText,
  trackPageErrors,
} from "./helpers";

// This suite writes only to the explicitly configured disposable fixture.
const db = new PrismaClient({ datasources: { db: { url: MID_DB_URL } } });
test.afterAll(async () => {
  await db.$disconnect();
});

// Signed-in mid-season surfaces: fantasy (locked once games imported — the
// fixture has games, so assert the locked state renders) and pick'em.

test.beforeEach(async ({ page }) => {
  await page.goto("/api/auth/dev?name=Mid%20Season%20Viewer");
});

test("signed-in newcomers can register as a standin from the dashboard", async ({
  page,
}) => {
  const assertNoErrors = trackPageErrors(page);
  // A fixed account, so the spec can link its Discord the way the OAuth
  // callback does, without a trip to Discord.
  const steamId = "76561190000995101";
  await page.goto(`/api/auth/dev?name=Late+Standin&steamId=${steamId}&redirect=/`);

  const cta = page.getByRole("link", { name: "Register as a standin" });
  await expect(cta).toBeVisible();
  await expect(cta).toHaveAttribute("href", "/me");
  // Without a team they can still play tonight.
  await expect(
    page.getByRole("link", { name: "Play an inhouse" }),
  ).toHaveAttribute("href", "/inhouse");
  await cta.click();

  await expect(
    page.getByRole("heading", { name: "Settings" }),
  ).toBeVisible();
  // A signup needs a linked Discord first (this suite links accounts, as both
  // leagues do), so the signup card shows the steps to join: Steam done,
  // Discord next with the real link button, the form not yet.
  const checklist = page.locator("#signup-checklist");
  const discordStep = page.locator("#signup-discord-step");
  await expect(checklist.getByText("Signed in as Late Standin.")).toBeVisible();
  await expect(discordStep).toHaveAttribute("data-state", "current");
  await expect(
    discordStep.getByRole("link", { name: "Link Discord", exact: true }),
  ).toHaveAttribute("href", "/api/auth/discord");
  // The Discord card doesn't repeat it: one button per action on the page.
  await expect(
    page.locator("#profile-discord").getByRole("link", { name: "Link Discord", exact: true }),
  ).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Link Discord", exact: true })).toHaveCount(1);
  await expect(
    page.getByRole("button", { name: "Register as a standin", exact: true }),
  ).toHaveCount(0);
  await expectNoHorizontalOverflow(page, "/me signup steps");

  // Linked, as the callback stores it: Discord is done and the form opens.
  await db.user.update({
    where: { steamId },
    data: { discordId: `7${steamId.slice(-17)}`, discordName: "late_standin" },
  });
  await page.reload();
  await expect(discordStep).toHaveAttribute("data-state", "done");
  await expect(discordStep).toContainText("Linked as @late_standin.");
  // Mid-season only a standin signup is possible, so the form offers no
  // greyed-out Full player choice and its button says what it does.
  await expect(page.getByRole("radio")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Register as a standin", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Make sure you can play before you sign up")).toHaveCount(0);

  assertNoErrors();
});

test("fantasy gives identical fives a shared lead and names an unpicked former player", async ({ page }) => {
  const game = await db.game.findFirstOrThrow({
    where: { match: { phase: "REGULAR", season: { status: "REGULAR_SEASON" } } },
    include: { match: { select: { seasonId: true } } },
  });
  const playerIds = trustedGamePlayers(decodeGamePlayers(game.players))
    .flatMap((player) => player.userId ? [player.userId] : []);
  const seasonId = game.match.seasonId;
  const former = await db.teamMember.findFirstOrThrow({
    where: { seasonId, userId: { in: playerIds }, isCaptain: false },
    include: { user: true },
  });
  const picks = playerIds.filter((id) => id !== former.userId).slice(0, 5);
  expect(picks).toHaveLength(5);
  const { user: formerUser, ...membership } = former;
  const rosterIds = ["e2e-fantasy-tie-a", "e2e-fantasy-tie-b"];
  await db.$transaction([
    db.teamMember.delete({ where: { id: membership.id } }),
    ...rosterIds.map((id, i) => db.fantasyRoster.create({
      data: { id, seasonId, userId: picks[i], picks: { create: picks.map((userId) => ({ userId })) } },
    })),
  ]);
  try {
    await page.goto("/fantasy");
    await expect(page.getByText("2 managers tied for first")).toBeVisible();
    await expect(page.locator("#standings ol > li").getByText("1", { exact: true })).toHaveCount(2);
    const scorers = page.locator("#scorers");
    await scorers.getByRole("button", { name: /show all/i }).click();
    await expect(scorers.getByRole("link", { name: formerUser.name, exact: true })).toBeVisible();
    const manager = await db.user.findUniqueOrThrow({ where: { id: picks[1] } });
    await page.goto(`/api/auth/dev?name=${encodeURIComponent(manager.name)}&steamId=${manager.steamId}&redirect=/fantasy`);
    await expect(page.getByText("Your rank", { exact: true })).toBeVisible();
    await expect(page.getByText("#1", { exact: true })).toBeVisible();
  } finally {
    await db.$transaction([
      db.fantasyRoster.deleteMany({ where: { id: { in: rosterIds } } }),
      db.teamMember.create({ data: membership }),
    ]);
  }
});

test("fantasy shows a signed-in latecomer the scores, not a dead end (league locked)", async ({
  page,
}) => {
  const assertNoErrors = trackPageErrors(page);
  await page.goto("/fantasy");
  await expect(
    page.getByRole("heading", { name: "Side games", exact: true }),
  ).toBeVisible();
  // Imported games lock the league — the page must say so, in one line,
  // instead of offering a dead picker…
  await expect(
    page.getByText(/Rosters locked at the season's first game/),
  ).toBeVisible();
  await expect(
    page.getByText(/New fives open after next season's draft/),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: /save fantasy|update fantasy/i }),
  ).toHaveCount(0);
  // …and the page is the scores, not a "catch the next season" card. The
  // mid-season fixture has no fantasy entries, so it says that too.
  await expect(
    page.getByText("No fantasy fives this season", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Player scores" }),
  ).toBeVisible();
  await expect(page.getByText(/Catch the next season/)).toHaveCount(0);
  await expect(
    page.getByRole("link", { name: "Your five", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "How impact points work" }),
  ).toBeVisible();
  assertNoErrors();
});

test("pick'em hides open splits and saves a call", async ({ page }) => {
  const assertNoErrors = trackPageErrors(page);
  await page.goto("/pickem");
  await expect(page.getByRole("heading", { name: "Side games", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: /^Pick'em/ }).and(page.locator('[aria-current="page"]'))).toBeVisible();

  const upcoming = page.locator("section").filter({
    has: page.getByRole("heading", { name: /Upcoming matches/ }),
  });
  await expect(upcoming).toBeVisible();
  // Said once, in the section heading, not repeated on every card.
  await expect(
    upcoming.getByRole("heading", {
      name: /the crowd's picks stay hidden until then/,
    }),
  ).toBeVisible();
  await expect(upcoming.getByText(/^crowd:/i)).toHaveCount(0);

  const choices = upcoming.locator('button[aria-pressed="false"]');
  await expect(choices.first()).toBeEnabled();
  await choices.first().click();
  await expect(
    upcoming.getByRole("heading", { name: /you've picked 1 of/i }),
  ).toBeVisible();
  await expect(upcoming.locator('button[aria-pressed="true"]')).toHaveCount(1);
  await page.reload();
  await expect(upcoming.locator('button[aria-pressed="true"]')).toHaveCount(1);
  assertNoErrors();
});

test("Fantasy and Pick'em fit a narrow phone", async ({ page }) => {
  const assertNoErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 360, height: 812 });

  for (const path of ["/fantasy", "/pickem"]) {
    await page.goto(path);
    await expect(
      page.getByRole("heading", { name: "Side games", exact: true }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page, path);
  }

  // On a phone the two teams are stacked rows, not two halves that cut
  // the names to "Roshan's …".
  const pair = page.locator("fieldset").first().locator("button[aria-pressed]");
  await expect(pair).toHaveCount(2);
  const first = (await pair.nth(0).boundingBox())!;
  const second = (await pair.nth(1).boundingBox())!;
  expect(second.y).toBeGreaterThanOrEqual(first.y + first.height);
  expect(Math.round(second.width)).toBe(Math.round(first.width));
  const clipped = await pair.evaluateAll((buttons) =>
    buttons.flatMap((button) =>
      [...button.querySelectorAll("span:not(.sr-only):not([aria-hidden])")]
        .filter((span) => span.scrollWidth > span.clientWidth + 1)
        .map((span) => span.textContent ?? ""),
    ),
  );
  expect(clipped, "pick'em team names cut off").toEqual([]);

  assertNoErrors();
});

// /me's identity row (now the top of the "Steam & Dota" card) was broken in
// two ways that a single measurement misses, which is why this test asserts
// both. `Avatar` sets width/height but bakes in no shrink floor (callers pass
// one), so as a flex child beside the name block it was crushed to a 19px-wide
// sliver of its 56px box — measured still squashed at 430px, i.e. on every
// phone made. And one unbreakable token in the row (it used to be the 17-digit
// SteamID64; now it can only be a long Steam name) pushed the row past the
// card itself: 58px of overflow at 320px, 18px at 360px, 3px at 375px, and 0
// by 390px.
//
// 360px, not 390px, for exactly that reason: the first cut of this test ran at
// 390px, where the overflow is genuinely zero, and passed against a complete
// revert of the fix. The squash assertion is the width-independent half.
test("mobile /me identity card fits its card", async ({ page }) => {
  const assertNoErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 360, height: 844 });
  await page.goto("/me");
  await expect(
    page.getByRole("heading", { name: "Settings" }),
  ).toBeVisible();
  // Wait for the identity card itself, not just the page heading — the first
  // cut of this test measured before it rendered, got "element missing", and
  // reported that as zero overflow. It passed against a full revert of the fix.
  const steamLink = page
    .locator('#profile-dota a[href*="steamcommunity.com"]')
    .first();
  await steamLink.waitFor({ state: "visible", timeout: 10_000 });

  await expectNoSqueezedText(page, "/me");
  await expectNoHorizontalOverflow(page, "/me");

  // The card body must not scroll either. The page-level check above cannot
  // see this: <Card> is rounded, so it clips, and expectNoHorizontalOverflow
  // deliberately excuses anything inside a clipping ancestor.
  const card = await page.evaluate(() => {
    const steam = document.querySelector<HTMLAnchorElement>(
      '#profile-dota a[href*="steamcommunity.com"]',
    );
    // The avatar row: avatar first, then the name block holding the links.
    const row = steam?.closest("div.flex.items-center");
    const cardEl = steam?.closest<HTMLElement>("#profile-dota");
    if (!row || !cardEl) return null;
    const av = row.firstElementChild!.getBoundingClientRect();
    return {
      overflow: Math.max(
        row.scrollWidth - row.clientWidth,
        cardEl.scrollWidth - cardEl.clientWidth,
      ),
      avatar: [Math.round(av.width), Math.round(av.height)] as [number, number],
    };
  });
  // A null here would sail straight past both assertions below.
  expect(
    card,
    "/me identity card not found — this test would otherwise pass by measuring nothing",
  ).not.toBeNull();
  expect(
    card!.overflow,
    "/me identity card overflows its own card",
  ).toBeLessThanOrEqual(1);
  // The Avatar is a fixed square. Anything else means a flex sibling is
  // crushing it, which stays true well past the width where overflow stops.
  expect(
    Math.abs(card!.avatar[0] - card!.avatar[1]),
    `/me avatar squashed by a flex sibling — rendered ${card!.avatar[0]}x${card!.avatar[1]}`,
  ).toBeLessThanOrEqual(1);
  assertNoErrors();
});

test("mobile schedule has no horizontal page overflow", async ({ page }) => {
  const assertNoErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 360, height: 812 });
  await page.goto("/schedule");
  await expect(page.getByText("Week 1").first()).toBeVisible();
  await expectNoHorizontalOverflow(page, "/schedule");
  assertNoErrors();
});

// The admin panel and the match page render <select>s whose options are player
// names — a select sizes to its widest option and, as a flex item, refuses to
// shrink. One 32-char Steam name (Steam's own cap) used to push /admin 116px
// and /matches/[id] 64px wider than a 375px phone. Neither page had a mobile
// tripwire, which is how it shipped.
//
// Measured at 360px, not 375: it is the common narrow-Android width, and the
// 15px of headroom is what makes these catch on a developer's machine. At 375
// the /admin row that overflowed only tripped on CI, whose Linux fonts render a
// few px wider than macOS's — a tripwire you can only reproduce in CI is one you
// cannot act on.
test("mobile admin panel has no horizontal page overflow", async ({ page }) => {
  // SLOW because of the DEV SERVER, not the assertion: this is the suite's
  // only visit to most admin tabs, and each first visit compiles its route.
  // Alone a tab loads in ~5s; late in the run on a warm-but-busy dev server
  // a navigation has taken >30s and failed on `page.goto`, which reads as an
  // overflow regression and is not one. The budget covers all seven tabs;
  // the thing under test is the LAYOUT below.
  test.setTimeout(300_000);
  const assertNoErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 360, height: 812 });
  await page.goto("/api/auth/dev?name=Overflow%20Admin&admin=1");
  for (const path of [
    "/admin",
    "/admin/season",
    "/admin/matches",
    "/admin/people",
    "/admin/inhouse",
    "/admin/discord",
    "/admin/system",
  ]) {
    await page.goto(path);
    // exact: a tab also has headings like "Recent admin activity", and a
    // loose match resolves to several under strict mode.
    await expect(
      page.getByRole("heading", { name: "Admin", exact: true }),
      path,
    ).toBeVisible();
    // Every tab is in the bar on a phone: it wraps instead of scrolling
    // tabs out of sight.
    const tabs = page.getByRole("navigation", { name: "Admin sections" }).getByRole("link");
    await expect(tabs).toHaveCount(7);
    for (const tab of await tabs.all()) await expect(tab, path).toBeInViewport();
    if (path === "/admin/discord") {
      // The Discord card loads behind its own <Suspense> (it makes several
      // calls to Discord). A streamed section that throws renders nothing
      // and leaves the rest of the page looking fine, so assert it arrives.
      await expect(
        page.getByRole("heading", { name: "Discord notifications" }),
      ).toBeVisible();
    }
    await expectNoHorizontalOverflow(page, path);
  }
  assertNoErrors();
});

test("mobile match page has no horizontal page overflow", async ({ page }) => {
  const assertNoErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 360, height: 812 });
  await page.goto("/schedule");
  // Chrome's accessible name puts a space before the card link's sr-only
  // ": Home vs Away" suffix, so the name reads "Match page : …".
  await page.getByRole("link", { name: /^Match page ?: / }).first().click();
  await expect(page).toHaveURL(/\/matches\//);
  await expectNoHorizontalOverflow(page, "/matches/[id]");
  assertNoErrors();
});
