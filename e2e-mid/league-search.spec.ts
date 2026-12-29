import { PrismaClient } from "@prisma/client";
import { expect, test, type Route } from "@playwright/test";
import { MID_DB_URL } from "../playwright.midseason.config";
import { expectNoHorizontalOverflow, onQuietNight, trackPageErrors, untilHydrated } from "./helpers";

const db = new PrismaClient({ datasources: { db: { url: MID_DB_URL } } });
test.afterAll(() => db.$disconnect());

test("search opens only on demand, works with a keyboard and navigates to public teams", async ({
  page,
}) => {
  const noErrors = trackPageErrors(page);
  const requests: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("/api/league-search"))
      requests.push(request.url());
  });
  await page.goto("/");
  await expect(
    page.getByRole("table", { name: "League standings" }),
  ).toBeVisible();
  expect(requests).toHaveLength(0);
  const open = page.getByRole("button", { name: "Search league" });
  await open.click();
  const dialog = page.getByRole("dialog", { name: "Search league" });
  const search = dialog.getByRole("searchbox");
  await expect(search).toBeFocused();
  await search.fill("mock draft");
  await expect(dialog.locator('a[href="/draft/practice"]')).toBeVisible();
  await search.fill("notifications");
  await expect(dialog.locator('a[href="/me/following"]')).toHaveCount(0);
  await search.fill("dire straits");
  const team = dialog.getByRole("link", { name: "Dire Straits Team" });
  await expect(team).toBeVisible();
  await search.press("ArrowDown");
  await expect(team).toBeFocused();
  await team.press("Escape");
  await expect(open).toBeFocused();

  await page.keyboard.press("/");
  await expect(dialog).toHaveCount(0);
  await page.keyboard.press("Meta+k");
  await expect(search).toBeFocused();
  await search.fill("dire straits");
  await expect(team).toBeVisible();
  await search.press("Enter");
  await expect(page).toHaveURL(/\/teams\/[^/]+$/);
  await expect(dialog).toHaveCount(0);
  expect(requests.every((url) => url.endsWith("/api/league-search"))).toBe(
    true,
  );
  noErrors();
});

test("search on a phone finds a player without exposing contact fields", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 650 });
  await page.goto("/");
  // In development a remount can abort the first fetch after its headers
  // arrive. Inspect the request whose body actually finished downloading.
  const directory = page.waitForEvent("requestfinished", (request) =>
    request.url().endsWith("/api/league-search"),
  );
  await page.getByRole("button", { name: "Search league" }).click();
  const dialog = page.getByRole("dialog");
  const search = dialog.getByRole("searchbox");
  const response = await (await directory).response();
  expect(response?.status()).toBe(200);
  const { players, teams } = await response!.json();
  expect(teams.length).toBeGreaterThan(0);
  expect(Object.keys(teams[0]).sort()).toEqual(["id", "logoUrl", "name"]);
  expect(Object.keys(players[0]).sort()).toEqual(["avatar", "id", "name"]);
  await search.fill("no-such-player-123456");
  await expect(dialog.getByText(/No matches/)).toBeVisible();
  await search.press("Escape");
  await expect(dialog).toHaveCount(0);
  await page.keyboard.press("Control+k");
  await expect(search).toBeFocused();
  await search.fill(players[0].name);
  const href = `/players/${players[0].id}`;
  const player = dialog.locator(`a[href="${href}"]`);
  await expect(player).toBeVisible();
  await expectNoHorizontalOverflow(page, "search dialog");
  await player.click();
  await expect(page).toHaveURL(href);
  await expect(dialog).toHaveCount(0);
});

test("page search still works if names fail to load", async ({ page }) => {
  await page.route("**/api/league-search", (route) => route.abort());
  await page.goto("/");
  await page.getByRole("button", { name: "Search league" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText(/still search pages/)).toBeVisible();
  const search = dialog.getByRole("searchbox");
  await search.fill("standings");
  await search.press("Enter");
  await expect(page).toHaveURL(/\/schedule#standings$/);
  await expect(page.locator("#standings")).toBeInViewport();
});

test("the dashboard opens the chosen week for the whole league", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const slate = page.locator("#this-week");
  const week = slate.getByRole("button", { name: /^Week 1: .* series final/ });
  await untilHydrated(page, week);
  await week.click();
  await expect(slate.getByRole("heading", { name: "Week 1", exact: true })).toBeVisible();
  await slate.getByRole("link", { name: "Full schedule" }).click();
  await expect(page).toHaveURL(/\/schedule\?week=1&team=all#fixtures$/);
  await expect(
    page.getByRole("button", { name: /^Show W1 / }),
  ).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("#fixtures")).toBeInViewport();
});

test("on phones the dashboard skips long fixture lists and returns to this week", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 720 });
  await page.goto("/");
  const sections = page.getByRole("navigation", { name: "Dashboard sections" });
  for (const [label, id] of [
    ["Standings", "standings"],
    ["Matches", "this-week"],
  ]) {
    await sections.getByRole("link", { name: label }).click();
    await expect(page.locator(`#${id}`)).toBeInViewport();
    await expect(page).toHaveURL(`/#${id}`);
  }
  await expectNoHorizontalOverflow(page, "dashboard sections");
});

test("Enter cannot choose a similarly named page while the directory is loading", async ({ page }) => {
  let release!: () => void;
  const slow = new Promise<void>((resolve) => { release = resolve; });
  await page.route("**/api/league-search", async (route) => {
    await slow;
    await route.fulfill({ json: {
      players: [{ id: "sample", name: "Play", avatar: null }], teams: [],
    } });
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Search league" }).click();
  const dialog = page.getByRole("dialog", { name: "Search league" });
  const input = dialog.getByRole("searchbox");
  await input.fill("play");
  try {
    await expect(dialog.getByText(/Loading names/)).toBeVisible();
    await input.press("Enter");
    await expect(dialog).toBeVisible();
  } finally {
    release();
  }
  await expect(dialog.getByRole("link").first()).toHaveAttribute("href", "/players/sample");
  await expect(page).toHaveURL("/");
});

test("long pages have a quick return, and search jumps into inhouse", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 650 });
  await page.goto("/");
  await page.locator("footer").scrollIntoViewIfNeeded();
  const open = page.getByRole("button", { name: "Jump to section or back to top" });
  await open.click();
  const menu = page.getByRole("dialog", { name: "On this page" });
  await menu.getByRole("button", { name: /Standings/ }).click();
  const heading = page.locator("#standings h2").first();
  await expect(heading).toBeFocused();
  await expect(heading).toBeInViewport();
  await open.click();
  await menu.getByRole("button", { name: /Back to top/ }).click();
  await expect(page.locator("main h1")).toBeInViewport();
  await page.getByRole("button", { name: "Search league" }).click();
  const search = page.getByRole("dialog", { name: "Search league" });
  await search.getByRole("searchbox").fill("in-house leaderboard");
  await search.getByRole("button", { name: "Pages", exact: true }).click();
  // The tiny loading placeholder can put the ladder in view for one frame
  // even though the full queue will push it right off the phone.
  await search.getByRole("link", { name: /Inhouse ladder/ }).click();
  await expect(page.locator('#live-room [aria-label="Inhouse progress"]')).toBeAttached();
  await expect(page.locator("#inhouse-ladder")).toBeInViewport();
  await expectNoHorizontalOverflow(page, "/inhouse from global search");
});

test("a late queue keeps the ladder in view unless the reader moved on", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 650 });
  for (const move of [false, true]) {
    let release!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    // Hold every request, not just the first: when the page asks twice (a
    // retry, or a request the first render dropped), the second answer would
    // end the loading state this test is about.
    const hold = async (route: Route) => {
      await held;
      await route.continue().catch(() => {}); // The page may have dropped it.
    };
    await page.route("**/api/inhouse", hold);
    const loading = page.waitForRequest("**/api/inhouse");
    try {
      await page.goto(move ? "/inhouse?ladder=month#inhouse-ladder" : "/inhouse#inhouse-ladder");
      await loading;
      await expect(page.getByText("Loading inhouse…", { exact: true })).toBeAttached();
      await expect(page.locator("#inhouse-ladder")).toBeInViewport();
      if (move) {
        await page.keyboard.press("Home");
        await expect(page.locator("main h1")).toBeInViewport();
      }
    } finally {
      release();
    }
    await page.unroute("**/api/inhouse", hold);
    await expect(page.locator('#live-room [aria-label="Inhouse progress"]')).toBeAttached();
    await expect(page.locator(move ? "main h1" : "#inhouse-ladder")).toBeInViewport();
  }
});

test("a followed team stays available in this week's matches after a reload", async ({ page, request }) => onQuietNight(db, request, async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const slate = page.locator("#this-week");
  const games = slate.getByRole("listitem");
  await expect(games.first()).toBeVisible();
  const total = await games.count();
  const name = await games.first().locator("a").first().textContent();
  await slate.getByRole("button", { name: "Follow teams" }).click();
  const dialog = page.getByRole("dialog", { name: "Follow teams" });
  const names = dialog.locator("button[aria-pressed]");
  const options = await names.locator("span:not([aria-hidden])").allTextContents();
  const selected = options.findIndex(label => name?.includes(label.trim()));
  expect(selected).toBeGreaterThanOrEqual(0);
  await names.nth(selected).click();
  await expect(names.nth(selected)).toHaveAttribute("aria-pressed", "true");
  await dialog.getByRole("button", { name: "Done" }).click();
  await page.reload();
  await expect(slate.getByRole("button", { name: "Teams you follow" })).toBeVisible();
  const select = slate.getByRole("combobox", { name: "Show matches" });
  await expect(select.locator('option[value="following"]')).toContainText("Following");
  await select.selectOption("following");
  await expect(games).toHaveCount(1);
  await expect(games.first()).toContainText(options[selected].trim());
  await select.selectOption("all");
  await expect(games).toHaveCount(total);
  await expectNoHorizontalOverflow(page, "matches of teams you follow");
  const followedName = options[selected].trim();
  await page.getByRole("button", { name: "Search league" }).click();
  const search = page.getByRole("dialog", { name: "Search league" });
  await expect(search.getByRole("link").first()).toContainText(followedName);
  await search.getByRole("searchbox").fill("phantom lancer");
  await search.getByRole("button", { name: "Heroes", exact: true }).click();
  await search.getByRole("link", { name: /Phantom Lancer/ }).click();
  await expect(page).toHaveURL(/\/meta\/phantom-lancer$/);
  await page.goto("/schedule#fixtures");
  const shortcut = page.getByRole("group", { name: "Teams you follow" }).getByRole("button", { name: followedName });
  const team = page.getByRole("combobox", { name: "Show matches for" });
  await shortcut.click();
  await expect(shortcut).toHaveAttribute("aria-pressed", "true");
  await expect(team.locator("option:checked")).toContainText(followedName);
  await shortcut.click();
  await expect(team).toHaveValue("all");
  await expectNoHorizontalOverflow(page, "followed team shortcuts");
}));
