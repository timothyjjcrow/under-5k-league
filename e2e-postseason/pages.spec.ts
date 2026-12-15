import { execFileSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { POSTSEASON_DB_URL } from "../playwright.postseason.config";
import {
  expectNoHorizontalOverflow,
  trackPageErrors,
} from "../e2e-mid/helpers";

const npx = process.platform === "win32" ? "npx.cmd" : "npx";

for (const archived of [false, true]) {
  test(`How it works points to what's next ${archived ? "when the next season opens" : "after the final"}`, async ({
    page,
  }) => {
    const assertNoErrors = trackPageErrors(page);
    await reseed(page, "complete", archived);
    await page.goto("/how-it-works");
    const main = page.locator("#main");
    if (archived) {
      // The next season is in signups: its one button is the header's join
      // link ("Season 10 (fixture)" is too long to name).
      await expect(
        main.getByRole("link", { name: "Join the season" }),
      ).toHaveAttribute("href", "/login?next=/me");
    } else {
      // A finished season has nothing to sign up for until the next one.
      await expect(main.getByRole("link", { name: /^Join the season/ })).toHaveCount(0);
      await expect(
        main.getByRole("link", { name: "Sign up as a standin" }),
      ).toHaveCount(0);
    }
    await expect(page.locator('main a[href="/draft"]')).toHaveCount(0);
    assertNoErrors();
  });
}

async function expireFixtureCache(page: Page) {
  const cache = await page.request.post("/api/test/cache");
  expect(cache.ok()).toBe(true);
}

async function reseed(
  page: Page,
  mode: "playoffs" | "complete",
  archive = false,
) {
  const env = {
    ...process.env,
    DATABASE_URL: POSTSEASON_DB_URL,
    FIXTURE_MODE: mode,
  };
  execFileSync(npx, ["tsx", "e2e-postseason/seed.ts"], {
    cwd: process.cwd(),
    env,
    stdio: "pipe",
  });
  execFileSync(npx, ["tsx", "e2e-postseason/seed-side-games.ts"], {
    cwd: process.cwd(),
    env,
    stdio: "pipe",
  });
  if (archive) {
    execFileSync(npx, ["tsx", "e2e-postseason/archive.ts"], {
      cwd: process.cwd(),
      env,
      stdio: "pipe",
    });
  }
  await expireFixtureCache(page);
}

async function removeImportedGames(page: Page) {
  execFileSync(npx, ["tsx", "e2e-postseason/remove-games.ts"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      DATABASE_URL: POSTSEASON_DB_URL,
    },
    stdio: "pipe",
  });
  await expireFixtureCache(page);
}

async function corruptChampion(page: Page) {
  execFileSync(npx, ["tsx", "e2e-postseason/corrupt-champion.ts"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      DATABASE_URL: POSTSEASON_DB_URL,
    },
    stdio: "pipe",
  });
  await expireFixtureCache(page);
}

async function championName(page: Page): Promise<string> {
  const label = page.getByText("Season 9 (fixture) Champion", { exact: true });
  await expect(label).toBeVisible();
  const name = (
    await label.locator("..").locator('a[href^="/teams/"]').textContent()
  )?.trim();
  expect(name).toBeTruthy();
  return name!;
}

async function expectStatValue(
  page: Page,
  label: string,
  expected: number | string,
) {
  const stat = page.getByText(label, { exact: true }).locator("..");
  await expect(stat.locator(":scope > div").nth(1)).toHaveText(
    String(expected),
  );
}

test("mid-playoffs renders the real bracket and supports tracing a run", async ({
  page,
}) => {
  await reseed(page, "playoffs");
  const assertNoErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto("/");

  await expect(
    page.getByRole("heading", { name: "Season 9 (fixture)" }),
  ).toBeVisible();
  // The schedule keeps one name in every phase; the page's own heading is
  // what says "Playoffs".
  const primaryNav = page.getByRole("navigation", { name: "Primary" }).first();
  await expect(
    primaryNav.getByRole("link", { name: "Schedule", exact: true }),
  ).toBeVisible();
  await expect(
    primaryNav.getByRole("link", { name: "Playoffs", exact: true }),
  ).toHaveCount(0);
  // The round in progress leads and the bracket follows it. The finished
  // regular-season table is one link to Schedule, not printed on Home.
  const round = page.getByRole("heading", {
    name: "The round in progress",
    level: 2,
  });
  const bracketTitle = page.getByRole("heading", {
    name: "Playoff bracket",
    level: 2,
  });
  await expect(round).toBeVisible();
  expect((await round.boundingBox())!.y).toBeLessThan(
    (await bracketTitle.boundingBox())!.y,
  );
  await expect(
    page.getByRole("table", { name: "League standings", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.locator("#main").getByRole("link", { name: "Regular-season table" }),
  ).toHaveAttribute("href", "/schedule#standings");
  const bracket = page.getByRole("region", { name: "Playoff bracket" });
  await expect(bracket).toBeVisible();
  await expect(
    bracket.getByRole("heading", { name: "Quarterfinals", level: 3 }),
  ).toHaveCount(2);
  await expect(
    bracket.getByRole("heading", { name: "Semifinals", level: 3 }),
  ).toHaveCount(2);
  await expect(
    bracket.getByRole("heading", { name: "Grand final", level: 3 }),
  ).toBeVisible();
  await expect(
    bracket.getByRole("img", { name: "The trophy awaits" }),
  ).toBeVisible();
  await expect(bracket.getByText("TBD", { exact: true })).toHaveCount(2);
  await expect(
    bracket.getByRole("link", { name: /final at .*best of 3/i }),
  ).toHaveCount(5);
  await expect(
    bracket.getByRole("link", { name: /best of 3.*View match details/i }),
  ).toHaveCount(6);

  const traceButtons = bracket.locator('button[title^="Trace "]');
  await expect(traceButtons.first()).toBeVisible();
  const title = await traceButtons.first().getAttribute("title");
  expect(title).toBeTruthy();
  const sameTeam = bracket.getByTitle(title!, { exact: true });
  const occurrenceCount = await sameTeam.count();
  expect(occurrenceCount).toBeGreaterThan(1);
  await traceButtons.first().click();
  for (let index = 0; index < occurrenceCount; index++) {
    await expect(sameTeam.nth(index)).toHaveAttribute("aria-pressed", "true");
  }

  // Each semifinal's page says what the series decides. The finished one
  // (the only 2–0) names who went through and who is out, and links to the
  // bracket since the final isn't built yet; the open one names the
  // finalist waiting for its winner.
  const decidedSemi = bracket.getByRole("link", {
    name: /^Playoff match: .+, final at 2 to 0, best of 3/,
  });
  await expect(decidedSemi).toHaveCount(1);
  await decidedSemi.click();
  await expect(page).toHaveURL(/\/matches\//);
  const decidedLine = page.locator("#main p", {
    hasText: "went through to the grand final",
  });
  await expect(decidedLine).toContainText(
    /^.+ went through to the grand final to play the winner of .+ vs .+; .+ was knocked out\./,
  );
  await expect(
    decidedLine.getByRole("link", { name: "Bracket", exact: true }),
  ).toHaveAttribute("href", "/schedule#playoff-bracket");
  const finalist = (await decidedLine.textContent())!.split(
    " went through",
  )[0];

  await page.goto("/");
  const openSemi = page
    .getByRole("region", { name: "Playoff bracket" })
    .getByRole("link", {
      name: /^Playoff match: .+, (scheduled for .+|details available), best of 3/,
    });
  await expect(openSemi).toHaveCount(1);
  await openSemi.click();
  await expect(page).toHaveURL(/\/matches\//);
  await expect(
    page.getByText(
      `The winner goes through to the grand final to play ${finalist}; the loser is knocked out.`,
      { exact: true },
    ),
  ).toBeVisible();

  assertNoErrors();
});

test("postseason admin controls expose only safe phase and bracket recovery", async ({
  page,
}) => {
  await reseed(page, "playoffs");
  const assertNoErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 360, height: 812 });
  await page.goto("/api/auth/dev?name=Postseason%20Admin&admin=1");
  await page.goto("/admin");

  await expect(
    page.getByRole("heading", { name: "Admin", exact: true }),
  ).toBeVisible();
  // Mid-playoffs the phase card has no forward button (Complete is automatic),
  // and every other phase move sits in the folded "Fix the phase" section,
  // which stays shut because nothing needs fixing.
  // The current phase is marked in the progress row, never offered as a
  // button that could only move the league to where it already is.
  await expect(
    page
      .getByRole("list", { name: "Season phases" })
      .locator('li[aria-current="step"]'),
  ).toHaveText(/Playoffs/);
  const fixPhase = page.locator("summary", { hasText: "Fix the phase" });
  await expect(fixPhase.locator("xpath=..")).not.toHaveAttribute("open", "");
  await fixPhase.click();
  await expect(
    page.getByRole("button", { name: "Playoffs", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Signups", exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Draft", exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Regular season", exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Complete", exact: true }),
  ).toBeDisabled();
  await expect(
    page
      .getByText(/Use Return to regular season so the existing bracket/i)
      .first(),
  ).toBeVisible();
  await expectNoHorizontalOverflow(page, "/admin phase control mid-playoffs");

  // Schedule & results and Playoffs are on Matches.
  await page.goto("/admin/matches");
  await expect(
    page.getByRole("button", { name: "Regenerate schedule", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByText(/A regular-season result or imported game already exists/i),
  ).toBeVisible();
  // The Playoffs card lists the series still to play; the decided ones and
  // the two bracket repairs are folded away beneath them.
  const playoffs = page.locator("#playoffs");
  await expect(
    playoffs.getByRole("heading", { name: /Series to play/ }),
  ).toBeVisible();
  const decided = playoffs.locator("summary", { hasText: "Decided series" });
  await expect(decided.locator("xpath=..")).not.toHaveAttribute("open", "");
  await decided.click();
  await expect(
    playoffs.getByText(/already advanced a later playoff round/i).first(),
  ).toBeVisible();
  const fixBracket = playoffs.locator("summary", {
    hasText: "Fix the bracket",
  });
  await expect(fixBracket.locator("xpath=..")).not.toHaveAttribute("open", "");
  await fixBracket.click();
  await expect(
    page.getByRole("button", { name: "Reset playoffs", exact: true }),
  ).toBeEnabled();
  await expect(
    page.getByRole("button", {
      name: "Return to regular season",
      exact: true,
    }),
  ).toBeEnabled();
  await expectNoHorizontalOverflow(page, "/admin/matches postseason controls");

  // The handoff is on Season, locked until a champion is crowned.
  await page.goto("/admin/season");
  await expect(
    page.getByRole("button", { name: "Open signups" }),
  ).toHaveCount(0);
  await page.locator("#adm-new-season > summary").click();
  await expect(page.getByText("Handoff locked", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Need to cancel this unfinished season?", { exact: true }),
  ).toBeVisible();
  await expectNoHorizontalOverflow(page, "/admin/season postseason handoff");

  assertNoErrors();
});

test("the playoff bracket scrolls inside itself at 360px, not across the page", async ({
  page,
}) => {
  await reseed(page, "playoffs");
  const assertNoErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 360, height: 812 });
  await page.goto("/schedule");

  // Phones lead with the round list; the drawn bracket (wider than a phone
  // once it has wings) is folded underneath it until asked for.
  const section = page.locator("#playoff-bracket");
  const scroller = page.getByRole("region", { name: "Playoff bracket" });
  await expect(scroller).toBeHidden();
  await expect(
    section.getByRole("button", { name: /^Quarterfinals/ }),
  ).toBeVisible();
  await expectNoHorizontalOverflow(page, "/schedule postseason round list");
  await section.locator("summary").filter({ hasText: "Full bracket" }).click();
  await expect(scroller).toBeVisible();
  const dimensions = await scroller.evaluate((element) => ({
    clientWidth: element.clientWidth,
    scrollWidth: element.scrollWidth,
  }));
  expect(dimensions.scrollWidth).toBeGreaterThan(dimensions.clientWidth);
  await expectNoHorizontalOverflow(page, "/schedule postseason bracket");

  await scroller.focus();
  const beforeArrow = await scroller.evaluate((element) => element.scrollLeft);
  await scroller.press("ArrowRight");
  await expect
    .poll(() => scroller.evaluate((element) => element.scrollLeft))
    .toBeGreaterThan(beforeArrow);

  const trace = scroller.locator('button[title^="Trace "]').first();
  await trace.click();
  await expect(trace).toHaveAttribute("aria-pressed", "true");

  const jump = section.getByRole("group", { name: "Jump within bracket" });
  await jump.getByRole("button", { name: "Final" }).click();
  const middle = (dimensions.scrollWidth - dimensions.clientWidth) / 2;
  await expect.poll(() => scroller.evaluate((el) => el.scrollLeft)).toBeCloseTo(middle, -1);
  await jump.getByRole("button", { name: /Right/ }).click();
  await expect.poll(() => scroller.evaluate((el) => el.scrollLeft)).toBeCloseTo(2 * middle, -1);
  await jump.getByRole("button", { name: /Left/ }).click();
  await expect.poll(() => scroller.evaluate((el) => el.scrollLeft)).toBe(0);
  const follow = section.getByRole("combobox", { name: "Follow a team through the playoff bracket" });
  await follow.selectOption({ index: 1 });
  await expect(scroller.locator('button[aria-pressed="true"]').first()).toBeVisible();
  await follow.selectOption("");
  await expect(scroller.locator('button[aria-pressed="true"]')).toHaveCount(0);

  if (process.env.BRACKET_CAPTURE_DIR) {
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: width < 640 ? 844 : 980 });
      await page.evaluate(() => document.fonts.ready);
      await page.waitForTimeout(300);
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.screenshot({
        path: `${process.env.BRACKET_CAPTURE_DIR}/bracket-${width}.png`,
        fullPage: true,
        animations: "disabled",
        style: "nextjs-portal,.mobile-dock{display:none!important}",
      });
    }
  }
  assertNoErrors();
});

// Mid-semifinals: all four quarterfinals played, one semifinal played, the
// other still to come. Each /teams card says where its team stands, teams
// still alive lead, and an eliminated team's own page says it is out.
const PLAYOFF_STATUS =
  /^(Through to the (grand final|semifinals)|(Quarterfinal|Semifinal|Grand final) vs .+|Out in the (quarterfinal|semifinal|grand final) \(lost .+\)|Champion|Runner-up \(lost the grand final .+\)|Missed the playoffs)$/;

async function playoffStatusLines(page: Page): Promise<string[]> {
  // allTextContents() does not wait. After goto the rosters can still sit in
  // React's hidden streaming container (<div hidden id="S:…">) until the
  // Suspense reveal runs, where the role query finds no region at all. Wait
  // for the region to be revealed; the boundary swaps in whole, so every
  // card's status line is there once it is.
  const rosters = page.getByRole("region", { name: "Team rosters" });
  await expect(rosters).toBeVisible();
  const texts = await rosters.locator("p").allTextContents();
  return texts.map((text) => text.trim()).filter((text) => PLAYOFF_STATUS.test(text));
}

test("teams say where each one stands in the playoffs", async ({ page }) => {
  await reseed(page, "playoffs");
  const assertNoErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 360, height: 812 });
  await page.goto("/teams");

  // Ten teams in two groups of five: eight make the crossover bracket.
  const statuses = await playoffStatusLines(page);
  expect(statuses).toHaveLength(10);
  // Alive first (the grand finalist and both teams in the open semifinal),
  // then the semifinal loser, then the four quarterfinal losers, then the
  // two teams the group stage left out.
  expect(statuses[0]).toBe("Through to the grand final");
  expect(statuses.slice(1, 3).every((text) => /^Semifinal vs /.test(text))).toBe(true);
  expect(statuses[3]).toMatch(/^Out in the semifinal \(lost 0–2 to .+\)$/);
  for (const text of statuses.slice(4, 8)) {
    expect(text).toMatch(/^Out in the quarterfinal \(lost 1–2 to .+\)$/);
  }
  expect(statuses.slice(8)).toEqual(["Missed the playoffs", "Missed the playoffs"]);
  const rosters = page.getByRole("region", { name: "Team rosters" });
  // Each card's summary line leads with its seed ("Seed 2 · Regular season
  // 5W 0D 2L · 15 pts").
  // Seeds are named by group and place, like the bracket's.
  await expect(rosters.getByText(/^Seed [AB][1-4]$/)).toHaveCount(8);
  await expectNoHorizontalOverflow(page, "/teams playoffs");

  // The last quarterfinal loser's card (ahead of the two teams the groups
  // left out); its page says so and shows its seed (the lower seeds lose:
  // A3, A4, B3 or B4).
  await rosters
    .locator("p", { hasText: /^Out in the quarterfinal \(lost 1–2 to / })
    .last()
    .locator("xpath=ancestor::*[.//a[starts-with(@href, '/teams/')]][1]")
    .locator('a[href^="/teams/"]')
    .first()
    .click();
  await expect(page).toHaveURL(/\/teams\/[^/]+$/);
  await expect(
    page.locator("#main p", { hasText: /^Out in the quarterfinal \(lost 1–2 to / }),
  ).toBeVisible();
  await expect(page.getByText(/^Seed [AB][34]$/)).toBeVisible();
  // Its quarterfinal opponent came from the other group, so they never met
  // in the group stage: no rematch, no Head-to-head card.
  await expect(page.locator("#team-rivals")).toHaveCount(0);
  await expectNoHorizontalOverflow(page, "/teams/[id] eliminated");
  assertNoErrors();
});

test("complete-season public pages agree on the champion and recap", async ({
  page,
}) => {
  await reseed(page, "complete");
  const assertNoErrors = trackPageErrors(page);
  await page.goto("/");

  const champion = await championName(page);
  await expect(
    page
      .getByRole("navigation", { name: "Primary" })
      .first()
      .getByRole("link", { name: "Schedule", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Won the grand final")).toBeVisible();
  await expect(
    page.getByRole("img", { name: "Champion crowned" }),
  ).toBeVisible();
  // One champion block (the card; the hero names no team) and one way to
  // the season's page, from the hero.
  const main = page.locator("#main");
  const hero = main
    .locator("section")
    .filter({ has: page.getByRole("heading", { level: 1 }) });
  await expect(hero).toContainText("That's a wrap");
  await expect(hero).not.toContainText(champion);
  await expect(
    main.getByRole("link", { name: "Relive the season", exact: true }),
  ).toHaveAttribute("href", /^\/seasons\/[^/?#]+$/);
  await expect(main.getByRole("link", { name: /Season recap/ })).toHaveCount(0);

  await page.goto("/schedule");
  await expect(
    page.getByText("Season 9 (fixture) Champion", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText(champion, { exact: true }).first()).toBeVisible();
  await expect(
    page.getByRole("img", { name: "Champion crowned" }),
  ).toBeVisible();

  // The recap lives on the season's own page; /recap redirects there.
  await page.goto("/recap");
  await expect(page).toHaveURL(/\/seasons\/[^/?#]+$/);
  const seasonPage = new URL(page.url()).pathname;
  await expect(
    page.getByRole("heading", {
      name: "Season 9 (fixture)",
      exact: true,
      level: 1,
    }),
  ).toBeVisible();
  await expect(
    page.getByText("Season 9 (fixture) Champion", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText(champion, { exact: true }).first()).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Season awards" }),
  ).toBeVisible();
  await expect(
    page.getByText("Completed series", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Imported games", { exact: true })).toBeVisible();
  // Ten teams in two groups of five: 20 group matches and 7 playoff series.
  await expectStatValue(page, "Completed series", 27);
  await expectStatValue(page, "Imported games", 58);

  // A finished season's boards point at that page too.
  await page.goto("/leaders");
  await expect(
    page.locator("#main").getByRole("link", {
      name: "Season recap",
      exact: true,
    }),
  ).toHaveAttribute("href", seasonPage);

  await page.goto("/fantasy");
  await expect(
    page.getByRole("heading", { name: "Fantasy", exact: true }),
  ).toBeVisible();
  // A signed-out visitor gets the final standings, with no lineup section.
  await expect(
    page.getByText(/Season complete: these are the final standings/),
  ).toBeVisible();
  await expect(
    page.getByText(/season complete — these are the final fives/i),
  ).toHaveCount(0);
  await expect(page.getByText("Fantasy opens after the draft")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: /save fantasy|update fantasy/i }),
  ).toHaveCount(0);

  await page.goto("/pickem");
  await expect(
    page.getByRole("heading", { name: "Pick'em", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Pick'em closed", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("heading", { name: /Upcoming matches/ }),
  ).toHaveCount(0);
  // The archive's Upsets filter is still available. Only pick submissions close.
  await expect(page.locator("form button[aria-pressed]")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Upsets/ })).toBeVisible();

  await page.setViewportSize({ width: 360, height: 812 });
  await page.goto(
    "/api/auth/dev?name=Side%20Game%20Viewer&steamId=76561190000992001&redirect=/fantasy",
  );
  await expect(
    page.getByRole("heading", { name: "Fantasy standings" }),
  ).toBeVisible();
  await expect(
    page.locator("#main").getByRole("link", {
      name: "Side Game Viewer",
      exact: true,
    }),
  ).toBeVisible();
  // The manager still gets their own five, below the standings.
  await expect(
    page.getByText(/season complete — these are the final fives/i),
  ).toBeVisible();
  const finalFive = page.getByText("View fantasy five", { exact: true });
  await expect(finalFive).toBeVisible();
  await finalFive.click();
  await expectNoHorizontalOverflow(page, "/fantasy completed side game");

  await page.goto("/pickem");
  await expect(
    page.getByRole("heading", { name: "Oracle board" }),
  ).toBeVisible();
  await expect(
    page.locator("#main").getByRole("link", {
      name: "Side Game Viewer",
      exact: true,
    }),
  ).toBeVisible();
  // One "Your picks" list: the graded call and the void one, each marked.
  const yourPicks = page.locator("section").filter({
    has: page.getByRole("heading", { name: /^Your picks/ }),
  });
  await expect(
    yourPicks.getByRole("img", { name: "Correct pick" }),
  ).toBeVisible();
  await expect(yourPicks.getByRole("img", { name: "Void pick" })).toBeVisible();
  await expect(
    page.getByRole("heading", { name: /Your (graded|void|locked) picks/ }),
  ).toHaveCount(0);
  await expectNoHorizontalOverflow(page, "/pickem completed side game");

  // The finished match itself tells the picker how the call went. The
  // seeded viewer is the only one who picked it, and picked the winner.
  await yourPicks
    .getByRole("img", { name: "Correct pick" })
    .locator("xpath=..")
    .getByRole("link")
    .first()
    .click();
  await expect(page).toHaveURL(/\/matches\//);
  await expect(page.getByText(/Your pick:/)).toContainText(
    "(1 of 1 called it)",
  );

  assertNoErrors();
});

test("complete champion and recap remain usable at 360px", async ({ page }) => {
  await reseed(page, "complete");
  const assertNoErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 360, height: 812 });

  // "/recap" lands on the season page, awards included.
  for (const path of ["/", "/schedule", "/recap"] as const) {
    await page.goto(path);
    await expect(
      page.getByText("Season 9 (fixture) Champion", { exact: true }),
    ).toBeVisible();
    if (path === "/recap") {
      await expect(
        page.getByRole("region", { name: "Season awards" }),
      ).toBeVisible();
    }
    await expectNoHorizontalOverflow(page, `${path} completed postseason`);
  }

  // Teams lead with the champion and the runner-up.
  await page.goto("/teams");
  const statuses = await playoffStatusLines(page);
  expect(statuses[0]).toBe("Champion");
  expect(statuses[1]).toMatch(/^Runner-up \(lost the grand final .+\)$/);
  await expectNoHorizontalOverflow(page, "/teams completed postseason");

  assertNoErrors();
});

/**
 * Moves the open playoff series' kickoff `minutes` from now, so the
 * watch-link test can stand before and inside the "Live now" window without
 * waiting for a real clock; returns its id. Done here rather than in a helper
 * script beside the specs: the release classifier reads a new non-spec file in
 * this folder as an unknown path, which would make the release a maintenance
 * one.
 */
async function moveOpenKickoff(minutes: number): Promise<string> {
  const db = new PrismaClient({
    datasources: { db: { url: POSTSEASON_DB_URL } },
  });
  try {
    const match = await db.match.findFirstOrThrow({
      where: {
        season: { isActive: true },
        phase: { in: ["PLAYOFF", "FINAL"] },
        status: { not: "COMPLETED" },
      },
      orderBy: [{ bracketSlot: "asc" }, { id: "asc" }],
      select: { id: true },
    });
    await db.match.update({
      where: { id: match.id },
      data: { scheduledAt: new Date(Date.now() + minutes * 60_000) },
    });
    return match.id;
  } finally {
    await db.$disconnect();
  }
}

test("after the final, Home says what's next and the champion's page shows the title", async ({
  page,
}) => {
  await reseed(page, "complete");
  const assertNoErrors = trackPageErrors(page);
  await page.goto("/");
  const main = page.locator("#main");
  const hero = main
    .locator("section")
    .filter({ has: page.getByRole("heading", { level: 1 }) });
  // Until an admin sets a date: "coming soon", and where it will be
  // announced (the league Discord, or League news without an invite).
  await expect(hero).toContainText("Next season: coming soon");
  await expect(
    hero.getByRole("link", { name: /^(Join our Discord|League news)$/ }),
  ).toBeVisible();

  // The champion banner: the final's score, the regular season and the
  // winning five, captain first.
  const champion = await championName(page);
  const banner = page
    .getByText("Season 9 (fixture) Champion", { exact: true })
    .locator("..");
  await expect(banner).toContainText(/Won the grand final \d–\d over \S/);
  await expect(banner).toContainText(/regular season · \d+ pts?/);
  const chips = banner.locator('a[href^="/players/"]');
  await expect(chips).toHaveCount(5);
  await expect(chips.first()).toContainText("Captain");

  // The champion's own page carries the season and the final.
  await banner.getByRole("link", { name: champion, exact: true }).click();
  await expect(page).toHaveURL(/\/teams\/[^/?#]+$/);
  await expect(
    page.getByText("Season 9 (fixture) Champion", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(/^Won the grand final \d–\d over \S/),
  ).toBeVisible();

  // An admin sets the next season's signup date on the handoff card.
  await page.goto(
    "/api/auth/dev?name=Handoff%20Admin&steamId=76561190000993001&admin=1&redirect=/admin/season",
  );
  const when = new Date(Date.now() + 21 * 24 * 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  await page
    .getByLabel("Signups open", { exact: true })
    .fill(
      `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())}T18:00`,
    );
  await page.getByRole("button", { name: "Set date" }).click();
  await expect(
    page.getByText(/^Home now says the next season's signups open /),
  ).toBeVisible();

  await page.goto("/");
  await expect(hero).toContainText("Next season: signups open");
  await expect(hero.getByRole("timer")).toHaveAccessibleName(
    /^Signups open in \d+d/,
  );
  await page.setViewportSize({ width: 360, height: 812 });
  await expectNoHorizontalOverflow(page, "/ complete with the next date");

  // Clearing it puts "coming soon" back.
  await page.goto("/admin/season");
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Clear date" }).click();
  await expect(
    page.getByText("Next season's date cleared: Home says coming soon"),
  ).toBeVisible();
  await page.goto("/");
  await expect(hero).toContainText("Next season: coming soon");
  assertNoErrors();
});

test("playoff matches link the league stream an admin sets", async ({
  page,
}) => {
  await reseed(page, "playoffs");
  const assertNoErrors = trackPageErrors(page);
  let matchId = await moveOpenKickoff(90);
  await expireFixtureCache(page);

  // No stream set: nothing links to one.
  await page.goto(`/matches/${matchId}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeAttached();
  await expect(
    page.getByRole("link", { name: /Streamed on|Live now/ }),
  ).toHaveCount(0);

  await page.goto(
    "/api/auth/dev?name=Stream%20Admin&steamId=76561190000994001&admin=1&redirect=/admin/discord",
  );
  await page.locator("#adm-stream summary").click();
  await page.getByLabel("Stream link").fill("https://www.twitch.tv/ggd2l");
  await page.getByRole("button", { name: "Save stream link" }).click();
  await expect(
    page.getByText(
      "Stream link saved: playoff and final matches now link to https://www.twitch.tv/ggd2l",
    ),
  ).toBeVisible();

  // Before the window: where it will be streamed, on all three surfaces.
  await page.goto(`/matches/${matchId}`);
  const soon = page.getByRole("link", { name: /^Streamed on Twitch/ });
  await expect(soon).toHaveAttribute("href", "https://www.twitch.tv/ggd2l");
  await expect(soon).toHaveAttribute("target", "_blank");
  await expect(soon).toHaveAttribute("rel", "noreferrer");
  await page.goto("/");
  await expect(
    page.locator("#main").getByRole("link", { name: /^Streamed on Twitch/ }),
  ).toBeVisible();
  await page.goto("/schedule");
  await expect(
    page.locator("#main").getByRole("link", { name: /^On Twitch\b/ }),
  ).toBeVisible();

  // Inside the window: "Live now", and a player that loads Twitch's only
  // when pressed. A stand-in answers for Twitch: the test needs the request,
  // not the stream.
  const twitch: string[] = [];
  await page.route("https://player.twitch.tv/**", (route) => {
    twitch.push(route.request().url());
    return route.fulfill({
      contentType: "text/html",
      body: "<!doctype html><title>Twitch player</title>",
    });
  });
  matchId = await moveOpenKickoff(-5);
  await expireFixtureCache(page);
  await page.goto(`/matches/${matchId}`);
  await expect(
    page.getByRole("link", { name: /^Live now · Watch on Twitch/ }),
  ).toBeVisible();
  const play = page.getByRole("button", { name: "Play the stream here" });
  await expect(play).toBeVisible();
  await expect(page.locator("iframe")).toHaveCount(0);
  expect(twitch).toEqual([]);
  await play.click();
  const player = page.locator('iframe[title^="Twitch stream: "]');
  await expect(player).toHaveAttribute(
    "src",
    /^https:\/\/player\.twitch\.tv\/\?channel=ggd2l&parent=[^&]+&autoplay=true$/,
  );
  await expect(play).toHaveCount(0);
  await expect.poll(() => twitch.length).toBe(1);
  await page.setViewportSize({ width: 360, height: 812 });
  await expect(page.locator("iframe")).toHaveCount(0);
  await expect(page.getByRole("link", { name: /^Live now · Watch on Twitch/ })).toBeVisible();
  await expectNoHorizontalOverflow(page, "/matches/[id] live stream link");
  await page.goto("/");
  await expect(
    page.locator("#main").getByRole("link", { name: /^Live now · Watch on Twitch/ }),
  ).toBeVisible();
  // The league link stays available on phones. Twitch requires 400px for
  // the in-page player, which remains click-to-play at wider sizes.
  await expect(
    page.locator("#main").getByRole("button", { name: "Play the stream here" }),
  ).toHaveCount(0);
  await expect(page.locator("iframe")).toHaveCount(0);
  await expectNoHorizontalOverflow(page, "/ live stream link");
  await page.setViewportSize({ width: 1280, height: 900 });
  await expect(
    page.locator("#main").getByRole("button", { name: "Play the stream here" }),
  ).toBeVisible();
  await expect(page.locator("iframe")).toHaveCount(0);
  await page.setViewportSize({ width: 360, height: 812 });
  await page.goto("/schedule");
  await expect(
    page.locator("#main").getByRole("link", { name: /^Watch live\b/ }),
  ).toBeVisible();
  await expectNoHorizontalOverflow(page, "/schedule live stream link");

  // Removing the link takes it off every match.
  await page.goto("/admin/discord");
  await page.locator("#adm-stream summary").click();
  await page.getByRole("button", { name: "Remove stream link" }).click();
  await expect(
    page.getByText("Stream link removed: matches show no watch links"),
  ).toBeVisible();
  await page.goto(`/matches/${matchId}`);
  await expect(page.getByRole("heading", { level: 1 })).toBeAttached();
  await expect(
    page.getByRole("link", { name: /Streamed on|Live now/ }),
  ).toHaveCount(0);
  assertNoErrors();
});

test("admin can enter a real offseason, browse it, and open the next season", async ({
  page,
}) => {
  await reseed(page, "complete");
  const assertNoErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 360, height: 812 });
  await page.goto(
    "/api/auth/dev?name=Handoff%20Admin&steamId=76561190000993001&admin=1&redirect=/admin/season",
  );

  // Once the champion is crowned, the handoff on Season is open: one form
  // to open the next season, prefilled and stating what carries over.
  await expect(
    page.getByRole("heading", { name: "Season handoff", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Open Season 10 signups" }),
  ).toBeVisible();
  await expect(page.getByLabel("New season name")).toHaveValue("Season 10");
  await expect(
    page.getByText(/Carried over from Season 9 \(fixture\)/),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Open signups" })).toBeVisible();
  // Archiving without opening the next season is folded away, for
  // reactivating an older season.
  await expect(
    page.getByRole("button", { name: "Archive and enter offseason" }),
  ).toBeHidden();
  await page.getByText("Archive without opening the next season").click();
  page.once("dialog", (dialog) => dialog.accept());
  await page
    .getByRole("button", { name: "Archive and enter offseason" })
    .click();
  await expect(page.getByText(/league is in the offseason/i)).toBeVisible();

  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "League offseason" }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Review Season 9 (fixture)" }),
  ).toBeVisible();
  // The title stays on the front page until another season crowns someone.
  const defending = page
    .locator("#main")
    .getByRole("link", { name: /\(Season 9 \(fixture\)\)$/ });
  await expect(
    page.getByText("Defending champions:", { exact: true }),
  ).toBeVisible();
  await expect(defending).toHaveAttribute("href", /^\/seasons\//);
  await expectNoHorizontalOverflow(page, "/ offseason home");

  await page.goto("/how-it-works");
  // Between seasons the page's one button is the league Discord (League
  // news where the region has no invite), never a signup.
  await expect(
    page.locator("#main").getByRole("link", { name: "Sign up as a standin" }),
  ).toHaveCount(0);
  await expect(
    page.locator("#main").getByRole("link", {
      name: /^(Join our Discord|League news)$/,
    }),
  ).toBeVisible();
  await expectNoHorizontalOverflow(page, "/how-it-works offseason");

  for (const [path, heading] of [
    ["/players", "Players"],
    ["/teams", "Teams"],
  ] as const) {
    await page.goto(path);
    await expect(
      page.getByRole("heading", { name: heading, exact: true }),
    ).toBeVisible();
    await expect(
      page.getByText("League offseason", { exact: true }),
    ).toBeVisible();
    // The footer lists Season history too; this is the page's own pointer.
    await expect(
      page.locator("#main").getByRole("link", { name: "Season history" }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page, `${path} offseason`);
  }

  // With no season running, the season pages open on the last season
  // instead of an empty "No active season" screen.
  for (const [path, heading] of [
    ["/leaders", "Leaders"],
    ["/pickem", "Pick'em"],
  ] as const) {
    await page.goto(path);
    await expect(
      page.getByRole("heading", { name: heading, level: 1 }),
    ).toBeVisible();
    await expect(
      page.getByText(/Season 9 \(fixture\) · archived/).first(),
    ).toBeVisible();
    await expect(page.getByText("No active season")).toHaveCount(0);
  }

  await page.goto("/seasons");
  await expect(page.getByText("Current", { exact: true })).toHaveCount(0);
  await expect(
    page.locator('a[href^="/seasons/"]', {
      hasText: "Season 9 (fixture)",
    }),
  ).toContainText("Complete");
  await expect(
    page.getByRole("button", { name: "↩ Reactivate for corrections" }),
  ).toBeEnabled();

  // In the offseason Overview points at Season, which opens the next one.
  await page.goto("/admin");
  await page.getByRole("link", { name: "Open a new season" }).click();
  await expect(page).toHaveURL(/\/admin\/season#adm-new-season$/);
  await expect(
    page.getByRole("heading", { name: "Open a new season" }),
  ).toBeVisible();
  await page.getByLabel("New season name").fill("Season 10 (audit)");
  page.once("dialog", (dialog) => dialog.accept());
  await page.getByRole("button", { name: "Open signups" }).click();
  await expect(page.getByText(/Created Season 10 \(audit\)/)).toBeVisible();
  await page.goto("/admin");
  await expect(
    page.getByRole("heading", { name: /Season 10 \(audit\) — phase control/ }),
  ).toBeVisible();

  await page.goto("/seasons");
  await expect(
    page.getByText("Reactivation is available from the offseason", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "↩ Enter offseason to reactivate" }),
  ).toBeDisabled();
  await expectNoHorizontalOverflow(page, "/seasons active reactivation lock");

  await page.goto("/");
  await expect(
    page.getByRole("heading", { name: "Season 10 (audit)" }),
  ).toBeVisible();
  await expect(
    page.locator("#main").getByText("Signups open", { exact: true }),
  ).toBeVisible();
  await expect(defending).toBeVisible();
  await expectNoHorizontalOverflow(page, "/ next-season signups");
  assertNoErrors();
});

test("a conflicting stored champion is never presented as the title holder", async ({
  page,
}) => {
  await reseed(page, "complete");
  await corruptChampion(page);
  const assertNoErrors = trackPageErrors(page);

  await page.goto("/");
  await expect(
    page.getByText("Champion needs review", { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("img", { name: "Champion crowned" })).toHaveCount(
    0,
  );
  await expect(
    page.getByRole("img", { name: "The trophy awaits" }),
  ).toBeVisible();

  await page.goto("/schedule");
  await expect(
    page.getByText("Champion state needs review", { exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("img", { name: "Champion crowned" })).toHaveCount(
    0,
  );

  await page.goto("/recap");
  await expect(page).toHaveURL(/\/seasons\//);
  await expect(
    page.getByText("Champion state needs review", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText("Season 9 (fixture) Champion", { exact: true }),
  ).toHaveCount(0);

  assertNoErrors();
});

test("a champion recap remains complete without imported Dota games", async ({
  page,
}) => {
  await reseed(page, "complete");
  await removeImportedGames(page);
  const assertNoErrors = trackPageErrors(page);

  await page.goto("/recap");
  await expect(page).toHaveURL(/\/seasons\//);
  await expect(
    page.getByText("Season 9 (fixture) Champion", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Playoff bracket" }),
  ).toBeVisible();
  await expect(
    page.getByText("Completed series", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Imported games", { exact: true })).toBeVisible();
  // Ten teams in two groups of five: 20 group matches and 7 playoff series.
  await expectStatValue(page, "Completed series", 27);
  await expectStatValue(page, "Imported games", 0);
  await expect(page.getByText("No imported game stats")).toBeVisible();
  await expect(
    page.getByText(/Player awards need imported Dota games/),
  ).toBeVisible();

  assertNoErrors();
});

test("an archived champion season keeps its bracket, standings, and recap", async ({
  page,
}) => {
  await reseed(page, "complete", true);
  const assertNoErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 360, height: 812 });
  await page.goto("/seasons");

  const currentCard = page.locator('a[href^="/seasons/"]', {
    hasText: "Season 10 (fixture)",
  });
  await expect(currentCard).toContainText("Current");
  const archivedLink = page.locator('a[href^="/seasons/"]', {
    hasText: "Season 9 (fixture)",
  });
  await expect(archivedLink).toContainText("Complete");
  const archivedSeasonId = (await archivedLink.getAttribute("href"))
    ?.split("/")
    .pop();
  expect(archivedSeasonId).toBeTruthy();
  const champion = (await archivedLink.locator("b").textContent())?.trim();
  expect(champion).toBeTruthy();

  await archivedLink.click();
  await expect(page.getByText("Archived season", { exact: true })).toBeVisible();
  await expect(
    page.getByText("Season 9 (fixture) Champion", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(champion!, { exact: true }).first(),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Final standings" }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: "Playoffs" })).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Playoff bracket" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Regular season results" }),
  ).toBeVisible();
  // The season's recap is part of its page now.
  await expect(
    page.getByRole("region", { name: "Season awards" }),
  ).toBeVisible();
  // Ten teams in two groups of five: 20 group matches and 7 playoff series.
  await expectStatValue(page, "Completed series", 27);
  await expect(
    page.locator("#main").getByRole("link", {
      name: "Season recap",
      exact: true,
    }),
  ).toHaveCount(0);
  // The season page uses Schedule's head-to-head grid, one per group in a
  // group season.
  for (const key of ["A", "B"]) {
    await expect(
      page.getByRole("table", { name: new RegExp(`^Group ${key} head-to-head results\\.`) }),
    ).toBeVisible();
  }
  await expectNoHorizontalOverflow(page, "/seasons/[id] archived postseason");

  for (const [path, heading] of [
    [`/leaders?season=${archivedSeasonId}`, "Leaders"],
    [`/meta?season=${archivedSeasonId}`, "Hero meta"],
  ] as const) {
    await page.goto(path);
    await expect(
      page.getByRole("heading", { name: heading, level: 1 }),
    ).toBeVisible();
    await expect(
      page.getByText(/Season 9 \(fixture\).*archived/).first(),
    ).toBeVisible();
    await expect(
      page.locator("#main").getByRole("link", {
        name: "Season recap",
        exact: true,
      }),
    ).toHaveAttribute("href", `/seasons/${archivedSeasonId}`);
    const statsNav = page.getByRole("navigation", { name: "Statistics" });
    await expect(
      statsNav.getByRole("link", { name: "Leaders" }),
    ).toHaveAttribute("href", `/leaders?season=${archivedSeasonId}`);
    await expect(
      statsNav.getByRole("link", { name: "Hero meta" }),
    ).toHaveAttribute("href", `/meta?season=${archivedSeasonId}`);
    await expectNoHorizontalOverflow(page, `${path} archived stats`);
  }

  // An old recap link (the champion post in Discord) lands on the same page.
  await page.goto(`/recap?season=${archivedSeasonId}`);
  await expect(page).toHaveURL(
    new RegExp(`/seasons/${archivedSeasonId}$`),
  );
  await expect(
    page.getByText("Season 9 (fixture) Champion", { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("region", { name: "Season awards" }),
  ).toBeVisible();

  await page.goto(
    "/api/auth/dev?name=Side%20Game%20Viewer&steamId=76561190000992001&redirect=/",
  );

  for (const [path, heading] of [
    [`/fantasy?season=${archivedSeasonId}`, "Fantasy"],
    [`/pickem?season=${archivedSeasonId}`, "Pick'em"],
  ] as const) {
    await page.goto(path);
    await expect(
      page.getByRole("heading", { name: heading, exact: true }),
    ).toBeVisible();
    await expect(page.getByText("Archived", { exact: true })).toBeVisible();
    await expect(page.locator("form button[aria-pressed]")).toHaveCount(0);
    await expect(
      page.locator("#main").getByRole("link", {
        name: "Side Game Viewer",
        exact: true,
      }),
    ).toBeVisible();
    await expectNoHorizontalOverflow(page, `${path} archived side game`);
  }

  await page.goto(`/pickem?season=${archivedSeasonId}`);
  const archivedPicks = page.locator("section").filter({
    has: page.getByRole("heading", { name: /^Your picks/ }),
  });
  await expect(
    archivedPicks.getByRole("img", { name: "Correct pick" }),
  ).toBeVisible();
  await expect(
    archivedPicks.getByRole("img", { name: "Void pick" }),
  ).toBeVisible();

  assertNoErrors();
});

// A title stays with the players who won it: a badge beside their name, and
// a season card on the season they won it in, once the final is won and
// still after the next season opens (when the card falls back to their
// latest season, since they haven't joined the new one).
for (const archived of [false, true]) {
  test(`a champion's profile wears the title ${archived ? "after the season is archived" : "once the final is won"}`, async ({
    page,
  }) => {
    // The picture compiles its route on first hit in the dev server.
    test.setTimeout(90_000);
    await reseed(page, "complete", archived);
    const assertNoErrors = trackPageErrors(page);
    const db = new PrismaClient({
      datasources: { db: { url: POSTSEASON_DB_URL } },
    });
    try {
      const season = await db.season.findFirstOrThrow({
        where: { name: "Season 9 (fixture)", championTeamId: { not: null } },
      });
      // A drafted player on the champion team: no armband in the name row,
      // so the title badge is the row's only badge.
      const member = await db.teamMember.findFirstOrThrow({
        where: {
          seasonId: season.id,
          teamId: season.championTeamId!,
          isCaptain: false,
        },
        orderBy: { userId: "asc" },
        include: { user: true, team: true },
      });
      const profile = `/players/${member.userId}`;
      await page.setViewportSize({ width: 360, height: 812 });
      await page.goto(profile);
      const name = page.locator("#main h1").first();
      await expect(name).toHaveText(member.user.name);
      await expect(
        name.locator("..").getByText("Season 9 (fixture) champion"),
      ).toBeVisible();

      const card = page.getByTestId("player-season-card");
      await expect(card).toBeVisible();
      await expect(card).toContainText("Season 9 (fixture)");
      await expect(
        card.locator(`a[href="/teams/${member.teamId}"]`),
      ).toContainText(member.team.name);
      // The title is said once, beside the name; the card doesn't repeat it.
      await expect(card).not.toContainText(/champion/i);
      if (archived) {
        // Season 10 is open but theirs is still the season they won.
        await expect(card).not.toContainText("Season 10");
      }
      await expectNoHorizontalOverflow(
        page,
        `/players/[id] champion${archived ? ", archived" : ""}`,
      );

      // Their link's picture is drawn for them, not the league's fallback
      // (a 307 to the league's image, which maxRedirects: 0 won't follow).
      const picture = await page.request.get(`${profile}/opengraph-image`, {
        maxRedirects: 0,
      });
      expect(picture.status()).toBe(200);
      expect(picture.headers()["content-type"]).toBe("image/png");
    } finally {
      await db.$disconnect();
    }
    assertNoErrors();
  });
}
