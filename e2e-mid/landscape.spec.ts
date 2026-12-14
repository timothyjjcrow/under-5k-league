import { test, expect, type Locator, type Page } from "@playwright/test";
import type { LandscapeName } from "../src/components/landscape/scene";
import {
  expectNoHorizontalOverflow,
  trackPageErrors,
  untilHydrated,
} from "./helpers";

function sampleFrame(canvas: Locator) {
  return canvas.evaluate((source: HTMLCanvasElement) => {
    const sample = document.createElement("canvas");
    sample.width = 240;
    sample.height = 120;
    sample
      .getContext("2d")!
      .drawImage(source, 0, 0, sample.width, sample.height);
    return sample.toDataURL();
  });
}

async function expectScenery(
  page: Page,
  place: LandscapeName,
  playing: boolean,
) {
  const scene = page.locator(`[data-landscape="${place}"]`);
  await expect(scene).toBeInViewport();
  const control = page.getByRole("button", { name: /^(Play|Pause) scenery$/ });
  // A server-rendered still alone doesn't prove that a saved pause was honoured.
  await untilHydrated(page, control);
  await expect(scene).toHaveAttribute("data-playing", String(playing));
  await expect(control).toHaveAccessibleName(
    playing ? "Pause scenery" : "Play scenery",
  );
  await expect(control).toBeInViewport();
  await expectNoHorizontalOverflow(page, place);
  // A moving canvas can hide a missing background in a DOM-only check.
  // Decode the image selected by CSS without hardcoding a painting's name.
  const artwork = await scene.evaluate(async (layer) => {
    const url =
      getComputedStyle(layer).backgroundImage.match(/url\("([^"]+)"\)/)?.[1];
    if (!url) throw new Error("Missing scenery background");
    const image = new Image();
    image.src = url;
    await image.decode();
    return new URL(url).pathname;
  });
  expect(artwork.endsWith("-small.webp"), artwork).toBe(
    page.viewportSize()!.width < 768,
  );
  if (playing) {
    // Check actual frames, not just the label. Three distinct samples rule out
    // an empty canvas followed by a single still. Keep the readback small.
    const canvas = scene.locator("canvas").first();
    await expect(canvas).toBeInViewport();
    const frames = new Set<string>();
    await expect
      .poll(
        async () => {
          frames.add(await sampleFrame(canvas));
          return frames.size;
        },
        { message: `${place} scenery should advance` },
      )
      .toBeGreaterThan(2);
  }
  return control;
}

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 390, height: 664 },
]) {
  test(`scenery controls follow the player without blocking actions at ${viewport.width}px`, async ({
    page,
  }) => {
    // First visits compile the home, inhouse, schedule, match and team routes.
    test.slow();
    const noErrors = trackPageErrors(page);
    await page.setViewportSize(viewport);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("/");
    const home = await expectScenery(page, "home", true);
    await home.click();
    await expect(home).toHaveAccessibleName("Play scenery");
    await page
      .locator("#season-overview")
      .getByRole("link", { name: /Play an inhouse/ })
      .click();

    const room = await expectScenery(page, "inhouse", false);
    await expect(
      page.getByRole("region", { name: "Inhouse queue" }),
    ).toBeInViewport({ ratio: 0.99 });
    await room.press("Space");
    await expectScenery(page, "inhouse", true);
    if (viewport.width >= 768) {
      await page
        .getByRole("navigation", { name: "Inhouse sections" })
        .getByRole("link", { name: "Play later" })
        .click();
      await expect(page.locator("#play-later")).toBeInViewport();
    } else {
      // The small title bar leaves room for the queue. Test the actual
      // handoff to sign-in here instead of looking for desktop shortcuts.
      await page.getByRole("link", { name: "Sign in to queue" }).click();
      await expect(page).toHaveURL(/\/login\?next=/);
      await expectScenery(page, "inhouse", true);
      await expect(
        page.getByRole("link", { name: "View the lobby as a guest" }),
      ).toHaveAttribute("href", "/inhouse");
    }

    await page.goto("/schedule");
    await expectScenery(page, "crossing", true);
    const calendar = page.getByRole("button", { name: "Add to calendar" });
    await calendar.click();
    const apps = page.getByRole("list", { name: "Calendar apps" });
    await expect(apps).toBeInViewport({ ratio: 1 });
    // Check the popover isn't clipped by the art or behind the fixtures.
    await apps.getByRole("link").last().click({ trial: true });
    await page.keyboard.press("Escape");
    await expect(calendar).toBeFocused();
    await page
      .getByRole("article", { name: / · Upcoming$/ })
      .getByRole("link", { name: /^Match page ?: / })
      .first()
      .click();
    const match = await expectScenery(page, "match", true);
    await match.click();
    await expect(match).toHaveAccessibleName("Play scenery");
    const teams = page.locator('#series-score a[href^="/teams/"]');
    await expect(teams).toHaveCount(2);
    await teams.first().click();
    await expect(page).toHaveURL(/\/teams\//);
    const arena = await expectScenery(page, "arena", false);
    await arena.click();
    await expectScenery(page, "arena", true);
    const identity = page.locator('[data-landscape="arena"]').locator("..");
    await identity.locator('a[href^="/players/"]').first().click();
    await expect(page).toHaveURL(/\/players\//);
    const profile = await expectScenery(page, "grove", true);
    await profile.click();
    await page.goto("/schedule");
    await expectScenery(page, "crossing", false);
    noErrors();
  });
}

test("reduced motion starts paused on home, the series page and the queue", async ({
  page,
}) => {
  const noErrors = trackPageErrors(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const button = await expectScenery(page, "home", false);
  await page.getByRole("button", { name: "Show moonlight" }).click();
  const moonlight = page.locator('[data-landscape="home"] > div');
  await expect(moonlight).toHaveCSS("opacity", "1");
  await expect(button).toHaveAccessibleName("Play scenery");
  await page.getByRole("button", { name: "Show sunset" }).click();
  await expect(moonlight).toHaveCSS("opacity", "0");
  await page
    .locator("#this-week")
    .getByRole("link", { name: /Match details and check-in$/ })
    .first()
    .click();
  await expectScenery(page, "match", false);
  await page.goto("/inhouse");
  await expectScenery(page, "inhouse", false);
  noErrors();
});

test("the sky can be held across navigation and returned to automatic mode", async ({
  page,
}) => {
  const noErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 320, height: 720 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expectScenery(page, "home", false);
  await page.getByRole("button", { name: "Show moonlight" }).click();
  await page.goto("/teams");
  await expectScenery(page, "harbor", false);
  await page.goto("/");
  await expectScenery(page, "home", false);
  await expect(page.locator('[data-landscape="home"] > div')).toHaveCSS(
    "opacity",
    "1",
  );
  const auto = page.getByRole("button", {
    name: /restore the day and night cycle/,
  });
  await expect(auto).toBeInViewport({ ratio: 1 });
  await auto.click();
  await expect(auto).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Show moonlight" }),
  ).toBeFocused();
  await expect(page.locator('[data-landscape="home"] > div')).toHaveCSS(
    "opacity",
    "0",
  );
  noErrors();
});

test("harbor, guide and team sign-in follow the same motion preference", async ({
  page,
}) => {
  const noErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 390, height: 760 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/teams");
  const pause = await expectScenery(page, "harbor", true);
  await pause.click();
  await page.goto("/login?next=/teams");
  await expectScenery(page, "harbor", false);
  await expect(
    page.getByRole("link", { name: "View teams as a guest" }),
  ).toHaveAttribute("href", "/teams");
  await page.goto("/hall-of-fame");
  const play = await expectScenery(page, "summit", false);
  await play.click();
  await page.goto("/how-it-works");
  await expectScenery(page, "trail", true);
  noErrors();
});

test("scenery stops offscreen, resumes on return and follows pauses in other tabs", async ({
  page,
  context,
}) => {
  const other = await context.newPage();
  const noErrors = [page, other].map(trackPageErrors);
  await page.setViewportSize({ width: 390, height: 664 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await other.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/schedule");
  await expectScenery(page, "crossing", true);

  // Scroll past the artwork without changing the player's preference.
  const canvas = page.locator('[data-landscape="crossing"] canvas');
  await page.evaluate(() =>
    window.scrollTo({ top: document.body.scrollHeight, behavior: "instant" }),
  );
  await expect(canvas).not.toBeInViewport();
  await expect
    .poll(async () => {
      const before = await sampleFrame(canvas);
      // A stationary frame should last through several normal painting cycles.
      await page.waitForTimeout(250);
      return before === (await sampleFrame(canvas));
    })
    .toBe(true);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await expectScenery(page, "crossing", true);

  await other.goto("/teams");
  const pause = await expectScenery(other, "harbor", true);
  await pause.click();
  const play = await expectScenery(page, "crossing", false);
  await play.click();
  await expectScenery(other, "harbor", true);
  for (const check of noErrors) check();
});

test("the last harbor frame survives a reload without playing through the pause", async ({
  page,
}) => {
  const noErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 390, height: 780 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/teams");
  const pause = await expectScenery(page, "harbor", true);
  const surface = page.locator('[data-landscape="harbor"] canvas').first();
  await pause.click();
  await expectScenery(page, "harbor", false);
  const paused = await sampleFrame(surface);
  await page.reload();
  const play = await expectScenery(page, "harbor", false);
  await expect
    .poll(async () => (await sampleFrame(surface)) === paused)
    .toBe(true);
  await play.click();
  await expectScenery(page, "harbor", true);
  noErrors();
});

test("full artwork preserves the paused frame, the crop and keyboard focus", async ({
  page,
}) => {
  const noErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 390, height: 780 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/players");
  await expectScenery(page, "ridge", false);
  const inline = page.locator('main [data-landscape="ridge"] canvas');
  const before = await sampleFrame(inline);
  const expand = page.getByRole("button", { name: "View full artwork" });
  await expand.click();
  const art = page.getByRole("dialog", { name: "League artwork" });
  await expect(art).toBeVisible();
  await expect(art.getByText("Kite Ridge", { exact: true })).toBeVisible();
  const layer = art.locator("[data-landscape]");
  const frame = layer.locator("canvas");
  await expect(art.getByRole("button", { name: "Play scenery" })).toBeVisible();
  const position = art.getByRole("slider", { name: "Pan artwork" });
  await expect(position).toBeVisible();
  await position.press("Home");
  await expect(position).toHaveValue("0");
  await position.press("ArrowRight");
  await expect(art.getByText("Kite Ridge", { exact: true })).toBeVisible();
  await expect(position).toHaveValue("0.5");
  await art.getByRole("button", { name: "Fit", exact: true }).click();
  await expect(position).toHaveCount(0);
  await expect(frame).toHaveCSS("height", "130px");
  await art.getByRole("button", { name: "Fill", exact: true }).click();
  await expect(frame).toHaveCSS("height", "780px");
  const original = await sampleFrame(frame);
  await page.mouse.move(305, 355);
  await page.mouse.down();
  await page.mouse.move(75, 355, { steps: 3 });
  await page.mouse.up();
  const moved = await sampleFrame(frame);
  expect(moved).not.toBe(original);
  await page.keyboard.press("ArrowLeft");
  await expect(art.getByText("Stone River", { exact: true })).toBeVisible();
  await page.keyboard.press("ArrowLeft");
  await expect(
    art.getByText("Winter Observatory", { exact: true }),
  ).toBeVisible();
  await art.getByRole("button", { name: "Next painting" }).click();
  await expect(art.getByText("Stone River", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(art).toHaveCount(0);
  await expect(expand).toBeFocused();
  expect(await sampleFrame(inline)).toBe(before);
  await expectNoHorizontalOverflow(page, "after leaving full artwork");
  noErrors();
});

test("painted page headings keep their controls and share pause across sections", async ({
  page,
}) => {
  const noErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/news");
  const control = await expectScenery(page, "beacon", true);
  await control.click();
  for (const [path, place] of [
    ["/records", "library"],
    ["/leaders", "archive"],
    ["/seasons", "heartwood"],
    ["/meta", "forge"],
    ["/fantasy", "isles"],
    ["/pickem", "orchard"],
    ["/rules", "bells"],
    ["/scrims", "mill"],
    ["/standins", "relay"],
  ] as const) {
    await page.goto(path);
    await expectScenery(page, place, false);
    await expect(page.locator("main h1")).toHaveCount(1);
    await page
      .getByRole("button", { name: "View full artwork" })
      .click({ trial: true });
  }
  noErrors();
});

test("detail headings and filtered sign-in links keep their scene at phone width", async ({
  page,
}) => {
  test.slow();
  const noErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 320, height: 640 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const [path, place] of [
    ["/inhouse/history", "inhouse"],
    ["/inhouse/history/duels", "match"],
    ["/players/compare", "ridge"],
    ["/login?next=%2Fschedule%3Fweek%3D2", "crossing"],
    ["/login?next=%2Fplayers%2Fcompare", "ridge"],
    ["/login?next=%2Fdraft", "draft"],
    ["/login?next=%2Fpickem", "orchard"],
    ["/login?next=%2Ffantasy", "isles"],
    ["/login?next=%2Fstandins", "relay"],
    ["/login?next=%2Fscrims", "mill"],
  ] as const) {
    await page.goto(path);
    await expectScenery(page, place, false);
    await page
      .getByRole("button", { name: "View full artwork" })
      .click({ trial: true });
    const action = page
      .locator(
        path.startsWith("/login")
          ? 'main a[href^="/api/auth/steam"]'
          : "main header a",
      )
      .first();
    await action.click({ trial: true });
  }
  noErrors();
});

test("swiping the fitted painting leaves its controls clickable", async ({
  page,
}) => {
  const noErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 390, height: 780 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/players");
  await expectScenery(page, "ridge", false);
  await page.getByRole("button", { name: "View full artwork" }).click();
  const box = page.getByRole("dialog", { name: "League artwork" });
  const toggle = box.getByRole("button", { name: /^(Play|Pause) scenery$/ });
  for (const mode of ["Fit", "Fill"] as const) {
    await box.getByRole("button", { name: mode, exact: true }).click();
    await toggle.click();
    await expect(toggle).toHaveAccessibleName("Pause scenery");
    await toggle.click();
    await expect(toggle).toHaveAccessibleName("Play scenery");
    if (mode === "Fit") {
      await page.mouse.move(310, 390);
      await page.mouse.down();
      await page.mouse.move(65, 385, { steps: 5 });
      await page.mouse.up();
      await expect(
        box.getByText("The Red Pass", { exact: true }),
      ).toBeVisible();
    }
  }
  await page.keyboard.press("Escape");
  await expect(box).toHaveCount(0);
  noErrors();
});

test("jump to a painting, keep pause and return to the original team directory", async ({
  page,
}) => {
  const noErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 320, height: 620 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/teams");
  await expectScenery(page, "harbor", false);
  const open = page.getByRole("button", { name: "View full artwork" });
  await open.click();
  const viewer = page.getByRole("dialog", { name: "League artwork" });
  const picker = viewer.getByRole("combobox", { name: "Choose painting" });
  await expect(picker).toHaveValue("harbor");
  await picker.selectOption("library");
  await expect(viewer.locator('[data-landscape="library"]')).toHaveAttribute(
    "data-playing",
    "false",
  );
  await expect(
    viewer.getByText("Golden Ledger", { exact: true }),
  ).toBeVisible();
  await picker.focus();
  // Native type-ahead also works with the viewer’s arrow shortcuts.
  await picker.press("h");
  await expect(picker).toHaveValue("heartwood");
  await viewer.getByRole("button", { name: "Previous painting" }).click();
  await expect(picker).toHaveValue("library");
  await viewer.getByRole("button", { name: "Close artwork" }).click();
  await expect(open).toBeFocused();
  await expectScenery(page, "harbor", false);
  noErrors();
});
