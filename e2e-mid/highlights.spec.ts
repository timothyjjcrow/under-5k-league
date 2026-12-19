import path from "node:path";
import { createServer } from "node:http";
import { once } from "node:events";
import { PrismaClient } from "@prisma/client";
import { test, expect } from "@playwright/test";
import { MID_DB_URL, MID_CLIP_PORT } from "../playwright.midseason.config";
import { expectNoHorizontalOverflow, trackPageErrors, untilHydrated } from "./helpers";

const db = new PrismaClient({ datasources: { db: { url: MID_DB_URL } } });
test.afterAll(async () => { await db.$disconnect(); });

test("approved Twitch clips can be voted on, grouped by play and withdrawn", async ({ page, browser, baseURL }) => {
  test.setTimeout(150_000);
  expect(MID_DB_URL).toBe(`file:${path.resolve(__dirname, "../prisma/e2e-fixture.db")}`);
  const titles = new Map([["ClipE2eOne", "Roshan steal"], ["ClipE2eTwo", "Roshan from mid"]]);
  const match = await db.match.findFirstOrThrow({ where: { season: { isActive: true }, status: "LIVE" } });
  const player = await db.user.findUniqueOrThrow({ where: { steamId: "76561190000991003" } });
  const twitch = createServer((req, res) => {
    const url = new URL(req.url!, "http://127.0.0.1");
    res.setHeader("content-type", "application/json");
    if (url.pathname === "/oauth2/token") {
      res.end(JSON.stringify({ access_token: "fixture", expires_in: 3600 }));
      return;
    }
    const id = url.searchParams.get("id") ?? "";
    if (url.pathname === "/helix/clips" && titles.has(id) && req.headers.authorization === "Bearer fixture") {
      res.end(JSON.stringify({ data: [{ id, game_id: "29595", title: titles.get(id),
        duration: 26.3, broadcaster_name: "FixtureCaster", creator_name: "FixtureFan" }] }));
      return;
    }
    res.writeHead(404);
    res.end("{}");
  });
  const guest = await browser.newPage({ baseURL });
  const admin = await browser.newPage({ baseURL });
  const checks = [page, guest, admin].map(trackPageErrors);
  const form = page.locator("#main #highlights");
  const panel = admin.locator("#main #adm-highlights");
  const gallery = guest.locator("#main");
  const game = "/matches/" + match.id + "#highlights";
  const review = "/admin/discord?clips=pending#adm-highlights";
  const ids = { clipId: { in: [...titles.keys()] } };
  try {
    twitch.listen(MID_CLIP_PORT, "127.0.0.1");
    await once(twitch, "listening");
    await guest.route("https://clips.twitch.tv/**", (route) => route.fulfill({ contentType: "text/html", body: "Clip" }));
    await page.route("https://clips.twitch.tv/**", (route) => route.fulfill({ contentType: "text/html", body: "Preview" }));
    await page.goto("/api/auth/dev?" + new URLSearchParams({ steamId: player.steamId, name: player.name, redirect: game }));
    const input = form.locator('input[name="url"]');
    await untilHydrated(page, input);
    await input.fill("https://example.com/video");
    await expect(form.getByText("Preview before submitting")).toHaveCount(0);
    await form.getByRole("button", { name: "Submit clip" }).click();
    await expect(form).toContainText("Paste a Twitch clip link");
    await input.fill("https://clips.twitch.tv/ClipE2eOne?tracking=off");
    const preview = form.locator('iframe[title*="Your clip preview"]');
    await expect(form.getByText("Preview before submitting")).toBeVisible();
    await expect(preview).toHaveCount(0);
    await form.getByRole("button", { name: /Play clip/ }).click();
    await expect(preview).toHaveAttribute("src", /embed\?clip=ClipE2eOne&parent=localhost&autoplay=true$/);
    await expect(form.getByText("Your clips awaiting review")).toHaveCount(0);
    await form.locator('[name="clock"]').fill("23:04");
    await form.locator('[name="playerId"]').selectOption({ index: 1 });
    const tagged = await form.locator('[name="playerId"]').inputValue();
    await form.getByRole("button", { name: "Submit clip" }).click();
    await expect(form).toContainText("Your clips awaiting review");
    await expect(form.getByText("Preview before submitting")).toHaveCount(0);
    await expect(form).toContainText("Roshan steal");
    await guest.goto(game);
    await expect(guest.locator("#highlights")).not.toContainText("Roshan steal");
    await guest.goto("/highlights");
    await expect(gallery).toContainText("No clips yet");

    await admin.goto("/api/auth/dev?" + new URLSearchParams({ name: "Clip reviewer",
      steamId: "76561190000996401", admin: "1", redirect: review }));
    async function approve(title: string) {
      const row = panel.getByRole("listitem").filter({ hasText: title });
      const approve = row.getByRole("button", { name: "Approve", exact: true });
      await untilHydrated(admin, approve);
      await approve.click();
      await expect(row).toHaveCount(0);
    }
    await approve("Roshan steal");
    await guest.reload();
    await expect(gallery).toContainText("Roshan steal");
    await expect(gallery).toContainText("23:04");
    const formats = gallery.getByRole("navigation", { name: "Replay format" });
    await expect(formats.getByRole("link", { name: "Clips" })).toHaveAttribute("aria-current", "page");
    await gallery.getByRole("button", { name: "Hide scores", exact: true }).click();
    await expect(gallery).not.toContainText("Roshan steal");
    await gallery.getByRole("button", { name: "Show scores", exact: true }).click();
    await gallery.locator("summary").filter({ hasText: /Filters ·/ }).click();
    await gallery.getByRole("combobox", { name: "Team", exact: true }).selectOption(match.homeTeamId);
    await gallery.getByRole("combobox", { name: "Game", exact: true }).selectOption("1");
    await gallery.getByRole("button", { name: "Apply filters" }).click();
    await expect(guest).toHaveURL(/\/watch\/archive\?[^#]*type=clips.*game=1/);
    await expect(gallery).toContainText("Roshan steal");
    await expect(formats.getByRole("link", { name: "Full games" })).toHaveAttribute("href",
      "/watch/archive?season=" + match.seasonId + "&team=" + match.homeTeamId);
    await expect(gallery.getByRole("link", { name: "Sign in to vote" })).toBeVisible();
    const frame = gallery.locator('iframe[src*="clips.twitch.tv"]');
    await expect(frame).toHaveCount(0);
    await gallery.getByRole("button", { name: /Play clip/ }).click();
    await expect(frame).toHaveAttribute("src", /embed\?clip=ClipE2eOne&parent=localhost&autoplay=true/);
    await guest.setViewportSize({ width: 375, height: 740 });
    await expect(frame).toHaveCount(0);
    await expect(gallery.getByRole("link", { name: /Watch on Twitch/ })).toHaveAttribute("href", "https://clips.twitch.tv/ClipE2eOne");
    await expectNoHorizontalOverflow(guest, "highlights");
    await page.goto("/highlights?player=" + tagged);
    await page.locator("#main").getByRole("link", { name: "Clips", exact: true }).click();
    await expect(page).toHaveURL("/watch/archive?type=clips&player=" + tagged);
    const vote = page.getByRole("button", { name: "Upvote" });
    await untilHydrated(page, vote);
    await vote.click();
    await expect(page.locator("#main")).toContainText("1 vote");
    await page.getByRole("button", { name: "Undo vote" }).click();
    await expect(page.locator("#main")).toContainText("0 votes");
    await vote.click();
    await expect(page.locator("#main")).toContainText("1 vote");
    await page.getByRole("link", { name: "Add angle" }).click();
    await expect(form).toContainText("Another angle of");
    await input.fill("https://www.twitch.tv/fixture/clip/ClipE2eTwo");
    await form.getByRole("button", { name: "Submit angle" }).click();
    await expect(form).toContainText("Roshan from mid");
    await admin.reload();
    await approve("Roshan from mid");
    await guest.goto("/highlights?season=" + match.seasonId + "&week=" + match.week + "&phase=" + match.phase);
    const reel = gallery.locator("#weekly-reel");
    await gallery.getByRole("link", { name: "Watch weekly reel" }).click();
    // Two approved viewpoints of the same play occupy a single slot.
    await expect(reel).toHaveAttribute("data-reel-size", "1");
    await expect(reel.getByRole("link", { name: "Watch on Twitch" })).toHaveAttribute("href", "https://clips.twitch.tv/ClipE2eOne");
    await expectNoHorizontalOverflow(guest, "mobile highlight reel");
    await guest.setViewportSize({ width: 1200, height: 900 });
    await expect(frame).toHaveCount(0);
    await reel.getByRole("button", { name: "▶ Play highlight" }).click();
    await expect(frame).toHaveCount(1);
    await expect(frame).toHaveAttribute("src", /embed\?clip=ClipE2eOne&parent=localhost&autoplay=true/);
    await reel.getByRole("button", { name: "Stop" }).click();
    await expect(frame).toHaveCount(0);
    await reel.getByRole("link", { name: "All clips" }).click();
    await guest.setViewportSize({ width: 375, height: 740 });
    if (match.phase === "REGULAR") {
      await gallery.getByText("Submit a clip", { exact: true }).click();
      await expect(gallery.getByRole("link", { name: "Find another series" })).toHaveAttribute(
        "href", `/schedule?week=${match.week}&team=all#fixtures`,
      );
    }
    await gallery.getByRole("link", { name: "Newest" }).click();
    await expect(gallery.getByRole("link", { name: "Newest" })).toHaveAttribute("aria-current", "page");
    await gallery.getByRole("link", { name: "All weeks" }).click();
    await expect(gallery.getByRole("link", { name: "All weeks" })).toHaveAttribute("aria-current", "page");
    await expect(gallery.getByRole("link", { name: "Newest" })).toHaveAttribute("aria-current", "page");
    await gallery.getByRole("link", { name: "View 2 angles" }).first().click();
    await expect(gallery).toContainText("One play, every angle");
    await expect(gallery).toContainText("Roshan from mid");
    await expect(gallery).toContainText("Roshan steal");
    await expect(gallery.getByText(/23:04/)).toHaveCount(2);
    await expect(gallery.getByRole("link", { name: "View 2 angles" })).toHaveCount(0);
    await expect(gallery.getByRole("button", { name: "Copy link to “All angles”" })).toBeVisible();
    await expectNoHorizontalOverflow(guest, "highlight angles");
    await gallery.getByRole("link", { name: "All clips from this series" }).click();
    await expect(guest).toHaveURL(new RegExp("match=" + match.id));
    await expect(gallery.getByRole("link", { name: "Newest" })).toHaveAttribute("aria-current", "page");
    await guest.goto("/players/" + tagged);
    await expect(gallery.locator("#player-highlights")).toContainText("Roshan steal");
    if (match.phase === "REGULAR") {
      await guest.goto("/seasons/" + match.seasonId + "/weeks/" + match.week);
      await expect(gallery.locator("#week-clips")).toContainText("Roshan steal");
    }
    await page.goto("/highlights?match=" + match.id);
    page.once("dialog", (dialog) => dialog.accept());
    await page.locator("#main li").filter({ hasText: "Roshan from mid" }).getByRole("button", { name: "Withdraw" }).click();
    await expect(page.locator("#main")).not.toContainText("Roshan from mid");
    await admin.goto("/admin/discord?clips=approved#adm-highlights");
    admin.once("dialog", (dialog) => dialog.accept());
    const remove = panel.getByRole("button", { name: "Remove clip" });
    await untilHydrated(admin, remove);
    await remove.click();
    await expect(panel).not.toContainText("Roshan steal");
    await guest.goto("/highlights");
    await expect(gallery).toContainText("No clips yet");
    checks.forEach((check) => check());
  } finally {
    twitch.close();
    twitch.closeAllConnections();
    await guest.close();
    await admin.close();
    await db.highlight.deleteMany({ where: ids });
  }
});
