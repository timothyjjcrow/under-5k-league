import { test, expect } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { MID_DB_URL } from "../playwright.midseason.config";
import { expectNoHorizontalOverflow, trackPageErrors, untilHydrated } from "./helpers";

// All scenarios use the disposable mid-season fixture.
const db = new PrismaClient({ datasources: { db: { url: MID_DB_URL } } });
test.afterAll(async () => {
  await db.$disconnect();
});

const LOGISTICS = {
  homeCaptain: "76561190000991001",
  awayCaptain: "76561190000991002",
  player: "76561190000991003",
};

async function login(
  page: import("@playwright/test").Page,
  name: string,
  steamId: string,
  redirect = "/schedule",
) {
  await page.goto(
    `/api/auth/dev?name=${encodeURIComponent(name)}&steamId=${steamId}&redirect=${encodeURIComponent(redirect)}`,
  );
}

// Count distinct series. Each match card can have separate links to a
// planned cast and a verified stream, both on the same match page.
function fixtureCount(fixtures: import("@playwright/test").Locator) {
  return fixtures.locator('a[href^="/matches/"]').evaluateAll(
    (links) => new Set(links.map((link) => (link as HTMLAnchorElement).pathname)).size,
  );
}

// /schedule mid-season: week list with collapse/filter behavior, the LIVE
// score chip, the playoff-race cards, the season grid, and the calendar menu.

test("schedule renders weeks, cards, the LIVE chip, and the calendar menu", async ({
  page,
}) => {
  const assertNoErrors = trackPageErrors(page);
  await page.goto("/schedule");

  await expect(page.getByText("Week 1").first()).toBeVisible();
  await expect(
    page.getByRole("img", { name: /Live — series at 1–0/ }).first(),
  ).toBeVisible();
  // The playoff race and the head-to-head grid are tabs of the standings.
  const raceTab = page.getByRole("tab", { name: "Playoff race", exact: true });
  await untilHydrated(page, raceTab);
  await raceTab.click();
  await expect(page.getByText("Playoff picture")).toBeVisible();
  // The fixture list already shows each team's remaining games.
  await expect(
    page.getByText("Remaining opponents", { exact: true }),
  ).toHaveCount(0);
  await page.getByRole("tab", { name: "Head-to-head", exact: true }).click();
  await expect(
    page.getByRole("table", { name: /^Head-to-head results\./ }),
  ).toBeVisible();
  await expect(page.getByText("Playoff picture")).toBeHidden();
  // One "Add to calendar" control: Apple/Outlook subscribe, Google Calendar
  // and a download, all for the whole league when no team is picked.
  const addToCalendar = page.getByRole("button", {
    name: "Add to calendar",
    exact: true,
  });
  await addToCalendar.click();
  await expect(
    page.getByRole("link", { name: "Apple Calendar or Outlook", exact: true }),
  ).toHaveAttribute("href", /^webcal:\/\/[^/]+\/api\/calendar$/);
  await expect(
    page.getByRole("link", { name: /^Google Calendar/ }),
  ).toHaveAttribute(
    "href",
    /^https:\/\/calendar\.google\.com\/calendar\/render\?cid=webcal%3A%2F%2F/,
  );
  const download = page.getByRole("link", {
    name: "Download .ics file",
    exact: true,
  });
  await expect(download).toHaveAttribute("href", "/api/calendar");
  await expectNoHorizontalOverflow(page, "/schedule calendar menu");
  await page.keyboard.press("Escape");
  await expect(download).toHaveCount(0);
  await expect(addToCalendar).toBeFocused();

  // Picking a team in the fixture filter offers that team's feed, with the
  // whole league one tap away.
  await page
    .getByRole("combobox", { name: "Show matches for" })
    .selectOption({ index: 1 });
  await addToCalendar.click();
  await expect(download).toHaveAttribute("href", /^\/api\/calendar\?team=/);
  await page.getByRole("button", { name: "Whole league", exact: true }).click();
  await expect(download).toHaveAttribute("href", "/api/calendar");
  await page.keyboard.press("Escape");

  // The entire menu, including its subscription note, must fit between
  // the sticky header and the phone dock even on short screens.
  const dock = page.getByRole("navigation", { name: "Quick navigation" });
  const panel = page.getByRole("list", { name: "Calendar apps" }).locator("..");
  for (const width of [320, 390, 560]) {
    await page.setViewportSize({ width, height: width === 320 ? 568 : 844 });
    await addToCalendar.click();
    await expect(download).toBeVisible();
    await expect.poll(async () => {
      const box = await panel.boundingBox();
      const nav = await dock.boundingBox();
      return !!box && !!nav && box.y >= 64 && box.y + box.height <= nav.y;
    }).toBe(true);
    await expectNoHorizontalOverflow(page, `/schedule calendar menu at ${width}px`);
    await page.keyboard.press("Escape");
    await expect(download).toHaveCount(0);
  }

  assertNoErrors();
});

test("a captain can find and finish a stalled series from the schedule", async ({ page }) => {
  const match = await db.match.findFirstOrThrow({
    where: { phase: "REGULAR", status: "LIVE" },
    include: { homeTeam: { include: { captain: true } } },
  });
  try {
    await db.match.update({
      where: { id: match.id },
      data: { scheduledAt: new Date(Date.now() - 14 * 86400_000) },
    });
    const captain = match.homeTeam.captain;
    await login(page, captain.name, captain.steamId);
    await expect(page.getByText(/Your .+ series against .+ is unfinished/)).toBeVisible();
    await expect(page.getByRole("link", { name: "Report result →", exact: true }).first())
      .toHaveAttribute("href", `/matches/${match.id}#match-report`);
    const overdue = page.locator("details").filter({ has: page.getByText("Overdue results", { exact: true }) });
    await untilHydrated(page, overdue.locator("summary"));
    await overdue.locator("summary").click();
    await expect(overdue).toHaveJSProperty("open", true);
    await expect(overdue.locator(`a[href="/matches/${match.id}"]`)).toBeVisible();
  } finally {
    await db.match.update({ where: { id: match.id }, data: { scheduledAt: match.scheduledAt } });
  }
});

test("player check-in and captain reschedule stay synchronized end to end", async ({
  page,
}) => {
  const assertNoErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 360, height: 812 });
  await login(page, "Schedule Player", LOGISTICS.player);

  const checkIn = page.getByRole("button", { name: "✓ I'm in" });
  await expect(checkIn).toBeVisible();
  // A click on the server HTML before hydration is lost, and the check
  // below then waits for a toast that never comes.
  await untilHydrated(page, checkIn);
  const matchHref = await page
    .getByRole("link", { name: "details →" })
    .first()
    .getAttribute("href");
  expect(matchHref).toMatch(/^\/matches\//);

  await checkIn.click();
  await expect(
    page.getByText("You're confirmed for the match ✓"),
  ).toBeVisible();
  // Readiness stays intentionally off the one-line phone fixture row so team
  // names and the match link keep their room. At the desktop
  // breakpoint the same refreshed payload exposes the captain roll-up.
  await page.setViewportSize({ width: 1024, height: 812 });
  await expect(
    page.getByRole("img", { name: /1 of 5 confirmed/ }).first(),
  ).toBeVisible();
  await page.setViewportSize({ width: 360, height: 812 });
  // A duplicate submission updates the same unique RSVP; it never inflates
  // readiness to 2/5.
  await checkIn.click();
  await expect(
    page.locator('[role="img"][aria-label^="1 of 5 confirmed"]'),
  ).toHaveCount(1);
  // The banner counts the player's own side, on phones too; the names
  // behind that count are for captains, so a player sees none.
  await expect(page.getByText(/^1 of 5 in\b/)).toBeVisible();
  await expect(page.getByText("No reply", { exact: true })).toHaveCount(0);
  await expectNoHorizontalOverflow(page, "/schedule participant check-in");

  await login(page, "Schedule Home Captain", LOGISTICS.homeCaptain, matchHref!);
  // The captain is spoken to as the captain, and the Matchup card names who
  // hasn't answered yet.
  await expect(page.getByText(/^You're captaining /)).toBeVisible();
  await expect(
    page.locator("#match-matchup").getByText("no reply", { exact: true }).first(),
  ).toBeVisible();
  // Reschedule as a ready check: two times, one a quick pick and one typed
  // on the captain's own clock, plus a note.
  const picker = page.locator("#match-reschedule-picker");
  const propose = picker.locator("summary").filter({ hasText: "Propose new times" });
  await untilHydrated(page, propose);
  await propose.click();
  await expect(picker).toHaveJSProperty("open", true);
  const proposed = await page.evaluate(() => {
    const d = new Date(Date.now() + 2 * 24 * 3600_000);
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  });
  await page.locator('input[name="customTime"]').fill(proposed);
  await page.getByRole("button", { name: "+ Add time" }).click();
  const quickPick = page
    .getByRole("group", { name: /Quick picks/ })
    .getByRole("button")
    .first();
  await quickPick.click();
  await expect(quickPick).toHaveAttribute("aria-pressed", "true");
  await page.getByLabel(/^Note/).fill("Two of us have exams that night");
  await page.getByRole("button", { name: /^Send ready check/ }).click();
  await expect(
    page.getByText("Ready check sent — waiting on everyone else"),
  ).toBeVisible();
  await expectNoHorizontalOverflow(page, "/matches/[id] proposer ready check");

  // The player hears about it on Home and answers with one tap.
  await login(page, "Schedule Player", LOGISTICS.player, "/");
  const waiting = page.getByRole("region", { name: "Waiting on you" });
  // Both times are named, not only the first.
  await expect(waiting.getByRole("listitem").filter({ hasText: "New time proposed" }))
    .toContainText(/ or /);
  await waiting.getByRole("link", { name: /^Answer: New time proposed/ }).click();
  await expect(page).toHaveURL(/#match-reschedule$/);
  await expect(page.getByText("Two of us have exams that night")).toBeVisible();
  // The match-day check-in above it has an "I'm in" of its own.
  const imIn = page
    .locator("#match-reschedule")
    .getByRole("button", { name: "✓ I'm in" })
    .first();
  await imIn.click();
  await expect(imIn).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByText("Thanks — answer the rest too")).toBeVisible();
  await expectNoHorizontalOverflow(page, "/matches/[id] player ready check");

  // The other captain is pointed at it, and locks the first time in without
  // waiting for the rest of the lineup.
  await login(page, "Schedule Away Captain", LOGISTICS.awayCaptain, matchHref!);
  await page.getByRole("link", { name: /Answer the ready check/ }).click();
  page.once("dialog", (dialog) => dialog.accept());
  await page
    .getByRole("button", { name: "🔒 Accept & lock in" })
    .first()
    .click();
  await expect(
    page.getByText(/^Locked in — match moved for both teams\./),
  ).toBeVisible();
  await expect(page.getByText("Locked in!")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Reschedule" })).toBeVisible();
  await expectNoHorizontalOverflow(page, "/matches/[id] captain reschedule");

  // Each answer to the locked time is a check-in for the new kickoff: the
  // home side has its captain (the proposer's yes) and the player, the away
  // side the captain who locked it.
  await page.goto("/schedule");
  await page.setViewportSize({ width: 1024, height: 812 });
  await expect(
    page.getByRole("img", { name: /2 of 5 confirmed/ }).first(),
  ).toBeVisible();
  await expect(
    page.getByRole("img", { name: /1 of 5 confirmed/ }).first(),
  ).toBeVisible();
  assertNoErrors();
});

// Desktop leads with the standings at full width; the head-to-head grid is a
// tab of that card. In the old 30rem rail a group of six scrolled sideways
// inside a rail that scrolled down, beside the page's own scroll bar.
test("desktop leads with the standings, and the head-to-head grid fits without scrolling", async ({
  page,
}) => {
  const assertNoErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto("/schedule");
  const standings = page.locator("#standings");
  const fixtures = page.locator("#fixtures");
  await expect(standings).toBeVisible();
  await expect(fixtures).toBeVisible();
  expect((await standings.boundingBox())!.y).toBeLessThan(
    (await fixtures.boundingBox())!.y,
  );
  // No box in the page scrolls on its own.
  expect(
    await page.evaluate(() =>
      [...document.querySelectorAll("main *")].some((node) => {
        const style = getComputedStyle(node);
        return (
          /auto|scroll/.test(style.overflowY) &&
          node.scrollHeight > node.clientHeight + 1
        );
      }),
    ),
  ).toBe(false);
  const gridTab = page.getByRole("tab", { name: "Head-to-head", exact: true });
  await untilHydrated(page, gridTab);
  await gridTab.click();
  const grid = page.getByRole("table", { name: /^Head-to-head results\./ });
  await expect(grid).toBeVisible();
  expect(
    await grid.evaluate(
      (table) => table.scrollWidth <= table.parentElement!.clientWidth + 1,
    ),
  ).toBe(true);
  await expectNoHorizontalOverflow(page, "/schedule head-to-head tab");
  const matchups = page.getByRole("combobox", { name: "League matchups by team" });
  await matchups.selectOption({ index: 1 });
  await expect(grid).toBeHidden();
  await expect(page.getByText(/scores shown first/)).toBeVisible();
  const focused = page.getByRole("tabpanel", { name: "Head-to-head" });
  const firstMatchup = focused.locator('a[href^="/matches/"]').first();
  await expect(firstMatchup).toBeVisible();
  await page.setViewportSize({ width: 320, height: 800 });
  await expectNoHorizontalOverflow(page, "focused team matchups");
  // The last tab can spill out of the card even if it fits the viewport.
  const views = page.getByRole("tablist", { name: "Standings views" });
  expect(
    await views.evaluate(
      (list) =>
        list.scrollWidth <= list.clientWidth + 1 &&
        [...list.querySelectorAll("button")].every(
          (tab) => tab.scrollWidth <= tab.clientWidth + 1 && tab.clientHeight >= 40,
        ),
    ),
  ).toBe(true);
  const chosen = await matchups.inputValue();
  await expect(page).toHaveURL(/matchup=.+#head-to-head$/);
  const selectedUrl = page.url();
  await firstMatchup.click();
  await expect(page).toHaveURL(/\/matches\//);
  const back = page.locator("#main a[data-context-back]");
  const selected = new URL(selectedUrl);
  await expect(back).toHaveAttribute("href", selected.pathname + selected.search + selected.hash);
  await back.click();
  await expect(page).toHaveURL(selectedUrl);
  await expect(matchups).toHaveValue(chosen);
  await expect(firstMatchup).toBeFocused();
  await expect(firstMatchup).toBeInViewport();
  await page.getByRole("button", { name: "Show full grid" }).click();
  await expect(page).not.toHaveURL(/matchup=/);
  await expect(grid).toBeVisible();
  assertNoErrors();
});

test("fully-played past weeks start collapsed and expand on click", async ({
  page,
}) => {
  const assertNoErrors = trackPageErrors(page);
  await page.goto("/schedule");

  // Scope to #fixtures: the header's hamburger and the page title's "Add to
  // calendar" button also carry aria-expanded and would otherwise be .first().
  const collapsed = page
    .locator('#fixtures button[aria-expanded="false"]')
    .first();
  await expect(collapsed).toBeVisible();
  const weekName = (await collapsed.getAttribute("aria-label"))!;
  const week = page.getByRole("button", { name: weekName, exact: true });
  // A closed week still lists each series' score on one line, and every line
  // opens its match.
  const results = page.getByRole("list", { name: `${weekName} results` });
  const firstResult = results.getByRole("link").first();
  await expect(firstResult).toHaveAttribute("href", /^\/matches\//);
  await expect(firstResult).toHaveText(/\d–\d/);
  await week.click();
  await expect(week).toHaveAttribute("aria-expanded", "true");
  // Expanded, the week shows the full match cards instead.
  await expect(results).toHaveCount(0);

  assertNoErrors();
});

test("week links, results and live filters keep the selected team and browser history", async ({
  page,
}) => {
  const assertNoErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 320, height: 750 });
  await page.goto("/schedule?week=1&team=all#fixtures");
  const fixtures = page.locator("#fixtures");
  const filter = fixtures.getByRole("combobox", { name: "Filter by status" });
  const team = fixtures.getByRole("combobox", { name: "Show matches for" });
  await untilHydrated(page, filter);
  const shortcuts = fixtures.getByRole("group", { name: "Season by week" });
  const pressed = (name: RegExp) => expect(shortcuts.getByRole("button", { name }))
    .toHaveAttribute("aria-pressed", "true");
  await pressed(/^Show W1 /);
  await expect(filter).toHaveValue("all");
  await expect(fixtures.getByRole("button", { name: "Week 1" })).toHaveAttribute("aria-expanded", "true");
  await expect(fixtures.getByRole("article")).toHaveCount(3);
  await shortcuts.getByRole("button", { name: /^Show W2 / }).click();
  await pressed(/^Show W2 /);
  await expect(fixtures.getByRole("button", { name: "Week 2" })).toBeVisible();
  await shortcuts.getByRole("button", { name: /^Show W1 / }).click();
  await pressed(/^Show W1 /);

  await shortcuts.getByRole("button", { name: "View full season" }).click();
  await fixtures.getByRole("button", { name: "1 live now" }).click();
  await expect(filter).toHaveValue("live");
  await expect(fixtures.getByRole("article")).toHaveCount(1);
  await expect(fixtures.getByRole("img", { name: /Live — series at/ })).toBeVisible();
  await filter.selectOption("results");
  await team.selectOption({ label: "Dire Straits" });
  await expect(fixtures.getByRole("list", { name: /^Week \d+ results$/ })).toHaveCount(4);
  await expect(page).toHaveURL(/week=results/);
  await page.reload();
  await expect(filter).toHaveValue("results");
  await expect(team.locator("option:checked")).toHaveText("Dire Straits");
  await expectNoHorizontalOverflow(page, "schedule with a team and results filter");

  await filter.selectOption("all");
  await expect(page).not.toHaveURL(/week=/);
  await page.goBack();
  await expect(filter).toHaveValue("results");
  await expect(team.locator("option:checked")).toHaveText("Dire Straits");
  assertNoErrors();
});

test("the team filter narrows the week rows and the All teams option restores them", async ({
  page,
}) => {
  const assertNoErrors = trackPageErrors(page);
  await page.goto("/schedule");

  // count() doesn't auto-wait — anchor on rendered content first so the
  // streamed page is actually there before counting.
  await expect(page.getByText("Week 1").first()).toBeVisible();
  // Chrome's accessible name puts a space before the card link's sr-only
  // ": Home vs Away" suffix, so the name reads "Match page : …".
  const fixtures = page.locator("#fixtures");
  await expect(
    fixtures.getByRole("link", { name: /^Match page ?: / }).first(),
  ).toBeVisible();
  const seriesShown = () => fixtureCount(fixtures);
  const allSeries = await seriesShown();
  expect(allSeries).toBeGreaterThan(5);

  // The labeled selector exposes every team without sideways scrolling.
  const team = page.getByRole("combobox", { name: "Show matches for" });
  await team.selectOption({ index: 1 });
  // The fixture's 6-team single round robin gives every team one series a
  // week: 5 series. Finished earlier weeks stay closed as one-line results
  // under the filter instead of expanding the whole season.
  await expect.poll(seriesShown).toBe(5);
  await expect(
    fixtures.getByRole("list", { name: /^Week \d+ results$/ }),
  ).not.toHaveCount(0);
  // The dropdown's own "All teams" option is the one way back.
  await expect(page.getByRole("button", { name: "All teams" })).toHaveCount(0);
  await team.selectOption({ label: "All teams" });
  await expect.poll(seriesShown).toBe(allSeries);

  assertNoErrors();
});

test("a rostered player lands on the whole league with their series first, and My team narrows it", async ({
  page,
}) => {
  const assertNoErrors = trackPageErrors(page);
  // A scheduled series in the earliest unfinished week, and a player on it.
  const match = await db.match.findFirstOrThrow({
    where: { phase: "REGULAR", status: "SCHEDULED" },
    orderBy: [{ week: "asc" }, { id: "asc" }],
    include: { homeTeam: true },
  });
  const member = await db.teamMember.findFirstOrThrow({
    where: { teamId: match.homeTeamId, isCaptain: false },
    orderBy: { id: "asc" },
    include: { user: true },
  });
  await login(page, member.user.name, member.user.steamId);
  const fixtures = page.locator("#fixtures");
  await expect(page.getByText("Week 1").first()).toBeVisible();

  // The filter starts on the league, with the player's team named first.
  const team = page.getByRole("combobox", { name: "Show matches for" });
  await expect(team).toHaveValue("all");
  await expect(team.locator("option").nth(1)).toHaveText(
    `My team · ${match.homeTeam.name}`,
  );
  const seriesShown = () => fixtureCount(fixtures);
  const allSeries = await seriesShown();
  expect(allSeries).toBeGreaterThan(5);

  // Their series leads its week's cards and is the only one marked.
  const week = fixtures
    .locator("div")
    .filter({
      has: page.getByRole("button", { name: `Week ${match.week}`, exact: true }),
    })
    .last();
  const cards = week.getByRole("article");
  await expect(cards.first()).toContainText("Your match");
  await expect(
    cards.first().getByRole("link", { name: /^Match page ?: / }),
  ).toHaveAttribute("href", `/matches/${match.id}`);
  await expect(cards.filter({ hasText: "Your match" })).toHaveCount(1);
  // An ordinary upcoming card has no status label or "Match page" text.
  const upcoming = fixtures.getByRole("article", { name: / · Upcoming$/ });
  await expect(upcoming.first()).toBeVisible();
  await expect(upcoming.first()).not.toContainText(/upcoming/i);

  // "My team" narrows the list to one series a week; "All teams" restores it.
  await untilHydrated(page, team);
  await team.selectOption({ label: `My team · ${match.homeTeam.name}` });
  await expect(page).toHaveURL(new RegExp(`team=${match.homeTeamId}`));
  await expect.poll(seriesShown).toBe(5);
  await team.selectOption({ label: "All teams" });
  await expect.poll(seriesShown).toBe(allSeries);

  // The race tab sorts the teams into its lists, the player's own marked.
  await page.getByRole("tab", { name: "Playoff race", exact: true }).click();
  const race = page.getByTestId("playoff-race-groups");
  await expect(race).toBeVisible();
  await expect(
    race.getByRole("listitem").filter({ hasText: "Your team" }),
  ).toHaveCount(1);
  await expect(
    race.getByRole("listitem").filter({ hasText: "Your team" }),
  ).toContainText(match.homeTeam.name);

  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoHorizontalOverflow(page, "/schedule signed-in player");
  assertNoErrors();
});

test("shared standings links land on the selected panel on a phone", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const current = page.getByRole("navigation", { name: "Schedule sections" })
    .locator('a[aria-current="location"]');
  for (const [fragment, name] of [
    ["playoff-analysis", "Playoff race"],
    ["standings", "Table"],
  ]) {
    // Cold navigation, without an existing schedule or a saved scroll position.
    await page.goto("about:blank");
    await page.goto(`/schedule#${fragment}`);
    await expect(page.getByRole("tab", { name, exact: true })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await expect(page.getByRole("tabpanel", { name, exact: true })).toBeInViewport();
    await expect(current).toHaveText(name === "Table" ? "Standings" : name);
  }
  // Head-to-head is a tab of the card, not a second jump beside it.
  await expect(page.getByRole("navigation", { name: "Schedule sections" })
    .getByRole("link", { name: "Head-to-head" })).toHaveCount(0);
  await page.goto("about:blank");
  await page.goto("/schedule#head-to-head");
  await expect(page.getByRole("tabpanel", { name: "Head-to-head", exact: true })).toBeInViewport();
  await page.getByRole("tab", { name: "Playoff race", exact: true }).click();
  await expect(current).toHaveText("Playoff race");
});

test("the jump bar names the section on screen when scroll updates arrive together", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  // A busy page delivers several observer records in one callback. Hold them
  // while the page passes Fixtures, then let them all arrive at once.
  await page.addInitScript(() => {
    const state = window as unknown as { holdRecords: boolean; releaseRecords: () => void };
    const waiting: (() => void)[] = [];
    const Native = window.IntersectionObserver;
    window.IntersectionObserver = class extends Native {
      constructor(callback: IntersectionObserverCallback, options?: IntersectionObserverInit) {
        const held: IntersectionObserverEntry[] = [];
        super((entries, observer) => {
          held.push(...entries);
          const deliver = () => {
            const batch = held.splice(0);
            if (batch.length) callback(batch, observer);
          };
          if (state.holdRecords) waiting.push(deliver);
          else deliver();
        }, options);
      }
    };
    state.releaseRecords = () => {
      state.holdRecords = false;
      for (const deliver of waiting.splice(0)) deliver();
    };
  });
  await page.goto("/schedule");
  const bar = page.getByRole("navigation", { name: "Schedule sections" });
  await untilHydrated(page, bar);
  await page.evaluate(async () => {
    const state = window as unknown as { holdRecords: boolean; releaseRecords: () => void };
    const painted = () => new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(resolve, 50))));
    window.scrollTo(0, 0);
    await painted();
    state.holdRecords = true;
    for (const id of ["fixtures", "standings"]) {
      document.getElementById(id)!.scrollIntoView({ behavior: "instant", block: "start" });
      await painted();
    }
    state.releaseRecords();
  });
  await expect(page.getByRole("tabpanel", { name: "Table", exact: true })).toBeInViewport();
  await expect(bar.locator('a[aria-current="location"]')).toHaveText("Standings");
});

test("previewing another week keeps the full schedule filters and survives a match visit", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/schedule?week=results&slate=1");
  const strip = page.getByRole("region", { name: "Featured matches" });
  const next = strip.getByRole("button", { name: "Preview next week" });
  await untilHydrated(page, next);
  await expect(strip.getByRole("button", { name: "Preview previous week" })).toBeDisabled();
  await next.click();
  await expect(strip.getByText("Week 2", { exact: true })).toBeVisible();
  await expect(page.getByRole("combobox", { name: "Filter by status" })).toHaveValue("results");
  const link = strip.locator('a[href^="/matches/"]').first();
  await link.click();
  await page.locator("#main a[data-context-back]").click();
  await expect(page).toHaveURL(/week=results&slate=2$/);
  await expect(link).toBeFocused();
  await expect(link).toBeInViewport();
  await strip.getByRole("link", { name: /Week 2 fixtures/ }).click();
  await expect(page.getByRole("button", { name: /^Show W2 / })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#fixtures")).toBeInViewport();
});

test("returning to a filtered result keeps the row in view after the section loads", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 680 });
  await page.goto("/schedule?week=results#fixtures");
  const fixtures = page.locator("#fixtures");
  const team = fixtures.getByRole("combobox", { name: "Show matches for" });
  await untilHydrated(page, team);
  await team.selectOption({ label: "Dire Straits" });
  const link = fixtures.locator('a[href^="/matches/"]').last();
  await link.evaluate((a) => a.scrollIntoView({ block: "center" }));
  await link.click();
  await page.locator("#main a[data-context-back]").click();
  await expect(link).toBeFocused();
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
  await expect(link).toBeInViewport();
  await page.getByRole("navigation", { name: "Schedule sections" }).getByRole("link", { name: "Fixtures" }).click();
  await expect(team).toBeInViewport();
});
