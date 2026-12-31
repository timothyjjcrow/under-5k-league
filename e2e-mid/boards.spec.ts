import { test, expect } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { MID_DB_URL } from "../playwright.midseason.config";
import { LEAGUE_CONFIG } from "../src/lib/league-config";
import { openPageTab,
  expectNoCollapsedTruncation,
  expectNoHorizontalOverflow,
  expectNoOverlappingTargets,
  expectNoSqueezedText,
  expectTapTargets,
  trackPageErrors,
  untilHydrated,
} from "./helpers";

// Read-only: season ids for the season-scoped pages.
const db = new PrismaClient({ datasources: { db: { url: MID_DB_URL } } });
test.afterAll(async () => {
  await db.$disconnect();
});

// The stat roll-up pages — all recompute from every stored Game and all were
// previously untested in a browser. Each check: key cards render, the
// interactive bits respond, and nothing crashed client-side.

test("leaders opens on one ranking any stat can sort, with the weekly awards under it", async ({ page }) => {
  const assertNoErrors = trackPageErrors(page);
  await page.goto("/leaders");
  await expect(page.getByRole("heading", { name: "Leaders" })).toBeVisible();
  const awards = page.getByRole("heading", { name: "Weekly awards", level: 2 });
  const rankings = page.locator("#rankings");
  await expect(awards).toBeVisible();
  await expect(rankings).toBeVisible();
  // The rankings lead, and one link reaches the awards under them.
  expect((await rankings.boundingBox())!.y).toBeLessThan((await awards.boundingBox())!.y);
  await page.getByRole("link", { name: "Weekly awards" }).click();
  await expect(awards).toBeInViewport();
  await expect(page.getByText(/is still in progress/i)).toBeVisible();
  // The "How awards work" disclosure carries a visible marker, and defines
  // impact points right where Player of the Week shows them.
  const unlock = page.locator("#weekly-honors summary").first();
  await expect(unlock.locator("svg")).toBeVisible();
  await unlock.click();
  await expect(page.getByText(/Impact points: \+2 per kill/)).toBeVisible();
  await expect(
    page.getByText(/Official once every regular match that week is final/),
  ).toBeVisible();

  // One line of choices sits over the list. No team-record rankings: kills
  // and assists are per game, and "Games" still recognises showing up.
  const rankBy = page.getByRole("combobox", { name: "Rank by", exact: true });
  const list = page.locator("#rankings ol");
  await untilHydrated(page, rankBy);
  const stats = await rankBy.locator("option").allTextContents();
  expect(stats).toEqual(expect.arrayContaining(["Impact", "KDA", "Kills", "Assists", "Kill share", "GPM", "Net worth", "Games"]));
  expect(stats.filter((stat) => /^(Wins|Win rate)/.test(stat))).toEqual([]);
  // It opens on the MVP race, ten players, with the rest behind one button.
  await expect(page.getByRole("heading", { name: "MVP race", level: 3 })).toBeVisible();
  await expect(list.locator("> li")).toHaveCount(10);

  // Picking a stat re-ranks the list and puts the choice in the address.
  await rankBy.selectOption({ label: "Kills" });
  await expect(page.getByRole("heading", { name: "Kills per game", level: 3 })).toBeVisible();
  await expect(page.getByText(/averaged over games played\. Min 3 games\./)).toBeVisible();
  await expect(page).toHaveURL(/\/leaders\?stat=killsPerGame(#|$)/);
  // Every stat's leader is one fold away, and each tile ranks the list too.
  await page.locator("#rankings summary").filter({ hasText: "Who leads each stat" }).click();
  const tiles = page.getByRole("group", { name: "Rank players by" });
  await expect(tiles.getByRole("button", { name: /^Kills/ })).toHaveAttribute("aria-pressed", "true");
  const shown = await list
    .locator("> li .font-display")
    .evaluateAll((cells) => cells.map((cell) => Number.parseFloat(cell.textContent ?? "")));
  expect(shown.length).toBe(10);
  expect(shown).toEqual([...shown].sort((a, b) => b - a));

  // A row opens the player's whole line, with their place in every stat.
  const firstRow = list.locator("> li").first();
  await firstRow.getByRole("button", { name: /^Show .+'s full line$/ }).click();
  await expect(firstRow.getByText(/^#1 of \d+$/).first()).toBeVisible();
  await expect(firstRow.getByRole("link", { name: /Full profile/ })).toHaveAttribute("href", /^\/players\/[^/]+$/);
  await expect(firstRow.getByRole("link", { name: /Compare with a player/ })).toHaveAttribute("href", /^\/players\/compare\?a=/);
  await firstRow.getByRole("button", { name: /^Hide .+'s full line$/ }).click();

  // The whole league is one click away, and one search finds a player.
  await page.getByRole("button", { name: /^Show all \d+ players/ }).click();
  expect(await list.locator("> li").count()).toBeGreaterThan(10);
  await page.getByRole("button", { name: /^Show top 10/ }).click();
  await expect(list.locator("> li")).toHaveCount(10);
  const name = (await firstRow.locator('a[href^="/players/"]').first().innerText()).trim();
  await page.getByRole("searchbox", { name: "Find a player" }).fill(name);
  await expect(list.locator("> li").first()).toContainText(name);
  expect(await list.locator("> li").count()).toBeLessThan(10);
  await page.getByRole("searchbox", { name: "Find a player" }).fill("zzzz-nobody");
  await expect(page.getByText(/No player matches that/)).toBeVisible();

  // A link opens on its ranking. A 55th-percentile player should fill about
  // 55% of the scale, even when they lead this league: relative-to-leader
  // scaling would fill it.
  await page.goto("/leaders?stat=report");
  await expect(page.getByRole("heading", { name: "Best report card", level: 3 })).toBeVisible();
  const reportLeader = page.locator("#rankings ol > li").first();
  const percentile = Number.parseFloat(
    await reportLeader.locator(".font-display").first().innerText(),
  );
  const fill = await reportLeader
    .locator(".bar-fill")
    .evaluate((bar) => Number.parseFloat((bar as HTMLElement).style.width));
  expect(fill).toBeCloseTo(percentile, 0);

  // On a phone the ranked stat is the row's one figure and the card carries
  // the rest; nothing overflows or overlaps with a card open.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/leaders");
  await untilHydrated(page, page.getByRole("combobox", { name: "Rank by", exact: true }));
  await page
    .locator("#rankings ol > li")
    .first()
    .getByRole("button", { name: /^Show .+'s full line$/ })
    .click();
  await expectNoHorizontalOverflow(page, "/leaders with a card open");
  await expectNoOverlappingTargets(page, "/leaders with a card open", "#rankings");
  assertNoErrors();
});

// Home shows the latest official honors as one open line. There is no
// disclosure to open and no caveats: /leaders explains a week still in
// progress or waiting on box scores.
test("homepage shows the latest weekly honors in one open card", async ({
  page,
}) => {
  const assertNoErrors = trackPageErrors(page);
  await page.goto("/");
  await expect(
    page.locator("summary").filter({ hasText: "Player & hero highlights" }),
  ).toHaveCount(0);
  const heading = page.getByRole("heading", {
    name: /^Week \d+ honors$/,
    level: 2,
  });
  await expect(heading).toBeVisible();
  const line = heading.locator("xpath=ancestor::section[1]");
  await expect(line).toContainText("Player of the Week");
  await expect(line).toContainText(/Best game \d+\/\d+\/\d+ on .+/);
  await expect(line).toContainText("Team of the Week");
  await expect(line).not.toContainText(/impact points|still in progress/i);
  await expect(
    line.getByRole("link", { name: "All honors" }),
  ).toHaveAttribute("href", "/leaders#weekly-honors");
  await expectNoHorizontalOverflow(page, "/ weekly honors");
  assertNoErrors();
});

test("hero meta is one table of picked heroes with an honest headline", async ({
  page,
}) => {
  const assertNoErrors = trackPageErrors(page);
  await page.goto("/meta");
  await expect(page.getByRole("heading", { name: "Hero meta", exact: true })).toBeVisible();
  await expect(page.locator("#meta-sample")).toHaveText(
    /^\d+ of \d+ heroes picked across \d+ complete games?\.$/,
  );
  await expect(page.getByText("Most picked", { exact: true })).toBeVisible();
  // A win-rate headline only names a hero with 8+ picks.
  const best = page.getByText(/^Best win rate, 8\+ picks$/);
  if (await best.count()) await expect(best).toBeVisible();
  const table = page.getByRole("table");
  await expect(table).toHaveCount(1);
  for (const column of ["Hero", "Picks", "Win %"]) {
    await expect(table.getByRole("columnheader", { name: column })).toBeVisible();
  }
  await expect(table.getByRole("columnheader", { name: "Most played by" })).toBeVisible();
  // The old explorer's filters, highlight cards and paging are gone. The one
  // search box narrows this table (e2e-mid/hero-pages.spec.ts).
  await expect(page.getByRole("group", { name: "Hero sample filter" })).toHaveCount(0);
  await expect(page.getByRole("searchbox")).toHaveCount(1);
  await expect(page.getByRole("searchbox", { name: "Find a hero" })).toBeVisible();
  await expect(page.getByText("The meta, at a glance")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Show more heroes/ })).toHaveCount(0);
  // Never-picked heroes fold into one line.
  await expect(page.locator("details summary").filter({ hasText: /not picked yet$/ })).toBeVisible();
  // Each headline names its hero and links the hero's page.
  const headlines = page.locator('section[aria-labelledby="meta-sample"]');
  await expect(headlines.getByRole("link").first()).toHaveAttribute("href", /^\/meta\/[a-z0-9-]+$/);
  // Sorted by win %, a hero with too few picks to place never heads the
  // table: the first row has at least three picks.
  await untilHydrated(page, table);
  await table.getByRole("button", { name: "Win %" }).click();
  await expect(table.getByRole("columnheader", { name: "Win %" })).toHaveAttribute("aria-sort", "descending");
  const topPicks = Number.parseInt(
    await table.locator("tbody tr").first().locator("td").first().innerText(),
    10,
  );
  expect(topPicks).toBeGreaterThanOrEqual(3);
  await expectNoHorizontalOverflow(page, "/meta");
  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoHorizontalOverflow(page, "/meta on a phone");
  // A hidden column must not consume space just because the win-rate
  // divider spans the desktop table. The hero gets the remaining width.
  const hero = table.getByRole("columnheader", { name: "Hero", exact: true });
  expect((await hero.boundingBox())!.width).toBeGreaterThan(180);
  assertNoErrors();
});

test("the record book lists records compactly and scopes by season", async ({ page }) => {
  const assertNoErrors = trackPageErrors(page);
  await page.goto("/records");
  await expect(page.getByRole("heading", { name: "Record book" })).toBeVisible();
  // Players and matches are two views of one book.
  const views = page.getByRole("tablist", { name: "Record book views" });
  await expect(views.getByRole("tab", { name: "Players" })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator("#match-records")).toBeHidden();
  await expect(page.getByText(/Most kills$/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Match →" }).first()).toBeVisible();
  // No record names a player for their worst game.
  await expect(page.getByText(/Most deaths|Wild card/)).toHaveCount(0);
  await expect(page.getByText(/tie goes to whoever set the mark first/)).toBeVisible();
  // A record opens the marks that came next, best first.
  const kills = page.getByRole("button", { name: "Show the next best: Most kills", exact: true });
  await untilHydrated(page, kills);
  // Read before the click: opening the row renames its button to "Hide…".
  const record = Number.parseInt(
    await kills.locator("xpath=preceding-sibling::div[1]").locator(".font-display").innerText(),
    10,
  );
  await kills.click();
  const chasers = page.getByRole("list", { name: "Next best: Most kills", exact: true });
  await expect(chasers.getByRole("listitem").first()).toContainText("2nd");
  expect(await chasers.getByRole("listitem").count()).toBeLessThanOrEqual(4);
  await expect(chasers.getByRole("link", { name: "Match →" }).first()).toHaveAttribute("href", /^\/matches\//);
  const next = Number.parseInt(
    await chasers.getByRole("listitem").first().locator(".tabular-nums").first().innerText(),
    10,
  );
  expect(next).toBeLessThanOrEqual(record);
  await page.getByRole("button", { name: "Hide the next best: Most kills", exact: true }).click();
  await expect(chasers).toHaveCount(0);
  await views.getByRole("tab", { name: "Matches" }).click();
  await expect(page.locator("#match-records")).toBeVisible();
  await expect(page.locator("#player-records")).toBeHidden();
  await expect(page).toHaveURL(/#match-records$/);
  // No champion yet, so no link to a Hall of Fame that would only say so.
  await expect(page.getByRole("link", { name: /Career legends/ })).toHaveCount(0);
  // One season of games: "All seasons" would be the same list, so no picker
  // and no separate submit button.
  const picker = page.getByRole("combobox", { name: "Choose a season for records" });
  await expect(picker).toHaveCount(0);
  await expect(page.getByRole("button", { name: "View records" })).toHaveCount(0);
  // A season link still works, and keeps a way back to the all-time book.
  const season = await db.season.findFirstOrThrow({ where: { isActive: true } });
  await page.goto(`/records?season=${season.id}`);
  await expect(page.getByRole("heading", { name: "Record book" })).toBeVisible();
  await expect(picker.locator("option:checked")).toContainText(season.name);
  await expect(picker.locator("option").first()).toHaveText("All seasons");
  const statsNav = page.getByRole("navigation", { name: "Statistics" });
  await expect(statsNav.getByRole("link", { name: "Leaders" })).toHaveAttribute("href", `/leaders?season=${season.id}`);
  await expect(statsNav.getByRole("link", { name: "Heroes" })).toHaveAttribute("href", `/meta?season=${season.id}`);
  await expect(statsNav.getByRole("link", { name: "Records" })).toHaveAttribute("href", `/records?season=${season.id}`);
  await page.setViewportSize({ width: 360, height: 812 });
  await expectNoHorizontalOverflow(page, "/records");
  assertNoErrors();
});

test("Hall of Fame waits for a champion instead of showing empty boards", async ({ page }) => {
  const assertNoErrors = trackPageErrors(page);
  // The midseason fixture has one season and no champion yet.
  await page.goto("/hall-of-fame");
  await expect(page.getByRole("heading", { name: "Hall of Fame", level: 1 })).toBeVisible();
  await expect(page.getByText("No champion yet", { exact: true })).toBeVisible();
  // The Stats tabs above link these pages too; the note has its own buttons.
  const next = page.locator("main .grid").filter({ has: page.getByRole("link", { name: "Record book", exact: true }) }).last();
  await expect(next.getByRole("link", { name: "Leaders", exact: true })).toHaveAttribute("href", "/leaders");
  await expect(next.getByRole("link", { name: "Record book", exact: true })).toHaveAttribute("href", "/records");
  await expect(page.getByRole("heading", { name: "Career honors" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Game performance" })).toHaveCount(0);
  await expect(page.getByText("Nobody has qualified yet.")).toHaveCount(0);
  await page.setViewportSize({ width: 360, height: 812 });
  await expectNoHorizontalOverflow(page, "/hall-of-fame");
  assertNoErrors();
});

test("player comparison lists real careers, normalizes invalid links, and exposes table semantics", async ({
  page,
}) => {
  const assertNoErrors = trackPageErrors(page);
  await page.goto("/players/compare");
  const playerA = page.getByRole("combobox", { name: "Player A" });
  const playerB = page.getByRole("combobox", { name: "Player B" });
  const options = page.getByRole("option");
  await untilHydrated(page, playerA);
  await playerA.click();
  await expect(options.nth(3)).toBeVisible();
  const listed = await options.evaluateAll((nodes) =>
    nodes.slice(0, 3).map((node) => ({
      id: (node as HTMLElement).dataset.player!,
      name: node.lastElementChild!.textContent!.trim(),
    })),
  );
  const ids = listed.map(({ id }) => id);
  const names = listed.map(({ name }) => name);
  expect(new Set(ids).size).toBe(3);
  // Choosing the first moves to the second box, and choosing that opens the
  // matchup; there is no button to press.
  await page.locator(`[role="option"][data-player="${ids[0]}"]`).click();
  await expect(playerB).toBeFocused();
  await page.locator(`[role="option"][data-player="${ids[1]}"]`).click();
  await expect(page).toHaveURL(
    new RegExp(`/players/compare\\?a=${ids[0]}&b=${ids[1]}$`),
  );

  await expect(
    page.getByRole("heading", { name: "Career numbers", level: 2 }),
  ).toBeVisible();
  const tape = page.getByRole("table", { name: /Career comparison between/ });
  await expect(tape).toBeVisible();
  for (const stat of ["Win rate", "Impact / game", "KDA", "Kill share"]) {
    await expect(tape.getByRole("rowheader", { name: stat })).toBeVisible();
  }
  await expect(page.getByText("stats led", { exact: true })).toBeVisible();
  const firstTitle = (await tape.locator("caption").innerText()).trim();
  await playerB.click();
  await page.locator(`[role="option"][data-player="${ids[2]}"]`).click();
  await expect(page).toHaveURL(new RegExp(`b=${ids[2]}$`));
  await expect(tape).not.toHaveAccessibleName(firstTitle);
  await page.goBack();
  await expect(playerA).toHaveValue(names[0]);
  await expect(playerB).toHaveValue(names[1]);
  await expect(tape).toHaveAccessibleName(firstTitle);
  await page.goForward();
  await expect(playerB).toHaveValue(names[2]);
  await expect(tape).not.toHaveAccessibleName(firstTitle);
  // Without scripts the plain GET form still opens the same matchup.
  const plain = await page.request.get(`/players/compare?a=${ids[1]}&b=${ids[0]}`);
  expect(plain.status()).toBe(200);
  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoHorizontalOverflow(page, "/players/compare");
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(
    page.getByRole("navigation", { name: "Statistics" }),
  ).toBeVisible();

  await page.goto(`/players/compare?a=${ids[0]}&b=${ids[0]}`);
  await expect(page.getByText("That's the same player twice")).toBeVisible();
  await page.goto(`/players/compare?a=${ids[0]}`);
  await expect(
    page.getByText("Pick two players", { exact: true }),
  ).toBeVisible();

  await page.goto(`/players/compare?a=not-a-player&b=${ids[1]}`);
  await expect(
    page.getByText("Player unavailable", { exact: true }),
  ).toBeVisible();
  await expect(playerA).toHaveValue("");
  await expect(playerB).toHaveValue(names[1]);

  await page.goto(`/players/compare?a=${ids[0]}&a=${ids[1]}&b=${ids[1]}`);
  await expect(
    page.getByText("Player unavailable", { exact: true }),
  ).toBeVisible();
  await expect(playerA).toHaveValue("");

  await page.goto(`/players/compare?a=e2e-mid-no-history&b=${ids[1]}`);
  await expect(
    page.getByText("Player unavailable", { exact: true }),
  ).toBeVisible();
  await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
    "content",
    /Compare players/i,
  );
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
    "href",
    /\/players\/compare$/,
  );
  assertNoErrors();
});

test("league news is deterministic, shareable, and usable on a phone", async ({
  page,
}) => {
  const assertNoErrors = trackPageErrors(page);
  const mediaUrl = "https://localhost:3212/e2e-news.gif";
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.route(mediaUrl, (route) =>
    route.fulfill({
      contentType: "image/gif",
      headers: { "cache-control": "no-store" },
      body: Buffer.from(
        "R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==",
        "base64",
      ),
    }),
  );
  await page.setViewportSize({ width: 360, height: 812 });
  await page.goto("/news");
  const headlines = page.locator("article[data-news-post] h2");
  await expect(page.getByRole("heading", { name: "League news", level: 1 })).toBeVisible();
  await expect(headlines.first()).toHaveText("Match night reminder");
  await expect(page.locator("#e2e-mid-news-pinned")).toContainText("Pinned");
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", /\/news$/);
  // Media stays out of the list: each headline opens its post.
  await expect(page.locator("article[data-news-post] img")).toHaveCount(0);
  await expectNoHorizontalOverflow(page, "/news");
  await headlines.first().getByRole("link").click();
  await expect(page).toHaveURL(/\/news\?post=e2e-mid-news-pinned#e2e-mid-news-pinned$/);
  await expect(page.getByRole("heading", { name: "Match night reminder", level: 1 })).toBeVisible();
  await page.getByRole("link", { name: "← All news" }).click();
  await page.getByRole("link", { name: "Week schedule published" }).click();
  await expect(page.getByRole("heading", { name: "Week schedule published", level: 1 })).toBeVisible();
  await expect(
    page.getByRole("link", {
      name: /Media attached to .*Week schedule published.*open animation/i,
    }),
  ).toBeVisible();
  // The address people shared before the list was headlines still opens it.
  await page.goto("/news#e2e-mid-news-latest");
  await expect(page).toHaveURL(/\/news\?post=e2e-mid-news-latest#e2e-mid-news-latest$/);
  await expectNoHorizontalOverflow(page, "a news post");
  assertNoErrors();
});

test("failed news media degrades to its source link", async ({ page }) => {
  const assertNoErrors = trackPageErrors(page);
  const mediaUrl = "https://localhost:3212/e2e-news.gif";
  await page.route(mediaUrl, (route) => route.abort("failed"));
  await page.goto("/news?post=e2e-mid-news-latest");
  await expect(
    page.locator(`a[href="${mediaUrl}"]`, { hasText: mediaUrl }),
  ).toBeVisible();
  assertNoErrors();
});

test("signed-out pick'em cards offer one sign-in button each", async ({
  page,
}) => {
  const assertNoErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/pickem");
  const upcoming = page.locator("section").filter({
    has: page.getByRole("heading", { name: /Upcoming matches/ }),
  });
  await expect(upcoming).toBeVisible();
  // No greyed-out team buttons that do nothing on tap: each card names the
  // matchup and carries one sign-in link that comes back to /pickem.
  await expect(upcoming.locator("button[aria-pressed]")).toHaveCount(0);
  const signIn = upcoming.getByRole("link", {
    name: /^Sign in with Steam to pick/,
  });
  await expect(signIn.first()).toBeVisible();
  await expect(signIn.first()).toHaveAttribute("href", "/login?next=/pickem");
  await expectNoHorizontalOverflow(page, "/pickem signed out");
  assertNoErrors();
});

test("public statistics metadata is route-specific and invalid archives are noindex not-found pages", async ({
  page,
}) => {
  await page.goto("/leaders");
  const brand = await page.getByRole("banner").locator("img[alt]").first().getAttribute("alt");
  expect(brand).toBeTruthy();
  for (const [path, description] of [
    ["/leaders", /season leaders/i],
    ["/meta", /heroes .+ players pick/i],
    ["/records", /all-time single-game/i],
    ["/fantasy", /salary-capped fantasy five/i],
    ["/pickem", /Call every .+ match/i],
  ] as const) {
    await page.goto(path);
    await expect(
      page.locator('meta[property="og:description"]'),
    ).toHaveAttribute("content", description);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      new RegExp(`${path.replace("/", "\\/")}$`),
    );
  }
  await expect(page.locator('meta[property="og:site_name"]')).toHaveAttribute(
    "content",
    brand!,
  );
  await expect(page.locator('meta[property="og:type"]')).toHaveAttribute(
    "content",
    "website",
  );

  // Root loading.tsx starts the response stream before Prisma can resolve the
  // archive lookup. Next 16 therefore documents this as a 200 response with a
  // not-found UI and an injected noindex directive. Preserve the shared page
  // loading experience and verify the complete browser-visible contract.
  for (const path of ["/leaders", "/meta", "/records", "/fantasy", "/pickem"]) {
    for (const query of [
      "season=definitely-missing",
      "season=one&season=two",
    ]) {
      const response = await page.goto(`${path}?${query}`);
      expect(response?.status()).toBe(200);
      await expect(
        page.getByRole("heading", { name: "Page not found" }),
      ).toBeVisible();
      await expect(page.locator('meta[name="robots"]').first()).toHaveAttribute(
        "content",
        /noindex/i,
      );
    }
  }

  // /recap only redirects now. Mid-season it opens Leaders; a link to a
  // season that doesn't exist lands on that season's (not found) page; and a
  // repeated key is a plain 404 rather than a guess at which season.
  await page.goto("/recap");
  await expect(page).toHaveURL(/\/leaders$/);
  await page.goto("/recap?season=definitely-missing");
  await expect(page).toHaveURL(/\/seasons\/definitely-missing$/);
  await expect(
    page.getByRole("heading", { name: "Page not found" }),
  ).toBeVisible();
  const repeatedRecap = await page.request.get("/recap?season=one&season=two", {
    maxRedirects: 0,
  });
  expect(repeatedRecap.status()).toBe(404);

  // Player history uses the same one-season selector, but a malformed key
  // previously fell back to "All seasons" instead of rejecting the URL.
  // Rosters live on /teams now; this fixture seeds no signups, so /players
  // itself has no profile links to follow.
  await page.goto("/teams");
  const profileHref = await page
    .locator('#main a[href^="/players/"]:not([href="/players/compare"])')
    .first()
    .getAttribute("href");
  expect(profileHref).toBeTruthy();
  // Profiles stay out of search results; their links still unfurl.
  await page.goto(profileHref!);
  await expect(page.locator('meta[name="robots"]').first()).toHaveAttribute(
    "content",
    "noindex, follow",
  );
  const profileResponse = await page.goto(
    `${profileHref}?season=one&season=two`,
  );
  expect(profileResponse?.status()).toBe(200);
  await expect(
    page.getByRole("heading", { name: "Page not found" }),
  ).toBeVisible();
  await expect(page.locator('meta[name="robots"]').first()).toHaveAttribute(
    "content",
    /noindex/i,
  );
});

test("league pages unfurl with their page name, the season and the fixture", async ({
  page,
}) => {
  // Discord shows og:title and og:description, not the tab title. They used
  // to read "GGD2L" and one shared sentence on every page below.
  await page.goto("/");
  const brand = await page.getByRole("banner").locator("img[alt]").first().getAttribute("alt");
  await expect(page).toHaveTitle(brand!);
  await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
    "content",
    / · (Regular season|Playoffs)$/,
  );
  for (const [path, title, description] of [
    ["/schedule", "Schedule", /fixtures, kickoff times, results and standings/],
    ["/teams", "Teams", /teams, rosters and results/],
    ["/players", "Players", /signup, standin and roster/],
    ["/seasons", "Seasons & champions", /champions, final standings and results/],
    ["/inhouse", "Inhouse", /Pick-up Dota 2 games/],
    ["/scrims", "Scrims", /book casual league scrims/],
  ] as const) {
    await page.goto(path);
    await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
      "content",
      title,
    );
    await expect(
      page.locator('meta[property="og:description"]'),
    ).toHaveAttribute("content", description);
    await expect(page.locator('meta[property="og:description"]')).not.toHaveAttribute(
      "content",
      /4\.5K/,
    );
  }

  // A fixture names its round and teams, then its kickoff, live score or result.
  await page.goto("/schedule");
  const matchHref = await page
    .locator('#main a[href^="/matches/"]')
    .first()
    .getAttribute("href");
  expect(matchHref).toBeTruthy();
  await page.goto(matchHref!);
  await expect(page.locator('meta[property="og:title"]')).toHaveAttribute(
    "content",
    /^.+ · .+ vs .+$/,
  );
  await expect(
    page.locator('meta[property="og:description"]'),
  ).toHaveAttribute(
    "content",
    / · (.+ won \d+–\d+|Drawn \d+–\d+|Live · \d+–\d+ · Best of \d+|.+ · Best of \d+)/,
  );
});

test("match, team, player and season links unfurl with their own picture", async ({
  page,
}) => {
  // Each render compiles its route on first hit in the dev server.
  test.setTimeout(120_000);
  const assertNoErrors = trackPageErrors(page);
  // Discord draws og:image and X twitter:image. These four pages draw their
  // own (the opengraph-image and twitter-image files beside each page). The
  // failure is silent: a page whose metadata names an image keeps the
  // league's, so the tags are checked here, in the rendered head.
  const picturePath = async (selector: string) => {
    const content = await page.locator(selector).getAttribute("content");
    const url = new URL(content!);
    return url.pathname + url.search;
  };
  const expectPicture = async (path: string) => {
    const picture = await page.request.get(path);
    expect(picture.status(), path).toBe(200);
    expect(picture.headers()["content-type"]).toBe("image/png");
    expect(picture.headers()["cache-control"]).toMatch(/max-age=300/);
    expect([...(await picture.body()).subarray(0, 4)]).toEqual([
      0x89, 0x50, 0x4e, 0x47,
    ]);
  };
  const expectOwnPicture = async (path: string, kind: string) => {
    await page.goto(path);
    const og = await picturePath('meta[property="og:image"]');
    expect(og, path).toMatch(new RegExp(`^/${kind}/[^/]+/opengraph-image(\\?|$)`));
    expect(await picturePath('meta[name="twitter:image"]'), path).toMatch(
      new RegExp(`^/${kind}/[^/]+/twitter-image(\\?|$)`),
    );
    await expectPicture(og);
  };

  await page.goto("/schedule");
  const matchHref = await page
    .locator('#main a[href^="/matches/"]')
    .first()
    .getAttribute("href");
  await expectOwnPicture(matchHref!, "matches");
  // X's copy is its own route.
  await expectPicture(await picturePath('meta[name="twitter:image"]'));

  await page.goto("/teams");
  const teamHref = await page
    .locator('#main a[href^="/teams/"]')
    .first()
    .getAttribute("href");
  await expectOwnPicture(teamHref!, "teams");
  const playerHref = await page
    .locator('#main a[href^="/players/"]:not([href="/players/compare"])')
    .first()
    .getAttribute("href");
  await expectOwnPicture(playerHref!, "players");

  const season = await db.season.findFirstOrThrow({ where: { isActive: true } });
  await expectOwnPicture(`/seasons/${season.id}`, "seasons");

  // The inhouse queue's invite link draws the queue (/inhouse/queue, its
  // address changing with the counts it shows), though /inhouse's own
  // folder draws the night's.
  await page.goto("/inhouse?join=1");
  const queuePicture = await picturePath('meta[property="og:image"]');
  expect(queuePicture).toMatch(/^\/inhouse\/queue\/opengraph-image\?v=\d+-\d+$/);
  expect(await picturePath('meta[name="twitter:image"]')).toMatch(
    /^\/inhouse\/queue\/twitter-image\?v=\d+-\d+$/,
  );
  await expectPicture(queuePicture);

  // Schedule is the running season's page, so it carries the season's.
  await page.goto("/schedule");
  expect(
    (await picturePath('meta[property="og:image"]')).split("?")[0],
  ).toBe(`/seasons/${season.id}/opengraph-image`);
  // Every other page keeps the league's own picture (each region has its own).
  await page.goto("/teams");
  expect(
    (await picturePath('meta[property="og:image"]')).split("?")[0],
  ).toBe(LEAGUE_CONFIG.branding.openGraphImage);
  // A page that doesn't exist has no picture either.
  expect(
    (await page.request.get("/matches/not-a-match/opengraph-image")).status(),
  ).toBe(404);
  assertNoErrors();
});

test("Share copies the page's own link on a desktop", async ({
  page,
  context,
  baseURL,
}) => {
  const assertNoErrors = trackPageErrors(page);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/schedule");
  const matchHref = await page
    .locator('#main a[href^="/matches/"]')
    .first()
    .getAttribute("href");
  // A query on the address the viewer is at stays out of the shared link.
  await page.goto(`${matchHref}?ref=e2e`);
  await page.getByRole("button", { name: "Share", exact: true }).click();
  await expect(
    page.getByText("Link copied. Paste it in Discord to show its preview."),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Copied", exact: true }),
  ).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    new URL(matchHref!, baseURL).href,
  );
  assertNoErrors();
});

test("public stat and content pages stay inside a 360px viewport", async ({
  page,
}) => {
  const assertNoErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 360, height: 812 });
  for (const path of [
    "/meta",
    "/records",
    "/players/compare",
    "/news",
    "/how-it-works",
  ]) {
    await page.goto(path);
    await expectNoHorizontalOverflow(page, path);
  }
  assertNoErrors();
});

test("team page renders roster, form, and the what-we-need card", async ({
  page,
}) => {
  const assertNoErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/teams");
  await expect(page.getByRole("heading", { name: "Teams" })).toBeVisible();
  // Into the first team's page via its standings-ordered card link.
  await page.locator('#main a[href^="/teams/"]').first().click();
  await expect(page).toHaveURL(/\/teams\/.+/);
  await expect(page.getByText("Roster").first()).toBeVisible();
  // A single round robin meets each opponent once, and those results are
  // already the Matches list, so there is no Head-to-head card to repeat
  // them (the postseason spec covers a playoff rematch).
  await expect(
    page.getByRole("heading", { name: "Head-to-head", exact: true }),
  ).toHaveCount(0);
  // On a phone the page opens on the next or live series, then the roster;
  // the full fixture list is one tab away.
  const top = (selector: string) =>
    page
      .locator(selector)
      .evaluate((element) => element.getBoundingClientRect().top);
  const rosterTop = await top("#team-roster");
  await expect(page.locator("#team-matches")).toBeHidden();
  if ((await page.locator("#team-overview").count()) > 0) {
    expect(await top("#team-overview")).toBeLessThan(rosterTop);
  }
  await expectNoHorizontalOverflow(page, "/teams/[id]");

  // The rank badge opens the standings, and the Matches card carries the
  // same "Add to calendar" menu as Schedule, offering this team's feed.
  const teamId = new URL(page.url()).pathname.split("/").pop();
  await expect(
    page.getByRole("link", { name: /^#\d+ of \d+ in the standings$/ }),
  ).toHaveAttribute("href", "/schedule#standings");
  await openPageTab(page, "Team pages", "Matches");
  const matches = page.locator("#team-matches");
  await matches
    .getByRole("button", { name: "Add to calendar", exact: true })
    .click();
  const download = matches.getByRole("link", {
    name: "Download .ics file",
    exact: true,
  });
  await expect(download).toHaveAttribute(
    "href",
    `/api/calendar?team=${teamId}`,
  );
  await expectNoHorizontalOverflow(page, "/teams/[id] calendar menu");
  await page.keyboard.press("Escape");
  await expect(download).toHaveCount(0);
  assertNoErrors();
});

// The /teams roster chip racks wrap on every phone, and each chip is a
// PlayerLink carrying its own py-0.5 — the combination that splits TAP_SAFE's
// pair through twMerge and leaves a chip occupying 26px while reserving 18px.
// Measured before the fix: 7 overlapping pairs at 375px, each a 2px band over
// ~120px of width, where the tap opened the player on the row above. No
// existing check could see it — the chips are comfortably over WCAG's 24px
// floor, and there is no wrapped text to measure a ratio on.
test("teams roster chips do not overlap on a phone", async ({ page }) => {
  const assertNoErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto("/teams?view=cards");
  const chip = page.locator('#main a[href^="/players/"]').first();
  await chip.waitFor({ state: "visible", timeout: 10_000 });
  // The racks are the point of this test; assert they rendered rather than
  // letting an empty page report a clean bill of health.
  await expect
    .poll(() => page.locator('#main a[href^="/players/"]').count())
    .toBeGreaterThan(4);
  // Page-wide: this covers both the wrapped roster chips and each team title
  // beside its crest link. PlayerLink's TAP_SAFE outdent makes insufficient
  // spacing a real ambiguous tap target, not a visual-only gap.
  await expectNoOverlappingTargets(page, "/teams rosters");
  await expectNoHorizontalOverflow(page, "/teams");
  assertNoErrors();
});

// Each team card carries its roster's average signup MMR (rosterAverageMmr,
// the team page's "Avg MMR") beside the record. The fixture's rosters have no
// signups, so this gives one team's members signups, one of them with no MMR
// (unknown, left out of the average), and removes them afterwards.
test("team cards show the roster's average MMR", async ({ page }) => {
  const assertNoErrors = trackPageErrors(page);
  const season = await db.season.findFirstOrThrow({ where: { isActive: true } });
  const team = await db.team.findFirstOrThrow({
    where: { seasonId: season.id },
    include: { members: { orderBy: { id: "asc" } } },
    orderBy: { draftOrder: "asc" },
  });
  const mmrs = [3200, 0, 4100, 3650, 2900];
  const signups = team.members.map((member, i) => ({
    id: `e2e-avg-mmr-${member.id}`,
    seasonId: season.id,
    userId: member.userId,
    mmr: mmrs[i % mmrs.length],
  }));
  const known = signups.map((s) => s.mmr).filter((mmr) => mmr > 0);
  const expected = Math.round(known.reduce((a, b) => a + b, 0) / known.length);
  await db.registration.createMany({ data: signups });
  try {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/teams?view=cards");
    const figure = page.locator("#main").getByText(`${expected} avg MMR`, {
      exact: true,
    });
    await expect(figure).toHaveCount(1);
    await expect(figure).toBeVisible();
    // Only that team has signups here; the others show no figure at all
    // rather than a zero.
    await expect(page.locator("#main").getByText(/ avg MMR$/)).toHaveCount(1);
    await expectNoHorizontalOverflow(page, "/teams with an average MMR");
  } finally {
    await db.registration.deleteMany({
      where: { id: { in: signups.map((s) => s.id) } },
    });
  }
  assertNoErrors();
});

// /leaders shipped a 188px horizontal page scroll at 390px: its board grid was
// `grid gap-4 sm:grid-cols-2` with no base column, so below `sm` the implicit
// track was `auto` and sized itself to a leaderboard row's max-content (560px
// in a 390px viewport). Exactly the failure CLAUDE.md's grid-cols-1 rule
// exists to prevent, on a page that had no tripwire pointed at it.
test("leaders has no horizontal page overflow on a phone", async ({ page }) => {
  const assertNoErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 360, height: 812 });
  await page.goto("/leaders");
  await expect(page.getByRole("heading", { name: "Leaders" })).toBeVisible();
  await expectNoHorizontalOverflow(page, "/leaders");
  assertNoErrors();
});

// The pool is a column-aligned grid whose tracks change three times between
// 390px and 1440px — exactly the shape that leaks page width when a track is
// sized by its content instead of by `minmax(0,1fr)`.
test("players page has no horizontal page overflow on a phone", async ({
  page,
}) => {
  const assertNoErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 360, height: 812 });
  await page.goto("/players");
  await expect(page.getByRole("heading", { name: "Players" })).toBeVisible();
  await expectNoHorizontalOverflow(page, "/players");
  assertNoErrors();
});

test("a player profile renders career stats and the report card", async ({
  page,
}) => {
  const assertNoErrors = trackPageErrors(page);
  // Rostered players are listed on /teams; this fixture seeds no signups, so
  // the /players pool is empty.
  await page.goto("/teams");
  // Skip any "Compare players" action link — pick a real profile link.
  await page
    .locator('#main a[href^="/players/"]:not([href*="compare"])')
    .first()
    .click();
  await expect(page).toHaveURL(/\/players\/.+/);
  const tabs = page.getByRole("navigation", { name: "Player pages" });
  await tabs.getByRole("link", { name: "Games", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Report card" })).toBeVisible();
  await tabs.getByRole("link", { name: "Career", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Season by season" })).toBeVisible();
  assertNoErrors();
});

test("a record holder's overview shows the record, and nothing sits off the page's edges", async ({ page }) => {
  const assertNoErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/records");
  await page.locator("#player-records").locator('a[href^="/players/"]').first().click();
  await expect(page).toHaveURL(/\/players\/[^/]+$/);
  const bounds = async (id: string) => {
    const section = page.locator(`#${id}`);
    await expect(section).toBeVisible();
    return section.evaluate((element) => {
      const { left, right } = element.getBoundingClientRect();
      return { left, right };
    });
  };
  const overview = await bounds("player-overview");
  const records = await bounds("player-records");
  expect(Math.abs(records.left - overview.left)).toBeLessThan(2);
  expect(Math.abs(records.right - overview.right)).toBeLessThan(2);
  assertNoErrors();
});

// This page shipped the flex collapse TWICE, in both of its flavours, and each
// needs a different probe.
//
// The hero (wrapping flavour): a `min-w-0` name column sharing a line with the
// non-shrinking team card. The column rendered 12px wide, the h1 went one
// character per line at 504px tall, and the Dotabuff/OpenDota links were
// squeezed to 57px and pushed ~940px down. A player reported it as "the
// Dotabuff link doesn't work"; it could not be reproduced on a desktop because
// the row is healthy from 640px up.
//
// The "Seasons" card (truncating flavour): a `min-w-0 flex-1` team link
// against three shrink-0 siblings, so the team name rendered 36px of its
// 119px at 375px and 0px at 320px — gone, with no ellipsis worth reading.
//
// 375px, not 390px: the Seasons row is only ~44% collapsed at 390 and would
// slip under the threshold. The team card triggers the hero half, so the walk
// below insists on a rostered profile rather than measuring an arbitrary one.
test("a player profile hero survives a phone", async ({ page }) => {
  const assertNoErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 360, height: 812 });
  await page.goto("/teams");
  await page.locator('#main a[href^="/teams/"]').first().click();
  await expect(page).toHaveURL(/\/teams\/.+/);
  // The roster streams in behind <Suspense>; collecting hrefs before it lands
  // yields only the shell's links (the captain, who in this fixture holds no
  // TeamMember row) and the walk below then finds nothing.
  await expect
    .poll(() => page.locator('#main a[href^="/players/"]').count())
    .toBeGreaterThan(2);

  // Walk the roster until a profile actually renders the team card. Taking the
  // first link is not enough: the fixture's team pages also link users who
  // hold no TeamMember row, whose profiles render no card and so do not
  // exercise the bug at all — which is precisely the way this test could pass
  // while measuring nothing.
  const hrefs = await page
    .locator('#main a[href^="/players/"]')
    .evaluateAll((els) => [
      ...new Set(
        els
          .map((e) => (e as HTMLAnchorElement).getAttribute("href") || "")
          .filter((h) => h && !h.includes("compare")),
      ),
    ]);
  let rostered = "";
  for (const href of hrefs) {
    await page.goto(href);
    // The hero streams too, so an immediate isVisible() is answered before the
    // card exists and every candidate reads as unrostered. Wait for the hero's
    // own h1 first, then give the team card its own short wait.
    await page
      .locator("#main h1")
      .first()
      .waitFor({ state: "visible", timeout: 10_000 });
    const hasTeamCard = await page
      .locator('#main a[href^="/teams/"]')
      .first()
      .waitFor({ state: "visible", timeout: 2_000 })
      .then(() => true)
      .catch(() => false);
    if (hasTeamCard) {
      rostered = href;
      break;
    }
  }
  expect(
    rostered,
    "no rostered player profile reachable — the team card is the flex sibling that triggers the collapse, so without it this test measures nothing",
  ).not.toEqual("");

  await expectNoSqueezedText(page, "/players/[id]");
  await expectNoCollapsedTruncation(page, "/players/[id]");
  await expectNoOverlappingTargets(page, "/players/[id]");
  await expectNoHorizontalOverflow(page, "/players/[id]");
  await expectTapTargets(page, "/players/[id]");

  // The team history on the Career tab once squeezed its team name to 18% of
  // itself beside the season (as the old Seasons card). It must read in full.
  await page.goto(rostered.split("?")[0] + "/career");
  const team = page.locator('#career-timeline a[href^="/teams/"]').first();
  await expect(team).toBeVisible();
  expect(await team.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await expectNoSqueezedText(page, "/players/[id]/career");
  await expectNoCollapsedTruncation(page, "/players/[id]/career");
  await expectNoHorizontalOverflow(page, "/players/[id]/career");
  assertNoErrors();
});

// The season card: the trading-card panel in a profile's header, and the
// picture the profile's link unfurls into. The fixture's last team carries
// its longest name ("The Couriers of Catastrophe With Very Long Name"), the
// widest thing a card holds, and its drafted players were bought for more
// than $0, so the card has a role to name.
test("a player's season card names their season and team, and is their link picture", async ({
  page,
}) => {
  // The picture compiles its route on first hit in the dev server.
  test.setTimeout(90_000);
  const assertNoErrors = trackPageErrors(page);
  const member = await db.teamMember.findFirstOrThrow({
    where: { season: { isActive: true }, isCaptain: false },
    orderBy: [{ team: { draftOrder: "desc" } }, { userId: "asc" }],
    include: { user: true, team: true, season: true },
  });
  const profile = `/players/${member.userId}`;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(profile);
  const name = page.locator("#main h1").first();
  await expect(name).toHaveText(member.user.name);
  const card = page.getByTestId("player-season-card");
  await expect(card).toBeVisible();
  // The season and how they joined it (their tenure: this fixture's
  // rosters are captured rows, so "Drafted for" their price).
  await expect(card).toContainText(
    member.price > 0
      ? `${member.season.name} · Drafted for $${member.price}`
      : member.season.name,
  );
  // Their team that season, one tap away, in its colour.
  const team = card.locator(`a[href="/teams/${member.teamId}"]`);
  await expect(team).toBeVisible();
  await expect(team).toContainText(member.team.name);
  await expect(
    card.locator(`[data-team-hue="${member.teamId}"]`).first(),
  ).toBeAttached();
  // They have league games, so the card shows what they played.
  await expect(card.getByText("Career heroes", { exact: true })).toBeVisible();
  const heroes = await card.getByRole("listitem").count();
  expect(heroes).toBeGreaterThanOrEqual(1);
  expect(heroes).toBeLessThanOrEqual(3);
  // No signup in this fixture: no MMR on the card.
  await expect(card.getByText("MMR", { exact: true })).toHaveCount(0);

  // Below lg the card takes its own line under the name, never a slice of
  // the name's row.
  const nameBox = (await name.boundingBox())!;
  const cardBox = (await card.boundingBox())!;
  expect(cardBox.y).toBeGreaterThanOrEqual(nameBox.y + nameBox.height);
  await expectNoHorizontalOverflow(page, "/players/[id] season card");
  await expectNoSqueezedText(page, "/players/[id] season card");
  await expectTapTargets(page, "/players/[id] season card");

  // From lg it sits in the header's right slot, beside the name.
  await page.setViewportSize({ width: 1280, height: 900 });
  const wideName = (await name.boundingBox())!;
  const wideCard = (await card.boundingBox())!;
  expect(wideCard.x).toBeGreaterThanOrEqual(wideName.x + wideName.width);
  expect(wideCard.y).toBeLessThan(wideName.y + wideName.height);
  await expectNoHorizontalOverflow(page, "/players/[id] season card, desktop");

  // The same card is the link's picture, on Discord and on X: drawn for this
  // player, not the league's fallback (a 307 to the league's image, which
  // maxRedirects: 0 refuses to follow).
  for (const [selector, route] of [
    ['meta[property="og:image"]', "opengraph-image"],
    ['meta[name="twitter:image"]', "twitter-image"],
  ] as const) {
    const url = new URL((await page.locator(selector).getAttribute("content"))!);
    expect(url.pathname).toBe(`${profile}/${route}`);
    const path = url.pathname + url.search;
    const picture = await page.request.get(path, { maxRedirects: 0 });
    expect(picture.status(), path).toBe(200);
    expect(picture.headers()["content-type"], path).toBe("image/png");
    expect(picture.headers()["cache-control"], path).toMatch(/max-age=300/);
    expect([...(await picture.body()).subarray(0, 4)], path).toEqual([
      0x89, 0x50, 0x4e, 0x47,
    ]);
  }
  assertNoErrors();
});

// The pages carrying the most links per pixel — leaderboards, the pool, the
// cross-table — are where a 16px text link hides most easily.
for (const [label, path] of [
  ["/leaders", "/leaders"],
  ["/players", "/players"],
  ["/schedule", "/schedule"],
  ["/", "/"],
] as const) {
  test(`${label} tap targets clear WCAG 2.5.8`, async ({ page }) => {
    const assertNoErrors = trackPageErrors(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(path);
    await page.waitForTimeout(1200);
    await expectTapTargets(page, label);
    assertNoErrors();
  });
}
