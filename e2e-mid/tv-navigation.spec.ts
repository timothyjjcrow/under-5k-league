import { expect, test } from "@playwright/test";
import type { TvListing } from "../src/lib/tv-discovery";
import { LEAGUE_CONFIG } from "../src/lib/league-config";
import { expectNoHorizontalOverflow, trackPageErrors } from "./helpers";

test("the TV shortcut lists live channels from the shared heartbeat without opening any players", async ({ page }) => {
  test.slow();
  const check = trackPageErrors(page);
  const match = { login: "match_cast", matchId: "series_1", userId: "caster" };
  const pub = { login: "player_with_a_long_handle", matchId: null, userId: "player" };
  let tv: TvListing[] = [match, pub];
  await page.route("**/api/sync", route => route.fulfill({ json: { tv } }));
  const observe = () => page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  const requests: string[] = [];
  page.on("request", request => {
    const url = new URL(request.url());
    if (url.pathname === "/watch" || url.hostname.endsWith("twitch.tv")) requests.push(url.href);
  });
  await page.goto("/api/auth/dev?" + new URLSearchParams({
    name: "New Spectator", steamId: "76561190000991999", redirect: "/how-it-works",
  }));
  const header = page.getByRole("banner");
  const guide = header.locator('a[href="/watch"]').first();
  const badge = header.locator("[data-tv-live]");
  const trigger = header.getByRole("button", { name: "Who's live" });
  const menu = header.getByRole("navigation", { name: "Live channels" });
  const caster = menu.getByRole("link", { name: "@" + match.login });
  const player = menu.getByRole("link", { name: "@" + pub.login });
  const series = "/watch?match=series_1&channel=match_cast";
  await expect(badge).toHaveAttribute("href", "/watch");
  await expect(badge).toHaveAttribute("data-tv-live", "2");
  await expect(guide).toHaveAccessibleName(`${LEAGUE_CONFIG.name} TV · 2 channels live`);
  await expect(guide).toHaveText(`${LEAGUE_CONFIG.name} TV`);
  await expect(trigger.locator(".bg-danger")).toBeVisible();
  await trigger.press("Enter");
  await expect(menu).toBeVisible();
  await expect(caster).toHaveAttribute("href", series);
  await expect(player).toHaveAttribute("href", "/watch?channel=" + pub.login);
  await caster.focus();
  await page.keyboard.press("Escape");
  await expect(trigger).toBeFocused();
  await expect(menu).toHaveCount(0);

  // Keep both actions available alongside the bell, account, jump and search.
  await page.setViewportSize({ width: 320, height: 740 });
  await page.evaluate(() => window.scrollTo({ top: 750, behavior: "instant" }));
  await expect(header.getByRole("button", { name: /Jump to section/ })).toBeVisible();
  await trigger.click();
  await expect(menu).toBeInViewport({ ratio: 0.99 });
  await expect(badge).toBeInViewport();
  await expect(trigger.locator(".bg-danger")).toBeInViewport();
  await expectNoHorizontalOverflow(page, "live menu on a phone");
  await header.getByRole("button", { name: /Account —/ }).click();
  await expect(menu).toHaveCount(0);
  await trigger.click();
  await expect(header.getByRole("navigation", { name: "Account" })).toHaveCount(0);
  await expect(menu).toBeVisible();
  expect(requests).toEqual([]);

  // New observations update an open menu, then retire it with the last link.
  tv = [pub];
  await observe();
  await expect(caster).toHaveCount(0);
  await expect(player).toBeVisible();
  tv = [];
  await observe();
  await expect(menu).toHaveCount(0);
  await expect(trigger).toHaveCount(0);
  await expect(badge).toHaveCount(0);
  await expect(guide).toBeInViewport();
  await expect(guide).toHaveAccessibleName(`${LEAGUE_CONFIG.name} TV`);
  await guide.click();
  await expect(page).toHaveURL("/watch");
  await expect(guide).toHaveAttribute("aria-current", "page");
  await page.goBack();
  await expect(page).toHaveURL("/how-it-works");
  tv = [match];
  await observe();
  await expect(trigger).toHaveAttribute("aria-expanded", "false");
  await trigger.click();
  await caster.click();
  await expect(page).toHaveURL(series);
  await expect(menu).toHaveCount(0);
  await expect(page.locator("#main iframe")).toHaveCount(0);
  check();
});
