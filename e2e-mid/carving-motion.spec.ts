import { test, expect, type Page } from "@playwright/test";
import { trackPageErrors } from "./helpers";

// A software renderer, so the live flame can be tested without a graphics card.
test.use({
  launchOptions: { args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] },
  viewport: { width: 390, height: 664 },
});

/** The site turns software renderers down. Let this one through, and keep
 * each frame readable after it is drawn. */
async function allowSoftware(page: Page) {
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, options?: object) {
      return original.call(this, kind as "webgl", {
        ...options,
        failIfMajorPerformanceCaveat: false,
        preserveDrawingBuffer: true,
      });
    } as typeof original;
  });
}

test("a carved page is lit by a moving flame", async ({ page }) => {
  const noErrors = trackPageErrors(page);
  await allowSoftware(page);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  // Keep the frames: a machine this slow goes back to the still in seconds.
  await page.addInitScript(() => {
    const seen = new Set<string>();
    Object.assign(window, { carvedFrames: seen });
    const look = () => {
      const canvas = document.querySelector<HTMLCanvasElement>("[data-carving] canvas");
      if (canvas && seen.size < 4) {
        const small = document.createElement("canvas");
        small.width = 120;
        small.height = 60;
        const pen = small.getContext("2d")!;
        pen.drawImage(canvas, 0, 0, 120, 60);
        const pixels = pen.getImageData(0, 0, 120, 60).data;
        if (pixels.some((value, i) => i % 4 !== 3 && value > 60)) seen.add(small.toDataURL());
      }
      requestAnimationFrame(look);
    };
    requestAnimationFrame(look);
  });
  await page.goto("/schedule");
  await expect
    .poll(
      () => page.evaluate(() => (window as unknown as { carvedFrames: Set<string> }).carvedFrames.size),
      { message: "the flame should light the wood differently from frame to frame", timeout: 30_000 },
    )
    .toBeGreaterThan(2);
  noErrors();
});

test("every carving's own weather can be drawn", async ({ page }) => {
  test.setTimeout(120_000);
  const noErrors = trackPageErrors(page);
  await allowSoftware(page);
  await page.emulateMedia({ reducedMotion: "no-preference" });
  // Noted as it happens: a machine this slow soon goes back to the still.
  await page.addInitScript(() => {
    new MutationObserver(() => {
      if (document.querySelector("[data-carving] canvas[data-lit]")) Object.assign(window, { carvingLit: true });
    }).observe(document, { subtree: true, childList: true, attributes: true });
  });
  await page.goto("/teams");
  const team = await page.locator('main a[href^="/teams/"]').first().getAttribute("href");
  await page.goto("/schedule");
  const match = await page.locator('main a[href^="/matches/"]').first().getAttribute("href");
  for (const [place, url] of [["home", "/"], ["players", "/players"], ["team", team], ["match", match], ["inhouse", "/inhouse"], ["lake", "/inhouse/history"]]) {
    await page.goto(url!);
    await expect(page.locator(`[data-carving="${place}"]`)).toHaveCount(1);
    await page.waitForFunction(() => "carvingLit" in window, null, { timeout: 30_000 });
  }
  noErrors();
});

test("a device that can't draw it keeps the still carving", async ({ page }) => {
  const noErrors = trackPageErrors(page);
  await page.addInitScript(() => {
    const original = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, options?: object) {
      if (kind !== "webgl") return original.call(this, kind as "2d", options);
      Object.assign(window, { askedToDraw: true });
      return null;
    } as typeof original;
  });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.goto("/schedule");
  await page.waitForFunction(() => "askedToDraw" in window);
  await expect(page.locator('[data-carving="schedule"]')).toHaveCSS("background-image", /coast-small/);
  await expect(page.locator("[data-carving] canvas")).toHaveCount(0);
  noErrors();
});
