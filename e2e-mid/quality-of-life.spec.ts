import { test, expect } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { MID_DB_URL } from "../playwright.midseason.config";
import { LEAGUE_CONFIG } from "../src/lib/league-config";
import { expectNoHorizontalOverflow, openPageTab, trackPageErrors, untilHydrated } from "./helpers";

// This suite writes only to the explicitly configured disposable fixture.
const db = new PrismaClient({ datasources: { db: { url: MID_DB_URL } } });
test.afterAll(async () => {
  await db.$disconnect();
});

test("admin diagnostic routes protect history and game details", async ({
  page,
}) => {
  for (const path of ["/admin/activity", "/admin/data-quality", "/admin/health"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/login\?next=/);
  }
  await page.goto(
    "/api/auth/dev?name=QoL+Viewer&steamId=76561190000991997&redirect=/admin/activity",
  );
  await expect(
    page.locator('meta[name="robots"][content="noindex"]').first(),
  ).toBeAttached();
  await expect(
    page.getByRole("heading", { name: "Page not found", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Filter activity" }),
  ).toHaveCount(0);
  await page.goto("/admin/data-quality");
  await expect(
    page.locator('meta[name="robots"][content="noindex"]').first(),
  ).toBeAttached();
  await expect(
    page.getByRole("heading", { name: "Page not found", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Imported-game quality" }),
  ).toHaveCount(0);
  // League health: the same 404 as a page that doesn't exist, so a signed-in
  // player can't tell it is there.
  await page.goto("/admin/health");
  await expect(
    page.locator('meta[name="robots"][content="noindex"]').first(),
  ).toBeAttached();
  await expect(
    page.getByRole("heading", { name: "Page not found", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "League health" }),
  ).toHaveCount(0);
});

test("League health counts the season for admins, on a phone", async ({
  page,
}) => {
  const noErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(
    "/api/auth/dev?name=QoL+Admin&steamId=76561190000991999&admin=1&redirect=/admin/system",
  );
  // Linked from System's League reports, beside the imported-game check.
  await page
    .getByRole("link", { name: "League health", exact: true })
    .click();
  await expect(page).toHaveURL(/\/admin\/health\?season=/);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "League health",
  );
  const main = page.locator("#main");
  for (const name of [
    "Signups and seats",
    "Check-ins",
    "Standins",
    "Discord",
    "New accounts",
  ]) {
    await expect(
      main.getByRole("heading", { level: 2, name, exact: true }),
    ).toBeVisible();
  }
  await expect(main).toContainText("Season 9 (fixture)");
  // The fixture's rosters were written without an auction or roster
  // history, so never-drafted is unknown rather than a guess.
  await expect(main.getByText("Never drafted", { exact: true })).toBeVisible();
  await expect(main).toContainText(
    "Never drafted is unknown: this season has no finished auction on record",
  );
  // The fixture has played series, so the rate is a percentage.
  await expect(main).toContainText(/Answered\s*\d+%/);
  await expect(main).toContainText(
    "A new kickoff clears check-ins, so a moved series counts only the answers given after it moved.",
  );
  await expect(main).toContainText(
    "A booking that was removed is deleted, so it isn't counted here.",
  );
  await expect(main).toContainText("Posts carry no season");
  await expect(main).toContainText(
    "Withdrawals and removals carry no date",
  );
  await expectNoHorizontalOverflow(page, "league health");

  // One season id or none: an unknown or repeated one is a 404.
  await page.goto("/admin/health?season=no-such-season");
  await expect(
    page.getByRole("heading", { name: "Page not found", exact: true }),
  ).toBeVisible();
  await page.goto("/admin/health?season=a&season=b");
  await expect(
    page.getByRole("heading", { name: "Page not found", exact: true }),
  ).toBeVisible();
  noErrors();
});

test("schedule selection survives reload and back navigation on a phone", async ({
  page,
}) => {
  const noErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/schedule");
  // Fixture cards name their teams as plain text (the card itself opens the
  // match), so check the long name wraps inside its card on a phone.
  const longName = page
    .locator("#fixtures article")
    .getByText("The Couriers of Catastrophe With Very Long Name", {
      exact: true,
    })
    .first();
  await expect(longName).toBeVisible();
  expect(
    await longName.evaluate((name) => name.scrollWidth <= name.clientWidth + 1),
  ).toBe(true);
  const team = page.getByRole("combobox", { name: "Show matches for" });
  await team.selectOption({ label: "Dire Straits" });
  const selectedTeam = await team.inputValue();
  await expect(page).toHaveURL(/team=/);
  const filteredUrl = page.url();
  await page.reload();
  await expect(team).toHaveValue(selectedTeam);
  await team.selectOption({ label: "Dire Straits" });
  await expect(team).toHaveValue(selectedTeam);
  await team.selectOption({ label: "All teams" });
  await expect(page).toHaveURL(/team=all/);
  await page.goBack();
  await expect(page).toHaveURL(filteredUrl);
  await expect(team).toHaveValue(selectedTeam);
  expect((await team.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  // Matches is one view: the table waits behind its own tab.
  await expect(page.locator("#fixtures")).toBeVisible();
  await expect(page.locator("#standings")).toBeHidden();
  await expectNoHorizontalOverflow(page, "persistent schedule filter");
  noErrors();
});

test("an old admin link opens its folded card on its tab, clear of the header", async ({
  page,
}) => {
  const noErrors = trackPageErrors(page);
  const hydrationErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error" && /hydrat/i.test(message.text()))
      hydrationErrors.push(message.text());
  });
  await page.setViewportSize({ width: 390, height: 844 });
  // Signed in on another page, so the old link below is a fresh page load,
  // as a bookmark or a Discord message is. From /admin itself the visit
  // would only change the hash, and on a slow first load Next's router
  // starts after that change and writes its own /admin back over it.
  await page.goto(
    "/api/auth/dev?name=QoL+Admin&steamId=76561190000991999&admin=1&redirect=/admin/system",
  );
  await expect(page).toHaveURL(/\/admin\/system$/);
  // A one-page admin link (a bookmark, a Discord message) is forwarded to
  // the card's tab, which opens the folded card and scrolls to it.
  await page.goto("/admin#adm-discord");
  await expect(page).toHaveURL(/\/admin\/discord#adm-discord$/);
  const discord = page.locator("#adm-discord");
  await expect(discord).toHaveAttribute("open", "");
  // The card's own summary: the webhook form inside folds too.
  await expect(discord.locator(":scope > summary")).toBeInViewport();
  // Clear of the 64px site header.
  expect((await discord.boundingBox())!.y).toBeGreaterThanOrEqual(64);
  await page.reload();
  await expect(discord).toHaveAttribute("open", "");
  // A tab press opens its tab.
  await page
    .getByRole("navigation", { name: "Admin sections" })
    // A tab with to-dos reads "System (1 to do)".
    .getByRole("link", { name: /^System\b/ })
    .click();
  await expect(page).toHaveURL(/\/admin\/system$/);
  await page.goto("/admin/data-quality");
  await expect(
    page.getByRole("heading", { name: "Imported-game quality" }),
  ).toBeVisible();
  await expect(page.getByText(/Unknown hero IDs/).first()).toBeVisible();
  await expectNoHorizontalOverflow(page, "game diagnostics");
  expect(hydrationErrors).toEqual([]);
  noErrors();
});

test("hero table sorts in place and folds unpicked heroes into one line", async ({
  page,
}) => {
  const noErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/meta");
  const table = page.getByRole("table");
  const rows = table.locator("tbody tr");
  const heroNames = () =>
    rows.evaluateAll((nodes) =>
      nodes.map((node) => node.querySelector("th p")?.textContent?.trim() ?? ""),
    );
  const picks = () =>
    rows.evaluateAll((nodes) =>
      nodes.map((node) => Number(node.querySelector("td")?.textContent?.trim())),
    );
  // count() doesn't auto-wait, and the page streams in behind the root
  // loading screen: wait for the table itself before counting its rows.
  await expect(rows.first()).toBeVisible();
  expect(await rows.count()).toBeGreaterThan(1);

  await untilHydrated(page, table);
  // Sorting updates the shareable URL without reloading or adding a Back step.
  const navigation = () => page.evaluate(() => [performance.timeOrigin, history.length]);
  const initialNavigation = await navigation();

  // Most picked first by default.
  const picksHeader = table.getByRole("columnheader", { name: "Picks" });
  await expect(picksHeader).toHaveAttribute("aria-sort", "descending");
  const byPicks = await picks();
  expect(byPicks).toEqual([...byPicks].sort((a, b) => b - a));

  await table.getByRole("button", { name: "Hero", exact: true }).click();
  await expect(table.getByRole("columnheader", { name: "Hero", exact: true })).toHaveAttribute("aria-sort", "ascending");
  await expect(page).toHaveURL("/meta?sort=name");
  await expect(picksHeader).not.toHaveAttribute("aria-sort", /.+/);
  const names = await heroNames();
  expect(names).toEqual([...names].sort((a, b) => a.localeCompare(b)));

  await table.getByRole("button", { name: "Win %", exact: true }).click();
  const winRateHeader = table.getByRole("columnheader", { name: "Win %" });
  await expect(winRateHeader).toHaveAttribute("aria-sort", "descending");
  await expect(page).toHaveURL("/meta?sort=winRate");

  // Every hero nobody has picked is listed once, behind one summary line.
  const unpicked = page.locator("details").filter({
    has: page.locator("summary", { hasText: /not picked yet$/ }),
  });
  await page.getByRole("button", { name: /^Show all \d+ heroes$/ }).click();
  const count = Number((await unpicked.locator("summary").innerText()).match(/\d+/)?.[0]);
  expect(count + (await rows.count())).toBeGreaterThan(100);
  await unpicked.locator("summary").click();
  await expect(unpicked.locator("p")).toBeVisible();
  const listed = (await unpicked.locator("p").innerText()).split(", ");
  expect(listed).toHaveLength(count);
  expect(listed.some((name) => names.includes(name))).toBe(false);

  expect(await navigation()).toEqual(initialNavigation);
  await expectNoHorizontalOverflow(page, "hero table");
  await page.reload();
  await expect(winRateHeader).toHaveAttribute("aria-sort", "descending");
  noErrors();
});

test("profile saves optional details with clear dirty state", async ({
  page,
}) => {
  const noErrors = trackPageErrors(page);
  const steamId = "76561190000991998";
  await page.goto(`/api/auth/dev?name=QoL+Player&steamId=${steamId}&redirect=/me`);
  await expect(
    page.getByRole("heading", { name: "Settings", level: 1 }),
  ).toBeVisible();
  // A signup needs a linked Discord, so link one the way the OAuth callback
  // stores it; the steps then show Discord done and the form opens.
  const discordStep = page.locator("#signup-discord-step");
  await expect(discordStep).toHaveAttribute("data-state", "current");
  await db.user.update({
    where: { steamId },
    data: { discordId: `7${steamId.slice(-17)}`, discordName: "qol_player" },
  });
  await page.reload();
  await expect(discordStep).toHaveAttribute("data-state", "done");
  // The old four-tile setup checklist is gone; nothing is asked of someone
  // who hasn't signed up (their only step is the season card itself).
  await expect(page.locator("#signup-next-steps")).toHaveCount(0);
  const optional = page
    .locator("details:has(> summary)")
    .filter({
      has: page.locator("summary", { hasText: /^Optional scouting profile$/ }),
    })
    .last();
  await optional.locator("summary").click();
  await page
    .getByLabel("About you (public, shown to captains)")
    .fill("Practice communication");
  await expect(
    page.getByText("Unsaved changes", { exact: true }),
  ).toBeVisible();
  // Closed details retain successful controls in the form submission.
  await optional.locator("summary").click();
  // Mid-season a newcomer can only register as a standin, and the button
  // says so.
  await page
    .getByRole("button", { name: "Register as a standin", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Update signup" }),
  ).toBeVisible();
  await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  // Linked before signing up, so nothing is left to do.
  await expect(page.locator("#signup-next-steps")).toHaveCount(0);
  // A player who unlinks after signing up keeps their signup and their form,
  // and the list right under it asks for the link again.
  await db.user.update({
    where: { steamId },
    data: { discordId: null, discordName: "" },
  });
  await page.reload();
  const nextSteps = page.locator("#signup-next-steps");
  await expect(
    nextSteps.getByRole("heading", { name: "You're signed up. Next:" }),
  ).toBeVisible();
  await expect(
    nextSteps.getByRole("link", {
      name: /^(Link|Add) your Discord so captains can reach you$/,
    }),
  ).toHaveAttribute("href", "#profile-discord");
  // Signed up already, so no steps to join, though Discord is unlinked now.
  await expect(page.locator("#signup-checklist")).toHaveCount(0);
  // Returning players see their current participation without the full form.
  const savedSignup = page.locator("#signup-details");
  await expect(savedSignup).not.toHaveAttribute("open", "");
  await expect(
    page.getByRole("button", { name: "Update signup" }),
  ).toBeHidden();
  await savedSignup.locator(":scope > summary").click();
  await expect(
    page.getByRole("button", { name: "Update signup" }),
  ).toBeVisible();
  await optional.locator("summary").click();
  await expect(
    page.getByLabel("About you (public, shown to captains)"),
  ).toHaveValue("Practice communication");
  noErrors();
});

test("news and admin history paginate while old news hashes still resolve", async ({
  page,
}) => {
  const suffix = `${Date.now()}`;
  const newsIds = Array.from(
    { length: 22 },
    (_, index) => `qol-news-${suffix}-${String(index).padStart(2, "0")}`,
  );
  const actionIds = Array.from(
    { length: 43 },
    (_, index) => `qol-action-${suffix}-${String(index).padStart(2, "0")}`,
  );
  try {
    await db.newsPost.createMany({
      data: newsIds.map((id, index) => ({
        id,
        title: `QoL announcement ${index}`,
        body: "Pagination fixture",
        pinned: false,
        createdAt: new Date(2020, 0, 1, 0, 0, index),
      })),
    });
    await db.adminAction.createMany({
      data: actionIds.map((id) => ({
        id,
        actorId: "qol",
        actorName: `QoL ${suffix}`,
        action: "qolPagination",
        summary: "Read-only history fixture",
        createdAt: new Date("2026-09-04T12:00:00Z"),
      })),
    });
    await page.goto("/news");
    const news = page.getByRole("search", { name: "League news" });
    await news.getByRole("searchbox").fill("pagination FIXTURE");
    await news.getByRole("button", { name: "Search" }).click();
    await expect(page.locator("#main article")).toHaveCount(20);
    await page.getByRole("link", { name: "Older announcements →" }).click();
    await expect(page.locator("#main article")).toHaveCount(2);
    await expect(news.getByRole("searchbox")).toHaveValue("pagination FIXTURE");
    await news.getByRole("link", { name: "Clear search" }).click();
    await expect(page.locator("#main article")).toHaveCount(20);
    await page.getByRole("link", { name: "Older announcements →" }).click();
    await expect(
      page.getByRole("heading", { name: "QoL announcement 0", exact: true }),
    ).toBeVisible();
    await page.goto(`/news#${newsIds[0]}`);
    await expect(page).toHaveURL(new RegExp(`post=${newsIds[0]}`));
    await expect(
      page.getByRole("heading", { name: "QoL announcement 0", exact: true }),
    ).toBeVisible();
    await page.goto(
      "/api/auth/dev?name=QoL+Admin&steamId=76561190000991999&admin=1&redirect=/admin/activity",
    );
    await expect(page.getByRole("searchbox", { name: /Search actions/ })).toBeVisible();
    await page.getByText("Season, action, admin & dates", { exact: true }).click();
    await page.getByLabel("Actor name contains").fill(`QoL ${suffix}`);
    await page.getByRole("button", { name: "Filter activity" }).click();
    await expect(
      page.getByText("Read-only history fixture", { exact: true }),
    ).toHaveCount(40);
    await page.getByRole("link", { name: "Older actions →" }).click();
    await expect(
      page.getByText("Read-only history fixture", { exact: true }),
    ).toHaveCount(3);
    await page.getByRole("link", { name: "Newest matching actions" }).click();
    await expect(
      page.getByText("Read-only history fixture", { exact: true }),
    ).toHaveCount(40);
  } finally {
    await db.newsPost.deleteMany({ where: { id: { in: newsIds } } });
    await db.adminAction.deleteMany({ where: { id: { in: actionIds } } });
  }
});

test("scrim history pages preserve full team records and invalid season links fail clearly", async ({
  page,
}) => {
  const teams = await db.team.findMany({
    where: { season: { isActive: true } },
    take: 2,
  });
  const ids = Array.from(
    { length: 22 },
    (_, index) => `qol-scrim-${Date.now()}-${index}`,
  );
  const seasonId = teams[0].seasonId;
  try {
    await db.scrim.createMany({
      data: ids.map((id, index) => ({
        id,
        seasonId,
        hostTeamId: teams[0].id,
        opponentTeamId: teams[1].id,
        createdById: teams[0].captainId,
        scheduledAt: new Date(2026, 0, 1, 0, index),
        status: "COMPLETED",
        hostScore: 1,
        awayScore: 0,
        winnerTeamId: teams[0].id,
      })),
    });
    await page.goto(`/scrims?season=${seasonId}`);
    await openPageTab(page, "Scrims", "Results");
    await expect(page.locator('#history a[href^="/scrims/"]')).toHaveCount(20);
    await expect(page.locator("#team-stats")).toContainText("22-0-0");
    await page.setViewportSize({ width: 320, height: 900 });
    await expectNoHorizontalOverflow(page, "scrim history with 22 results");
    const teamFilter = page.locator("#history").getByRole("combobox", { name: "Scrim history team" });
    await page.locator(`#team-stats a[href*="team=${teams[0].id}"]`).click();
    await expect(teamFilter).toHaveValue(teams[0].id);
    await page.getByRole("link", { name: "Older results →" }).click();
    await expect(page.locator('#history a[href^="/scrims/"]')).toHaveCount(2);
    await expect(page.locator("#team-stats")).toContainText("22-0-0");
    await expect(teamFilter).toHaveValue(teams[0].id);
    await page.locator('#history a[href^="/scrims/"]').first().click();
    await page.getByRole("link", { name: "Scrim history" }).click();
    await expect(teamFilter).toHaveValue(teams[0].id);
    await expect(page.locator('#history a[href^="/scrims/"]')).toHaveCount(2);
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(`/scrims/${ids[0]}`);
      await expect(page.getByRole("heading", { level: 1 })).toContainText(
        teams[0].name,
      );
      await expectNoHorizontalOverflow(page, `scrim details at ${width}px`);
    }
    for (const query of [
      "season=missing",
      `season=${seasonId}&season=missing`,
    ]) {
      await page.goto(`/scrims?${query}`);
      await expect(
        page.locator('meta[name="robots"][content="noindex"]').first(),
      ).toBeAttached();
      await expect(
        page.getByRole("heading", { name: "Page not found", exact: true }),
      ).toBeVisible();
    }
  } finally {
    await db.scrim.deleteMany({ where: { id: { in: ids } } });
  }
});

test("a broken link lands on a titled 404 with a way on", async ({ page }) => {
  // An unknown address, and an old Discord link to a fixture that no longer
  // exists: both used to show just the league name in the tab.
  for (const path of ["/this-page-does-not-exist", "/matches/no-such-match"]) {
    await page.goto(path);
    await expect(page).toHaveTitle(`Page not found · ${LEAGUE_CONFIG.name}`);
    const main = page.locator("#main");
    await expect(
      main.getByRole("heading", { name: "Page not found", exact: true }),
    ).toBeVisible();
    await expect(
      main.getByRole("link", { name: "Back to home" }),
    ).toHaveAttribute("href", "/");
    await expect(
      main.getByRole("link", { name: "Schedule", exact: true }),
    ).toHaveAttribute("href", "/schedule");
    const discord = main.getByRole("link", { name: "Ask on Discord" });
    if (LEAGUE_CONFIG.discordInviteUrl) {
      await expect(discord).toHaveAttribute(
        "href",
        LEAGUE_CONFIG.discordInviteUrl,
      );
    } else {
      await expect(discord).toHaveCount(0);
    }
  }
});
