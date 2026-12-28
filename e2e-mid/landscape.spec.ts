import { test, expect, type Locator, type Page } from "@playwright/test";
import type { LandscapeName } from "../src/components/landscape/scene";
import {
  expectFullWidthScene,
  expectNoHorizontalOverflow,
  trackPageErrors,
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
  await expectFullWidthScene(page, scene);
  await expect(scene).toHaveAttribute("data-playing", String(playing));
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
  // The canvas border box can span the page while padding and a mask
  // confine its moving pixels to one side of a second, static crop.
  const canvas = scene.locator("canvas");
  if (page.viewportSize()!.width >= 1024) {
    await expect(canvas).toHaveCSS("padding-left", "0px");
    await expect(canvas).toHaveCSS("mask-image", "none");
    await expect(canvas).toHaveCSS("background-image", "none");
    const [backdrop, shade] = await scene.evaluate((layer) =>
      ["::before", "::after"].map((pseudo) => getComputedStyle(layer, pseudo).backgroundImage),
    );
    expect(backdrop, `${place} must not repeat the artwork`).not.toContain(artwork);
    expect(shade, `${place} needs contrast behind its controls`).toContain("gradient");
  }
  await expect
    .poll(
      () =>
        canvas.evaluate((source: HTMLCanvasElement) => {
          const rect = source.getBoundingClientRect();
          const width = rect.width - parseFloat(getComputedStyle(source).paddingLeft);
          return Math.abs((rect.height * source.width) / width - source.height);
        }),
      { message: `${place} motion must stay aligned with the painting` },
    )
    .toBeLessThanOrEqual(1);
  if (playing) {
    // Three distinct samples rule out a blank canvas followed by a still.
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
}

// The duel archive shares the match painting, but it has its own navigation.
// Check the toolbar on the actual match, team and player detail pages.
async function expectDetailScene(
  page: Page,
  place: "match" | "arena" | "grove",
  playing: boolean,
) {
  await expectScenery(page, place, playing);
  const scene = page.locator(`[data-landscape="${place}"]`);
  const tools = scene.locator("..").locator(".landscape-tools");
  await expect(tools.getByRole("button", { name: "Share", exact: true })).toBeVisible();
  const artwork = (await scene.boundingBox())!;
  const bar = (await page.locator("body > header").boundingBox())!;
  const row = (await tools.boundingBox())!;
  // The first frame starts at the bottom of the site bar. Contextual
  // controls can wrap, but must stay inside the painted area.
  expect(Math.abs(artwork.y - bar.y - bar.height)).toBeLessThanOrEqual(1);
  expect(row.y).toBeGreaterThanOrEqual(artwork.y);
  expect(row.y + row.height).toBeLessThanOrEqual(artwork.y + artwork.height);
  await tools.getByRole("button", { name: "Share", exact: true }).click({ trial: true });
}

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 390, height: 664 },
]) {
  test(`panoramas span the page and leave league actions usable at ${viewport.width}px`, async ({
    page,
  }) => {
    // First visits compile the home, inhouse, schedule, match and team routes.
    test.slow();
    const noErrors = trackPageErrors(page);
    await page.setViewportSize(viewport);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.goto("/");
    await expectScenery(page, "home", true);
    await page
      .locator("#season-overview")
      .getByRole("link", { name: /Play an inhouse/ })
      .click();

    await expectScenery(page, "inhouse", true);
    await expect(
      page.getByRole("region", { name: "Inhouse queue" }),
    ).toBeInViewport({ ratio: 0.99 });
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
    await expectDetailScene(page, "match", true);
    const teams = page.locator('#series-score a[href^="/teams/"]');
    await expect(teams).toHaveCount(2);
    await teams.first().click();
    await expect(page).toHaveURL(/\/teams\//);
    await expectDetailScene(page, "arena", true);
    const identity = page.locator('[data-landscape="arena"]').locator("..");
    const teamId = new URL(page.url()).pathname.split("/").pop()!;
    const canvas = identity.locator("canvas");
    await expect(canvas).toHaveAttribute("data-team-hue", teamId);
    if (viewport.width < 640) {
      // The mobile scene should start just under the action row, leaving
      // enough space for the disc between the wings to stay visible.
      const row = (await identity.locator(".landscape-tools").boundingBox())!;
      const field = (await canvas.boundingBox())!;
      expect(field.y + field.height * 0.1).toBeGreaterThan(row.y + row.height);
    }
    await identity.locator('a[href^="/players/"]').first().click();
    await expect(page).toHaveURL(/\/players\//);
    await expectDetailScene(page, "grove", true);
    noErrors();
  });
}

test("reduced motion starts paused on home, the series page and the queue", async ({
  page,
}) => {
  const noErrors = trackPageErrors(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expectScenery(page, "home", false);
  await page.getByRole("button", { name: "Show moonlight" }).click();
  const moonlight = page.locator('[data-landscape="home"] > div');
  await expect(moonlight).toHaveCSS("opacity", "1");
  await page.getByRole("button", { name: "Show sunset" }).click();
  await expect(moonlight).toHaveCSS("opacity", "0");
  await page
    .locator("#this-week")
    .getByRole("link", { name: /Match details and check-in$/ })
    .first()
    .click();
  await expectDetailScene(page, "match", false);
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

test("team sign-in and guide headers follow changes to reduced motion", async ({
  page,
}) => {
  const noErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 390, height: 760 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/teams");
  await expectScenery(page, "harbor", true);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expectScenery(page, "harbor", false);
  const surface = page.locator('[data-landscape="harbor"] canvas');
  const paused = await sampleFrame(surface);
  await page.reload();
  await expectScenery(page, "harbor", false);
  await expect
    .poll(async () => (await sampleFrame(surface)) === paused)
    .toBe(true);
  await page.goto("/login?next=/teams");
  await expectScenery(page, "harbor", false);
  await expect(
    page.getByRole("link", { name: "View teams as a guest" }),
  ).toHaveAttribute("href", "/teams");
  await page.goto("/hall-of-fame");
  await expectScenery(page, "summit", false);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await expectScenery(page, "summit", true);
  await page.goto("/how-it-works");
  await expectScenery(page, "trail", true);
  noErrors();
});

test("scenery stops offscreen and resumes on return", async ({ page }) => {
  const noErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 390, height: 664 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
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
  noErrors();
});

test("the Players panorama follows a resize and keeps Compare reachable", async ({
  page,
}) => {
  const noErrors = trackPageErrors(page);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/players");
  for (const width of [320, 768, 1024, 1920, 3440, 1440]) {
    await page.setViewportSize({ width, height: 780 });
    await expectScenery(page, "ridge", true);
    if (width === 3440) {
      // Check what reaches the screen. Sampling the canvas alone misses
      // CSS that covers the left half while the right keeps moving.
      const ridge = page.locator('[data-landscape="ridge"]');
      const { y, height } = (await ridge.boundingBox())!;
      for (const x of [0, width / 2]) {
        const capture = () =>
          page.screenshot({ clip: { x, y, width: width / 2, height } });
        const before = await capture();
        await expect
          .poll(async () => before.equals(await capture()), {
            message: `The ${x === 0 ? "left" : "right"} half should move`,
          })
          .toBe(false);
      }
    }
    await page
      .locator('main header a[href="/players/compare"]')
      .click({ trial: true });
  }
  noErrors();
});

test("league page headings span the desktop with the correct artwork", async ({
  page,
}) => {
  test.slow();
  const noErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 1440, height: 800 });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  for (const [path, place] of [
    ["/news", "beacon"],
    ["/teams", "harbor"],
    ["/login?next=/teams", "harbor"],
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
    await expectScenery(page, place, true);
    await expect(page.locator("main h1")).toHaveCount(1);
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
    ["/inhouse/history/duels", "inhouse"],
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
