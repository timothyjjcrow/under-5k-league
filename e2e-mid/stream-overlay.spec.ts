import { test, expect, type Page } from "@playwright/test";
import { LEAGUE_CONFIG } from "../src/lib/league-config";
import { trackPageErrors, untilHydrated } from "./helpers";

// The casters' OBS overlay (/overlay/<match id>, docs/features/pages-and-ui.md
// "Stream overlay"), on the staged LIVE 1–0 series: reached from the match
// page's folded links, it draws the matchup bar and the player cards, is
// see-through inside OBS, and loads its data once instead of polling the
// server.

async function liveMatch(page: Page) {
  await page.goto("/schedule");
  return page.getByRole("article", { name: / · Live$/ }).first().getByRole("link", { name: /^Match page ?: / });
}

// Source-only tests need the staged series, without mounting an inline
// preview that could use their clock, data mocks or request counters.
async function liveOverlayPath(page: Page) {
  const link = await liveMatch(page);
  const path = new URL((await link.getAttribute("href"))!, page.url()).pathname;
  expect(path).toMatch(/^\/matches\/[\w-]+$/);
  return path.replace("/matches/", "/overlay/");
}

async function openMatchPicker(page: Page) {
  const match = await liveMatch(page);
  await match.click();
  await expect(page).toHaveURL(/\/matches\//);
  const links = page.locator("#match-overlay");
  await expect(links.locator("iframe")).toHaveCount(0);
  // The links wait inside the page's "Watch and stream" fold.
  const watch = page.locator("#match-watch");
  await untilHydrated(page, watch);
  await watch.locator(":scope > summary").click();
  await links.locator(":scope > summary").click();
  await expect(links).toHaveJSProperty("open", true);
  await expect(links.locator("iframe")).toHaveCount(1);
  return links;
}

async function liveMatchOverlayLinks(page: Page) {
  const links = await openMatchPicker(page);
  await links.getByRole("button", { name: "Team stats", exact: true }).click();
  const graphics = links.getByRole("group", { name: "Choose a graphic" });
  const preview = async (label: string) => {
    await graphics.getByRole("button", { name: new RegExp(`^${label}`) }).click();
    const link = links.getByRole("link", { name: "Preview: " + label, exact: true });
    return (await link.getAttribute("href"))!;
  };
  const urls = {
    matchup: await preview("Matchup bar"),
    players: await preview("Player cards"),
    both: await preview("Both together"),
  };
  await links.locator(":scope > summary").click();
  await expect(links.locator("iframe")).toHaveCount(0);
  return urls;
}

test("the match page links an overlay that draws the live matchup", async ({ page }) => {
  const assertNoErrors = trackPageErrors(page);
  const links = await liveMatchOverlayLinks(page);
  expect(links.matchup).toMatch(/^\/overlay\/[\w-]+\?widget=matchup&preview=1$/);
  expect(links.both).toMatch(/^\/overlay\/[\w-]+\?preview=1$/);

  await page.setViewportSize({ width: 1620, height: 250 });
  await page.goto(links.matchup);
  const bar = page.getByRole("region", { name: / versus / });
  await expect(bar).toBeVisible();
  await expect(bar.locator(".ov-score-home")).toHaveText("1");
  await expect(bar.locator(".ov-score-away")).toHaveText("0");
  await expect(bar.getByRole("timer")).toContainText("Live");
  await expect(bar.getByRole("timer")).toContainText(/Game 2 · Bo\d/);
  // Each side names its record and table place.
  await expect(bar.locator(".ov-team-meta")).toHaveCount(2);
  await expect(bar.locator(".ov-team-meta").first()).toHaveText(/^\d+W \d+D \d+L · \d(st|nd|rd|th) of \d$/);
  // The layout the link names fits its own size exactly.
  const box = await bar.boundingBox();
  expect(box!.x + box!.width).toBeLessThanOrEqual(1620);
  expect(box!.y + box!.height).toBeLessThanOrEqual(250);
  assertNoErrors();
});

test("the player cards show tonight's players with their season", async ({ page }) => {
  const assertNoErrors = trackPageErrors(page);
  const links = await liveMatchOverlayLinks(page);
  await page.setViewportSize({ width: 1020, height: 400 });
  await page.goto(links.players);
  const card = page.getByRole("article").last();
  await expect(card).toBeVisible();
  await expect(card.locator(".ov-card-count")).toHaveText(/^\d \/ 5$/);
  await expect(card.locator(".ov-name")).not.toBeEmpty();
  await expect(card.getByText("Games", { exact: true })).toBeVisible();
  await expect(card.getByText("K / D / A", { exact: true })).toBeVisible();
  // The matchup bar is not part of this layout.
  await expect(page.getByRole("region", { name: / versus / })).toHaveCount(0);
  assertNoErrors();
});

test("inside OBS the page is see-through and asks the server for its data once", async ({
  page,
}) => {
  const assertNoErrors = trackPageErrors(page);
  const links = await liveMatchOverlayLinks(page);
  // OBS's Browser source announces itself with window.obsstudio.
  await page.addInitScript(() => {
    (window as unknown as { obsstudio: object }).obsstudio = { pluginVersion: "2.24.0" };
  });
  const requests: string[] = [];
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (pathname.startsWith("/api/")) requests.push(pathname);
  });
  await page.setViewportSize({ width: 1620, height: 650 });
  await page.goto(links.both.replace("?preview=1", ""));
  await expect(page.getByRole("region", { name: / versus / })).toBeVisible();
  await expect(page.getByRole("article").last()).toBeVisible();

  const backgrounds = await page.evaluate(() => [
    getComputedStyle(document.documentElement).backgroundColor,
    getComputedStyle(document.body).backgroundColor,
    document.documentElement.classList.contains("ov-preview"),
  ]);
  expect(backgrounds).toEqual(["rgba(0, 0, 0, 0)", "rgba(0, 0, 0, 0)", false]);

  // One status read and one data read; the next only when the version moves.
  expect(requests.filter((p) => p === "/api/sync")).toHaveLength(1);
  const data = requests.filter((p) => p.startsWith("/api/overlay/"));
  expect(data).toHaveLength(1);
  expect(data[0]).toMatch(/^\/api\/overlay\/[\w-]+\/[0-9a-z]+\.[0-9a-z]+$/);
  expect(requests).toHaveLength(2);
  assertNoErrors();
});

test("a link to no match says so in the preview, and draws nothing in OBS", async ({
  page,
}) => {
  const assertNoErrors = trackPageErrors(page);
  await page.goto("/overlay/no-such-match?preview=1");
  await expect(page.getByText("No match with this link.")).toBeVisible();
  await expect(page.getByRole("region")).toHaveCount(0);
  assertNoErrors();
});

async function obsSource(page: Page) {
  await page.addInitScript(() => {
    Object.assign(window, { obsstudio: { pluginVersion: "2.24.0" } });
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
}

async function expectTransparent(page: Page) {
  for (const selector of ["html", "body", "#overlay"]) {
    await expect(page.locator(selector)).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  }
  await expect(page.locator(".ov-preview-hint")).toBeHidden();
}

test("Dota HUD keeps the series wins with their crests through both side controls", async ({ page }) => {
  const assertNoErrors = trackPageErrors(page);
  const path = await liveOverlayPath(page);
  await obsSource(page);
  // Keep the real staged score and a repeatable pair of good and broken logos.
  const logo = "https://crest.invalid/home.png";
  const missing = "https://crest.invalid/away.png";
  await page.route(logo, (route) => route.fulfill({ path: "public/brand/ggd2l-nav.png" }));
  await page.route(missing, (route) => route.fulfill({ status: 404 }));
  await page.route("**/api/overlay/**", async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    json.home.logoUrl = logo;
    json.away.logoUrl = missing;
    await route.fulfill({ response, json });
  });

  const radiant = page.locator(".ov-hud-radiant");
  const dire = page.locator(".ov-hud-dire");
  const checkSides = async (homeRadiant: boolean) => {
    const [home, away] = homeRadiant ? [radiant, dire] : [dire, radiant];
    await expect(home).toHaveAttribute("data-side", "home");
    await expect(home.locator(".ov-hud-score")).toHaveText("1");
    await expect(home.locator(".ov-crest-has-logo img")).toHaveAttribute("src", logo);
    await expect(away).toHaveAttribute("data-side", "away");
    await expect(away.locator(".ov-hud-score")).toHaveText("0");
    await expect(away.locator(".ov-crest-logo")).toHaveCount(0);
    await expect(away.locator(".ov-crest-initials")).toBeVisible();
  };
  for (const wings of [false, true]) {
    const width = wings ? 1280 : 1920;
    await page.setViewportSize({ width, height: width * 9 / 16 });
    await page.goto(`${path}?widget=hud&preview=1${wings ? "&dock=wings&radiant=away" : ""}`);
    await checkSides(!wings);
    await expectTransparent(page);
    await expect(radiant).toBeInViewport({ ratio: 1 });
    await expect(dire).toBeInViewport({ ratio: 1 });
    // Keep a clear window for Dota's clock, or the whole hero bar on wings.
    const left = (await radiant.boundingBox())!;
    const right = (await dire.boundingBox())!;
    const clearance = width * (wings ? 0.21 : 0.018);
    expect(left.x + left.width).toBeLessThan(width / 2 - clearance);
    expect(right.x).toBeGreaterThan(width / 2 + clearance);
    if (wings) expect(left.y).toBeLessThan(2);
    else expect(left.y).toBeGreaterThanOrEqual(60);
    await page.keyboard.press("s");
    await checkSides(wings);
    await (wings ? dire : radiant).click();
    await checkSides(!wings);
  }
  assertNoErrors();
});

test("the compact spotlight steps through one roster inside its 460 × 90 source", async ({ page }) => {
  const assertNoErrors = trackPageErrors(page);
  const path = await liveOverlayPath(page);
  await obsSource(page);
  await page.setViewportSize({ width: 460, height: 90 });
  await page.goto(`${path}?widget=strip&side=away&seconds=60`);
  const strip = page.locator(".ov-strip");
  await expect(strip).toBeInViewport({ ratio: 1 });
  await expectTransparent(page);
  await expect(strip).toHaveAttribute("data-side", "away");
  await expect(strip.locator(".ov-strip-role")).toContainText("Captain");
  await expect(strip.locator(".ov-strip-label")).toHaveText("Season KDA");
  await expect(strip.locator(".ov-strip-value")).toHaveText(/^\d+\.\d$/);
  const name = strip.locator(".ov-strip-name");
  const captain = await name.innerText();
  await page.keyboard.press("ArrowLeft");
  await expect(name).not.toHaveText(captain);
  await expect(strip).toHaveAttribute("data-side", "away");
  await page.keyboard.press("ArrowRight");
  await expect(name).toHaveText(captain);
  assertNoErrors();
});

test("the regional watermark works without a fixture or any API reads", async ({ page }) => {
  const assertNoErrors = trackPageErrors(page);
  await obsSource(page);
  const reads: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname.startsWith("/api/")) reads.push(request.url());
  });
  await page.setViewportSize({ width: 320, height: 90 });
  await page.goto("/overlay/league?widget=bug");
  await expectTransparent(page);
  const mark = page.locator(".ov-bug");
  await expect(mark).toBeInViewport({ ratio: 1 });
  await expect(mark.locator("strong")).toHaveText(LEAGUE_CONFIG.name);
  await expect(mark.locator("span")).toHaveText(LEAGUE_CONFIG.broadcastHost);
  await expect(mark.locator("img")).toHaveAttribute("src", LEAGUE_CONFIG.branding.navLogo);
  await mark.click();
  await expect(mark).toHaveClass(/ov-bug-compact/);
  await expect(mark.locator("img")).toBeVisible();
  expect(reads).toEqual([]);
  assertNoErrors();
});

test("the source builder applies side, placement, timer and player settings to the right links", async ({ page }) => {
  const assertNoErrors = trackPageErrors(page);
  const links = await openMatchPicker(page);
  const path = new URL(page.url()).pathname.replace("/matches/", "/overlay/");
  const button = (name: string) => links.getByRole("button", { name, exact: true });
  const selector = links.getByRole("combobox", { name: "Choose a graphic" });
  const preview = links.getByRole("link", { name: /^Preview: / });
  const customize = links.getByText("Customize this graphic", { exact: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(selector).toHaveValue("hud");
  await expect(links.getByRole("group", { name: "Choose a graphic" })).toBeHidden();
  await expect(links).toContainText("Width 1920 × Height 1080");
  expect(await links.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await button("Swap sides").click();
  await expect(button("Outside hero bar")).toHaveAttribute("aria-pressed", "true");
  const hud = path + "?widget=hud&radiant=away&dock=wings";
  await expect(preview).toHaveAttribute("href", hud + "&preview=1");
  await expect(links.locator("iframe")).toHaveAttribute("src", hud + "&embed=1");
  await expect(links.frameLocator("iframe").locator(".ov-hud-radiant")).toHaveAttribute("data-side", "away");
  const sample = await page.screenshot({ clip: { x: 0, y: 0, width: 320, height: 180 } });
  await links.locator('input[type="file"]').setInputFiles({
    name: "test.png", mimeType: "image/png", buffer: sample,
  });
  await expect(button("Remove screenshot")).toBeVisible();
  await button("Zoom in").click();
  await expect(button("Reset zoom")).toBeVisible();
  await button("Remove screenshot").click();
  await expect(button("Zoom in")).toBeVisible();
  // Keep OS clipboard contents untouched during the suite.
  await page.evaluate(() => {
    let value = "";
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
      writeText: async (next: string) => { value = next; },
      readText: async () => value,
    } });
  });
  await button("Copy OBS link").click();
  await expect(button("Link copied")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(new URL(hud, page.url()).href);

  await button("Below kills").click();
  await expect(links).toContainText("Your settings changed");
  await page.evaluate(() => {
    navigator.clipboard.writeText = async () => { throw new DOMException("Clipboard blocked", "NotAllowedError"); };
  });
  await button("Copy OBS link").click();
  const manual = links.getByRole("textbox", { name: "OBS link" });
  await expect(manual).toHaveValue(new URL(path + "?widget=hud&radiant=away", page.url()).href);
  await button("Outside hero bar").click();
  await expect(manual).toHaveCount(0);

  await selector.selectOption("frame");
  await expect(links.getByLabel("OBS canvas")).toHaveValue("1920");
  await expect(links).toContainText("Size 1776 × 999 · X 72 · Y 0");
  await links.getByLabel("OBS canvas").selectOption("1280");
  await expect(links).toContainText("Size 1184 × 666 · X 48 · Y 0");
  await links.getByLabel("Show in rotation").selectOption("players");
  await customize.click();
  await links.getByLabel("Show players from").selectOption("away");
  await links.getByLabel("Rotate every").selectOption("15");
  await expect(preview).toHaveAttribute("href", path + "?widget=frame&radiant=away&side=away&seconds=15&feed=players&preview=1");

  // Side order is shared between graphics. Timing, players and content are local.
  await button("Corners").click();
  await expect(selector).toHaveValue("corner");
  await expect(links.getByLabel("Show in rotation")).toHaveValue("auto");
  await links.getByLabel("Show in rotation").selectOption("league");
  await customize.click();
  await expect(links.getByLabel("Show players from")).toHaveCount(0);
  await links.getByLabel("Hide between cards").selectOption("30");
  await links.getByLabel("Rotate every").selectOption("15");
  await expect(preview).toHaveAttribute("href", path + "?widget=corner&radiant=away&seconds=15&feed=league&rest=30&preview=1");
  await selector.selectOption("strip");
  await customize.click();
  await links.getByLabel("Show players from").selectOption("away");
  await links.getByLabel("Rotate every").selectOption("15");
  await expect(preview).toHaveAttribute("href", path + "?widget=strip&side=away&seconds=15&preview=1");

  await button("Breaks").click();
  await links.getByLabel("Break timer").selectOption("3");
  await customize.click();
  await links.getByLabel("Rotate every").selectOption("15");
  await expect(preview).toHaveAttribute("href", path + "?widget=break&radiant=away&minutes=3&seconds=15&preview=1");
  await button("In game").click();
  await expect(preview).toHaveAttribute("href", hud + "&preview=1");
  await page.goto(hud + "&preview=1");
  await expect(page.locator(".ov-hud-preview")).toBeVisible();
  await page.getByRole("button", { name: /Swap sides S/ }).click();
  await expect(page.locator(".ov-hud-radiant")).toHaveAttribute("data-side", "home");
  await page.setViewportSize({ width: 1280, height: 720 });
  const buffer = await page.screenshot();
  await page.goto(path + "?widget=frame&preview=1");
  await page.locator(".ov-hud-file").setInputFiles({ name: "game.png", mimeType: "image/png", buffer });
  const image = page.locator(".fr-guide .ov-hud-sample img");
  await expect(image).toBeVisible();
  expect(await image.boundingBox()).toEqual({ x: 48, y: 0, width: 1184, height: 666 });
  await page.keyboard.press("Space");
  await expect(image).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(image).toHaveCount(0);
  assertNoErrors();
});

test("a caster can run a timed break, pick a player, hold a scene and restart on air", async ({ page }) => {
  const assertNoErrors = trackPageErrors(page);
  const path = await liveOverlayPath(page);
  await obsSource(page);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.clock.install();
  await page.goto(path + "?widget=break&minutes=2&seconds=6");
  const stage = page.locator(".st-stage");
  await expect(stage).toBeInViewport({ ratio: 1 });
  await expect(stage.locator("h1")).toHaveText("Be right back");
  await expect(stage.locator(".st-standard")).toHaveCount(2);
  await expect(stage.locator(".st-domain")).toHaveText(LEAGUE_CONFIG.broadcastHost);
  await expect(stage.locator(".st-seal")).toHaveAttribute("src", LEAGUE_CONFIG.branding.navLogo);
  await expect(stage.locator(".st-score strong").first()).toHaveText("1");
  await page.keyboard.press("s");
  await expect(stage.locator(".st-standard").first()).toHaveAttribute("data-side", "away");
  await expect(stage.locator(".st-score strong").first()).toHaveText("0");
  await page.keyboard.press("-");
  await expect(stage.getByRole("timer")).toHaveText(/^(1:00|0:5\d)$/);
  await page.clock.fastForward(7000);
  await expect(stage.locator(".st-row")).toHaveCount(10);
  const row = stage.locator(".st-row").nth(3);
  const player = await row.locator(".st-person").innerText();
  await row.click();
  await expect(stage.locator(".st-alias").first()).toHaveText(player);
  await page.keyboard.press("Space");
  await page.clock.fastForward(9000);
  await expect(stage.locator(".st-alias").first()).toHaveText(player);
  await page.keyboard.press("ArrowDown");
  await expect(stage.locator(".st-alias").first()).not.toHaveText(player);
  await page.keyboard.press("ArrowRight");
  await expect(stage.locator(".st-season")).toContainText("Total kills");
  await expect(stage.locator(".st-feature")).toContainText("Most picked hero");
  await stage.getByRole("button", { name: "Matchup" }).click();
  await page.clock.fastForward(65000);
  await expect(stage.getByRole("timer")).toHaveText("Back shortly");
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("obsSourceActiveChanged", { detail: { active: true } })));
  await expect(stage.getByRole("timer")).toHaveText(/^(2:00|1:59)$/);
  await page.keyboard.press("r");
  await page.clock.fastForward(7000);
  await expect(stage).toHaveAttribute("data-scene", "Lineups");
  await page.evaluate(() => {
    for (const visible of [false, true]) window.dispatchEvent(new CustomEvent("obsSourceVisibleChanged", { detail: { visible } }));
  });
  await expect(stage).toHaveAttribute("data-scene", "Matchup");
  assertNoErrors();
});

test("opening and closing scenes work before stats arrive and with a long winning name", async ({ page }) => {
  const assertNoErrors = trackPageErrors(page);
  const path = await liveOverlayPath(page);
  const name = "The Couriers of Catastrophe With Very Long Name";
  await obsSource(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  let final = false;
  await page.route("**/api/overlay/**", async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    json.players = [];
    delete json.latestGame;
    delete json.facts; // old v1 payload
    json.home.name = name;
    Object.assign(json.match, final
      ? { status: "COMPLETED", homeScore: 2, winner: "home" }
      : { status: "SCHEDULED", homeScore: 0, kickoffMs: Date.now() + 15 * 60000 });
    await route.fulfill({ response, json });
  });
  await page.goto(path + "?widget=starting");
  await expect(page.getByRole("timer")).toHaveText(/^(15:00|14:5\d)$/);
  await expect(page.locator(".st-versus")).toBeVisible();
  await expect(page.locator(".st-key")).toHaveCount(1);
  final = true;
  await page.goto(path + "?widget=ending");
  await expect(page.locator(".st-clock")).toContainText(name);
  await expect(page.locator(".st-winner")).toHaveText("2");
  await expect(page.locator(".st-team-name").first()).toBeInViewport({ ratio: 1 });
  const clock = (await page.locator(".st-clock").boundingBox())!;
  expect(clock.y + clock.height).toBeLessThan((await page.locator(".st-duel").boundingBox())!.y);
  assertNoErrors();
});

test("the public stream gallery offers year-round scenes without match or sync requests", async ({ page }) => {
  const assertNoErrors = trackPageErrors(page);
  await page.goto("/how-it-works");
  await page.getByText("Can I cast or stream league matches?", { exact: false }).first().click();
  await page.getByRole("link", { name: "Get OBS stream graphics" }).click();
  await expect(page).toHaveURL(/\/overlay$/);
  const main = page.locator("#main");
  await expect(main.locator('iframe[title="Game scoreboard preview"]')).toHaveCount(1);
  const scoreboard = main.getByRole("link", { name: "Preview: Game scoreboard" });
  const first = await scoreboard.getAttribute("href");
  await main.getByRole("button", { name: "Swap sides" }).click();
  await expect(scoreboard).toHaveAttribute("href", /radiant=away/);
  await main.getByRole("button", { name: "Change match" }).click();
  const dialog = main.getByRole("dialog", { name: "Choose a match" });
  const search = dialog.getByRole("searchbox", { name: "Search by team" });
  await search.fill("no such squad in the fixture");
  await expect(dialog.getByText("No teams match that search.")).toBeVisible();
  await search.clear();
  await dialog.locator('button[aria-pressed="false"]').first().click();
  await expect(dialog).toBeHidden();
  await expect(scoreboard).toHaveAttribute("href", /\?widget=hud&dock=wings&preview=1$/);
  const chosen = await scoreboard.getAttribute("href");
  expect(chosen).not.toBe(first);
  await main.getByRole("button", { name: "Swap sides" }).click();
  await page.reload();
  await expect(scoreboard).toHaveAttribute("href", chosen!.replace("&dock", "&radiant=away&dock"));
  await main.getByRole("button", { name: "General stream" }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  const graphic = main.getByRole("combobox", { name: "Choose a graphic" });
  const preview = main.getByRole("link", { name: /^Preview: / });
  for (const [group, labels] of [
    ["Corner logos", ["League crest", "League watermark"]],
    ["Full screen", ["Starting soon", "Be right back", "Thanks for watching"]],
  ] as const) {
    await main.getByRole("button", { name: group, exact: true }).click();
    await expect(graphic.locator("option")).toHaveText([...labels]);
    for (const label of labels) {
      await graphic.selectOption({ label });
      await expect(preview).toHaveAccessibleName("Preview: " + label);
      await expect(preview).toHaveAttribute("href", /^\/overlay\/league\?/);
      await expect(main.locator("iframe[title$=' preview']")).toHaveAttribute("title", label + " preview");
    }
  }
  expect(await main.evaluate(node => node.scrollWidth <= node.clientWidth)).toBe(true);
  await graphic.selectOption("break");
  const url = await main.getByRole("link", { name: "Preview: Be right back" }).getAttribute("href");
  expect(url).toBe("/overlay/league?widget=break&minutes=5&preview=1");
  // Unmount the inline preview and the site's result sync before measuring OBS.
  await page.goto("about:blank");
  await obsSource(page);
  const reads: string[] = [];
  page.on("request", (req) => {
    if (new URL(req.url()).pathname.startsWith("/api/")) reads.push(req.url());
  });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(url!);
  await expect(page.locator(".st-station")).toBeInViewport({ ratio: 1 });
  await expect(page.locator(".st-seal")).toHaveAttribute("src", LEAGUE_CONFIG.branding.navLogo);
  await expect(page.getByRole("timer")).toHaveText(/^(5:00|4:5\d)$/);
  await page.keyboard.press("=");
  await expect(page.getByRole("timer")).toHaveText(/^(6:00|5:5\d)$/);
  await expect(page.locator(".st-crawl")).not.toBeEmpty();
  await expect(page.locator(".st-standard")).toHaveCount(0);
  expect(reads).toEqual([]);
  assertNoErrors();
});

// Check the compositor's output, not just layout boxes. A single shadow,
// guide, or animation bleeding into the game is an obstruction.
async function framePixels(page: Page) {
  const png = await page.screenshot({ omitBackground: true });
  return page.evaluate(async (base64) => {
    const img = new Image();
    img.src = "data:image/png;base64," + base64;
    await img.decode();
    const { width, height } = img;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(img, 0, 0);
    const pixels = ctx.getImageData(0, 0, width, height).data;
    const inset = width * 3 / 80;
    const bottom = height * 37 / 40;
    let inside = 0;
    let transparentBorder = 0;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const alpha = pixels[(y * width + x) * 4 + 3];
        if (x >= inset && x < width - inset && y < bottom) {
          if (alpha !== 0) inside++;
        } else if (alpha === 0) transparentBorder++;
      }
    }
    return { inside, transparentBorder };
  }, png.toString("base64"));
}

test("the game frame keeps every pixel in the 16:9 game capture transparent through score and card changes", async ({ page }) => {
  const assertNoErrors = trackPageErrors(page);
  const path = await liveOverlayPath(page);
  await obsSource(page);
  // Keep motion enabled and check during the actual card transition.
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto(path + "?widget=frame&preview=1&seconds=60");
  const board = page.locator(".fr-board");
  const card = page.locator(".ov-corner");
  await expect(board).toBeVisible();
  await expect(page.locator(".fr-guide")).toHaveCount(0);
  await expectTransparent(page);
  await expect(card).toHaveAttribute("data-kind", "player");
  const left = board.locator(".fr-radiant");
  await expect(left).toHaveAttribute("data-side", "home");
  await expect(left.locator(".fr-wins")).toHaveText("1");
  await left.click();
  await expect(left).toHaveAttribute("data-side", "away");
  await expect(left.locator(".fr-wins")).toHaveText("0");
  await page.keyboard.press("s");
  await expect(left).toHaveAttribute("data-side", "home");
  for (const height of [720, 1080, 1440, 2160]) {
    await page.setViewportSize({ width: height * 16 / 9, height });
    await expect(card).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("ArrowRight");
    await expect(card).not.toHaveAttribute("data-kind", "score");
    expect(await framePixels(page), height + "p").toEqual({ inside: 0, transparentBorder: 0 });
  }
  assertNoErrors();
});

test("the corner can go completely clear between cards, hold, resume, filter and step", async ({ page }) => {
  const assertNoErrors = trackPageErrors(page);
  const path = await liveOverlayPath(page);
  await obsSource(page);
  await page.clock.install();
  await page.setViewportSize({ width: 360, height: 76 });
  await page.goto(path + "?widget=corner&seconds=6&rest=30&radiant=away&preview=1");
  const card = page.locator(".ov-corner");
  await expectTransparent(page);
  await expect(card).toBeInViewport({ ratio: 1 });
  await expect(card.locator(".co-tally")).toHaveText("0 – 1");
  await page.keyboard.press("s");
  await expect(card.locator(".co-tally")).toHaveText("1 – 0");
  await page.clock.fastForward(6100);
  await expect(card).toHaveCSS("opacity", "0");
  await page.clock.fastForward(30100);
  await expect(card).toHaveAttribute("data-kind", "player");
  await expect(card).toHaveCSS("opacity", "1");
  await page.clock.fastForward(6100);
  await page.keyboard.press("Space");
  await expect(card).toHaveCSS("opacity", "1");
  await expect(card).toHaveClass(/ov-held/);
  const current = await card.innerText();
  await page.clock.fastForward(45000);
  await expect(card).toHaveText(current, { useInnerText: true });
  await page.keyboard.press("h");
  await expect(page.locator("#overlay")).toHaveCSS("opacity", "0");
  await page.keyboard.press("h");
  await expect(page.locator("#overlay")).toHaveCSS("opacity", "1");
  await card.click();
  await expect(card).toHaveAttribute("data-kind", "mvp");
  await page.goto(path + "?widget=corner&feed=league&seconds=60");
  await expect(card).toHaveAttribute("data-kind", "hero");
  await page.keyboard.press("ArrowRight");
  await expect(card).toHaveAttribute("data-kind", "fact");
  await page.goto(path + "?widget=corner&feed=players&side=away&seconds=4");
  await expect(card).toHaveAttribute("data-kind", "player");
  const team = await card.locator(".co-label").innerText();
  const player = await card.locator(".co-title").innerText();
  const visible = (value: boolean) => page.evaluate((visible) =>
    window.dispatchEvent(new CustomEvent("obsSourceVisibleChanged", { detail: { visible } })), value);
  await visible(false);
  await page.clock.fastForward(5100);
  await expect(card.locator(".co-title")).toHaveText(player, { useInnerText: true });
  await visible(true);
  await page.clock.fastForward(5100);
  await expect(card.locator(".co-title")).not.toHaveText(player, { useInnerText: true });
  await expect(card.locator(".co-label")).toHaveText(team, { useInnerText: true });
  assertNoErrors();
});

test("a live match shows its imported game, independent of the next lobby sides", async ({ page }) => {
  const assertNoErrors = trackPageErrors(page);
  const path = await liveOverlayPath(page);
  await obsSource(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(path + "?widget=recap&radiant=away&seconds=60");
  const stage = page.locator(".st-stage");
  await expect(stage).toHaveAttribute("data-scene", "Game recap");
  await expect(stage).toContainText(/Game 1 recap\s*·\s*34:00/);
  const radiant = stage.locator(".st-recap").first();
  await expect(radiant).toHaveAttribute("data-side", "home");
  await expect(radiant.locator(".st-recap-head")).toContainText("34");
  await expect(stage.locator(".st-recap-row")).toHaveCount(10);
  await expect(stage.locator(".st-mvp")).toHaveCount(1);
  await page.keyboard.press("s");
  await expect(radiant).toHaveAttribute("data-side", "home");
  await expect(radiant.locator(".st-victory")).toBeVisible();
  for (const name of ["Heroes", "Leaders", "Lineups", "League stats", "Spotlight", "Matchup"]) {
    await stage.getByRole("button", { name, exact: true }).click();
    await expect(stage).toHaveAttribute("data-scene", name);
    expect(await stage.evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(true);
  }
  await page.keyboard.press("r");
  await expect(stage).toHaveAttribute("data-scene", "Game recap");
  assertNoErrors();
});

test("the smallest score and crest sources fit their exact bounds and can clear on demand", async ({ page }) => {
  const path = await liveOverlayPath(page);
  await obsSource(page);
  await page.setViewportSize({ width: 200, height: 50 });
  await page.goto(path + "?widget=mini&radiant=away&preview=1");
  await expectTransparent(page);
  await expect(page.locator(".ov-hud")).toBeInViewport({ ratio: 1 });
  await page.locator(".ov-hud-dire").click();
  await expect(page.locator(".ov-hud-radiant .ov-hud-score")).toHaveText("1");
  await page.keyboard.press("h");
  await expect(page.locator("#overlay")).toHaveCSS("opacity", "0");
  await page.setViewportSize({ width: 96, height: 80 });
  await page.goto("/overlay/league?widget=seal");
  await expectTransparent(page);
  // IntersectionObserver discounts the EU crest's intentional shield clip.
  // Assert the whole source and the underlying image bounds independently.
  await expect(page.locator(".ov-bug")).toBeInViewport({ ratio: 1 });
  const emblem = page.locator(".ov-bug-emblem");
  await expect(emblem).toBeVisible();
  expect(await emblem.boundingBox()).toEqual(LEAGUE_CONFIG.branding.blendMode === "lighten"
    ? { x: 8, y: 0, width: 80, height: 80 }
    : { x: 0, y: 0, width: 96, height: 80 });
  await expect(page.locator(".ov-bug-label")).toHaveCount(0);
  await page.keyboard.press("h");
  await expect(page.locator("#overlay")).toHaveCSS("opacity", "0");
});

test("the frame holds through a failed read and keeps the caster's sides on a corrected result", async ({ page }) => {
  const assertNoErrors = trackPageErrors(page);
  const path = await liveOverlayPath(page);
  await obsSource(page);
  await page.clock.install();
  let revision = 0;
  let reads = 0;
  await page.route("**/api/sync", (route) => route.fulfill({
    json: { cursor: new Date(1700000000000 + revision * 1000).toISOString() },
  }));
  await page.route("**/api/overlay/**", async (route) => {
    reads++;
    if (reads === 2) return route.fulfill({ status: 503 });
    const response = await route.fetch();
    const json = await response.json();
    if (revision) Object.assign(json.match, { homeScore: 0, awayScore: 1 });
    await route.fulfill({ response, json });
  });
  await page.goto(path + "?widget=frame&seconds=4");
  const left = page.locator(".fr-flag.fr-radiant");
  await expect(left.locator(".fr-wins")).toHaveText("1");
  await page.keyboard.press("s");
  await expect(left).toHaveAttribute("data-side", "away");
  await expect(left.locator(".fr-wins")).toHaveText("0");
  revision++;
  const response = page.waitForResponse((res) => res.url().includes("/api/overlay/") && res.status() === 503);
  await page.clock.fastForward(31000);
  await response;
  await expect(left.locator(".fr-wins")).toHaveText("0");
  await page.clock.fastForward(31000);
  await expect(left.locator(".fr-wins")).toHaveText("1");
  await expect(left).toHaveAttribute("data-side", "away");
  expect(reads).toBe(3);
  assertNoErrors();
});
