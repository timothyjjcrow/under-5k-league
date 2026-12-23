import { test, expect, type Page } from "@playwright/test";
import { trackPageErrors } from "./helpers";

async function liveHud(page: Page) {
  await page.goto("/schedule");
  const live = page.getByRole("article", { name: / · Live$/ }).first();
  const match = await live.getByRole("link", { name: /^Match page ?: / }).getAttribute("href");
  expect(match).toMatch(/^\/matches\/[\w-]+$/);
  return match!.replace("/matches/", "/overlay/") + "?widget=hud&preview=1";
}

// Scan actual alpha, including shadows, against two small allowed rectangles
// mirrored across screen centre. At 1080p the lobby crest slots reach x486
// and x1434, respawn timers reach y66, and Show Fight Recap spans x859–1061.
// See spectator captures in ValveSoftware/Dota2-Gameplay #31786 and #38252.
async function checkPixels(page: Page, wings: boolean) {
  const png = await page.screenshot({ omitBackground: true });
  return page.evaluate(async ({ base64, wings }) => {
    const image = new Image();
    image.src = "data:image/png;base64," + base64;
    await image.decode();
    const { width, height } = image;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d")!;
    ctx.drawImage(image, 0, 0);
    const pixels = ctx.getImageData(0, 0, width, height).data;
    const [left, top, right, bottom] = wings ? [350, 0, 486, 64] : [744, 66, 859, 132];
    const scale = 1920 / width;
    const painted = [0, 0];
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (!pixels[(y * width + x) * 4 + 3]) continue;
        const mirrored = Math.min(x, width - 1 - x);
        if (mirrored * scale < left || (mirrored + 1) * scale > right ||
          y * scale < top || (y + 1) * scale > bottom) {
          return { painted, outside: { x, y } };
        }
        painted[x < width / 2 ? 0 : 1]++;
      }
    }
    return { painted, outside: null };
  }, { base64: png.toString("base64"), wings });
}

for (const wings of [true, false]) {
  test(`the ${wings ? "outside" : "lower"} scoreboard leaves Dota's spectator controls clear`, async ({ page }) => {
    const noErrors = trackPageErrors(page);
    const path = await liveHud(page);
    await page.addInitScript(() => Object.assign(window, { obsstudio: {} }));
    await page.goto(path + (wings ? "&dock=wings" : ""));
    const flags = page.locator(".ov-hud-team");
    await expect(flags).toHaveCount(2);
    await expect(page.locator(".ov-hud-file")).toHaveCount(0);
    for (const height of [720, 1080, 1440, 2160]) {
      await page.setViewportSize({ width: height * 16 / 9, height });
      await page.keyboard.press("s");
      for (const ms of [100, 400]) {
        await flags.evaluateAll((elements, ms) => {
          for (const el of elements) {
            for (const animation of el.getAnimations()) {
              animation.pause();
              animation.currentTime = ms;
            }
          }
        }, ms);
        const { painted, outside } = await checkPixels(page, wings);
        expect(outside, `${height}p at ${ms}ms`).toBeNull();
        expect(Math.min(...painted)).toBeGreaterThan(100);
      }
    }
    noErrors();
  });
}

test("a local 16:9 screenshot survives side changes and never leaves the HUD preview", async ({ page }) => {
  const noErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(await liveHud(page));
  const select = page.getByRole("button", { name: "Try your screenshot" });
  const file = page.locator(".ov-hud-file");
  const feedback = page.locator(".ov-hud-feedback");
  const sample = page.locator(".ov-hud-sample img");
  await expect(select).toBeVisible();
  const screenshot = await page.screenshot();
  const requests: string[] = [];
  page.on("request", (request) => {
    if (request.url().startsWith("http")) requests.push(request.url());
  });
  await file.setInputFiles("public/brand/ggd2l-icon-180.png");
  await expect(feedback).toContainText("16:9 screenshot");
  await file.setInputFiles({ name: "fake.jpg", mimeType: "image/jpeg", buffer: Buffer.from("<svg/>") });
  await expect(feedback).toContainText("read the image");
  await expect(sample).toHaveCount(0);
  const capture = { name: "game.png", mimeType: "image/png", buffer: screenshot };
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), select.click()]);
  await chooser.setFiles(capture);
  await expect(sample).toBeVisible();
  await expect(page.locator(".ov-hud-ruler")).toBeHidden();
  await page.keyboard.press("s");
  await expect(page.locator(".ov-hud-radiant")).toHaveAttribute("data-side", "away");
  await expect(sample).toHaveJSProperty("naturalWidth", 1280);
  await page.keyboard.press("Escape");
  await expect(select).toBeFocused();
  await file.setInputFiles(capture);
  await sample.click();
  await expect(select).toBeVisible();
  expect(requests).toEqual([]);
  noErrors();
});
