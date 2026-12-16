import { readFile } from "node:fs/promises";
import { expect, test } from "@playwright/test";
import { expectNoHorizontalOverflow, trackPageErrors, untilHydrated } from "./helpers";

test("a player can share a specific Wrapped moment, download it and replay the story", async ({
  page, browser, baseURL, request,
}) => {
  test.setTimeout(90_000);
  const check = trackPageErrors(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/leaders");
  await page.locator('#main a[href^="/players/"]:not([href*="compare"])').first().click();
  const profile = page.locator('#player-career a[href$="/wrapped"]');
  await expect(profile).toBeVisible();
  await page.locator('#player-career a[href$="/career"]').click();
  const entry = page.locator("[data-wrapped-entry]");
  await untilHydrated(page, entry);
  await entry.click();
  const player = page.locator("[data-wrap-player]");
  const art = player.locator("[data-wrapped-art]");
  const toggle = player.locator("[data-wrap-toggle]");
  await expect(page.locator("#main h1")).toHaveText("Season Wrapped");
  await expect(page.locator("#main")).toContainText("Season so far");
  await untilHydrated(page, toggle);
  await expect(player).toHaveAttribute("data-wrap-playing", "false");
  await expect(art).toHaveAttribute("data-wrapped-art", "intro");
  await player.locator("[data-wrap-next]").click();
  await expect(art).toHaveAttribute("data-wrapped-art", "record");
  await player.locator("[data-wrap-back]").click();
  await expect(art).toHaveAttribute("data-wrapped-art", "intro");
  await player.press("End");
  await expect(art).toHaveAttribute("data-wrapped-art", "final");
  await toggle.click();
  await expect(art).toHaveAttribute("data-wrapped-art", "intro");
  await expect(player).toHaveAttribute("data-wrap-playing", "true");
  await toggle.click();
  await expect(player).toHaveAttribute("data-wrap-playing", "false");
  await player.locator('[data-wrap-jump="moment"]').click();
  await expect(art).toHaveAttribute("data-wrapped-art", "moment");
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const copy = player.locator("[data-wrap-copy]");
  await copy.click();
  await expect(copy).toContainText("Copied for Discord");
  const link = (await page.evaluate(() => navigator.clipboard.readText())).split("\n").at(-1)!;
  expect(new URL(link).searchParams.get("slide")).toBe("moment");
  const download = page.waitForEvent("download");
  const pngLink = player.locator("[data-wrap-download]");
  const poster = (await pngLink.getAttribute("href"))!;
  await pngLink.click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.png$/);
  const png = await readFile(await file.path());
  expect(png.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
  const friend = await browser.newPage({ baseURL, viewport: { width: 320, height: 770 } });
  try {
    const friendCheck = trackPageErrors(friend);
    await friend.goto(link);
    const screen = friend.locator("[data-wrap-player]");
    await expect(screen).toHaveAttribute("data-wrap-playing", "false");
    await expect(screen.locator('[data-wrapped-art="moment"]')).toBeVisible();
    const og = await friend.locator('meta[property="og:image"]').first().getAttribute("content");
    expect(og).toContain(poster);
    await expect(friend.locator('meta[name="robots"]')).toHaveAttribute("content", /noindex/);
    const original = screen.locator("[data-wrap-link] a");
    await expect(original).toHaveAttribute("href", /\/matches\/[^/]+#game-/);
    await expectNoHorizontalOverflow(friend, "shared moment");
    await screen.press("Home");
    const steps = await screen.locator("[data-wrap-jump]").count();
    expect(steps).toBeGreaterThanOrEqual(4);
    for (let i = 0; i < steps; i++) {
      await expectNoHorizontalOverflow(friend, "Wrapped slide " + i);
      if (i + 1 < steps) await screen.press("ArrowRight");
    }
    await expect(screen.locator('[data-wrapped-art="final"]')).toBeVisible();
    await friend.locator("[data-wrap-transcript] summary").click();
    await expect(friend.locator("[data-wrap-transcript] li")).toHaveCount(steps);
    friendCheck();
  } finally { await friend.close(); }
  expect((await request.get(poster + "&slide=intro")).status()).toBe(404);
  await page.goto(link.replace("slide=moment", "slide=removed"));
  await expect(page.locator("#main")).toContainText("That slide is no longer available");
  await expect(art).toHaveAttribute("data-wrapped-art", "intro");
  check();
});
