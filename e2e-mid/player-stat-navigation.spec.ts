import { randomUUID } from "node:crypto";
import path from "node:path";
import { PrismaClient } from "@prisma/client";
import { expect, test } from "@playwright/test";
import { MID_DB_URL } from "../playwright.midseason.config";
import { expectNoHorizontalOverflow, trackPageErrors, untilHydrated } from "./helpers";

test("a shared pool roster survives reload and works from the phone filter sheet", async ({ page }) => {
  const clean = trackPageErrors(page);
  // The midseason fixture has rosters without registrations. Only add
  // temporary signups for unregistered members in this suite's SQLite file.
  expect(MID_DB_URL).toBe(`file:${path.resolve(__dirname, "../prisma/e2e-fixture.db")}`);
  const db = new PrismaClient({ datasources: { db: { url: MID_DB_URL } } });
  try {
    const season = await db.season.findFirstOrThrow({
      where: { isActive: true, status: "REGULAR_SEASON", name: "Season 9 (fixture)" },
      select: { id: true },
    });
    const rosters = await db.team.findMany({
      where: { seasonId: season.id },
      orderBy: { draftOrder: "asc" },
      select: {
        id: true,
        name: true,
        members: {
          where: { user: { registrations: { none: { seasonId: season.id } } } },
          select: { userId: true },
          orderBy: { id: "asc" },
          take: 2,
        },
      },
    });
    const [first, second] = rosters.filter((team) => team.members.length === 2);
    if (!second) throw new Error("Expected two fixture rosters with unregistered members.");
    const [carry, support, opponent] = [first.members[0], first.members[1], second.members[0]];
    const signups = [carry, support, opponent].map(({ userId }, i) => ({
      id: `e2e-pool-${randomUUID()}`,
      seasonId: season.id,
      userId,
      status: "ACTIVE",
      type: "PLAYER",
      mmr: [3800, 2900, 3400][i],
      roles: ["1,2", "4,5", "1"][i],
      favoriteHeroes: ["Juggernaut", "Lion", "Luna"][i],
    }));
    await db.registration.createMany({ data: signups });
    try {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto("/players");
      const team = page.getByRole("combobox", { name: "Filter by team" });
      const pool = page.getByRole("list", { name: "Player pool", exact: true });
      const profile = ({ userId }: { userId: string }) => pool.locator(`a[href="/players/${userId}"]`);
      await untilHydrated(page, team);
      await expect(profile(opponent)).toBeVisible();
      await team.selectOption(first.id);
      await expect(profile(carry)).toBeVisible();
      await expect(profile(support)).toBeVisible();
      await expect(profile(opponent)).toHaveCount(0);
      const topProfile = pool.locator('a[href^="/players/"]').first();
      await page.getByRole("button", { name: "Sort by lowest signup MMR" }).click();
      await expect(topProfile).toHaveAttribute("href", `/players/${support.userId}`);
      await expect(page.getByRole("combobox", { name: "Sort players" })).toHaveValue("mmr-low");
      await page.getByRole("button", { name: "Sort by highest signup MMR" }).click();
      await expect(topProfile).toHaveAttribute("href", `/players/${carry.userId}`);
      await page.getByRole("button", { name: "Position 1 — Carry" }).click();
      await expect(profile(support)).toHaveCount(0);
      await expect(page).toHaveURL(new RegExp(`/players\\?pos=1&team=${first.id}$`));
      await page.reload();
      await untilHydrated(page, team);
      await expect(team).toHaveValue(first.id);
      await expect(profile(carry)).toBeVisible();
      await expect(profile(support)).toHaveCount(0);
      await expect(profile(opponent)).toHaveCount(0);

      await page.setViewportSize({ width: 390, height: 844 });
      await page.getByRole("button", { name: /^Filters/ }).click();
      const sheet = page.getByRole("dialog", { name: "More filters" });
      const soft = sheet.getByRole("button", { name: "Position 4 — Soft Support" });
      await soft.click();
      await expect(soft).toHaveAttribute("aria-pressed", "true");
      await soft.click();
      await sheet.getByRole("combobox", { name: "Filter by team" }).selectOption(second.id);
      await sheet.getByRole("button", { name: /^Show [1-9]/ }).click();
      await expect(profile(opponent)).toBeVisible();
      await expect(profile(carry)).toHaveCount(0);
      await expectNoHorizontalOverflow(page, "roster filter on a phone");
      await page.getByRole("button", { name: `Remove team filter for ${second.name}` }).click();
      await expect(profile(carry)).toBeVisible();
      await expect(profile(support)).toHaveCount(0);
      const search = page.getByRole("searchbox", { name: "Search players or heroes" });
      await search.fill("Juggernaut");
      await expect(profile(carry)).toBeVisible();
      await expect(profile(opponent)).toHaveCount(0);
      await search.press("Escape");
      await expect(search).toHaveValue("");
      await expect(profile(opponent)).toBeVisible();
      await page.getByRole("button", { name: "Clear filters", exact: true }).click();
      await expect(profile(support)).toBeVisible();
      await expect(page).toHaveURL(/\/players$/);
      await search.fill("Juggernaut");
      const card = pool.getByRole("button", { name: /^Scouting for / }).first();
      await card.click();
      const full = pool.getByRole("link", { name: /Full profile/ });
      await full.click();
      const back = page.getByRole("link", { name: "← All players", exact: true });
      await expect(back).toHaveAttribute("href", /[?&]scout=/);
      await back.click();
      await expect(search).toHaveValue("Juggernaut");
      await expect(card).toHaveAttribute("aria-expanded", "true");
      await expect(full).toBeFocused();
      clean();
    } finally {
      await db.registration.deleteMany({
        where: { seasonId: season.id, id: { in: signups.map(({ id }) => id) } },
      });
    }
  } finally {
    await db.$disconnect();
  }
});

test("the comparison boxes search by name, keep the first player and swap the matchup", async ({ page }) => {
  const clean = trackPageErrors(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/players/compare");
  const first = page.getByRole("combobox", { name: "Player A" });
  const second = page.getByRole("combobox", { name: "Player B" });
  const options = page.getByRole("option");
  await untilHydrated(page, first);
  await first.click();
  const [a, b] = await options.evaluateAll((nodes) =>
    nodes.slice(0, 2).map((node) => ({
      name: node.lastElementChild!.textContent!.trim(),
      id: (node as HTMLElement).dataset.player!,
    })),
  );
  await first.fill("nobody-has-this-name");
  await expect(page.getByText("No player matches “nobody-has-this-name”.")).toBeVisible();
  await first.fill(a.name);
  await first.press("Enter");
  await expect(first).toHaveValue(a.name);
  // The keyboard moves on, and the first player can't be picked again.
  await expect(second).toBeFocused();
  await expect(options.first()).toBeVisible();
  await expect(page.locator(`[role="option"][data-player="${a.id}"]`)).toHaveCount(0);
  await second.press("Escape");
  await expect(options).toHaveCount(0);
  await second.fill(b.name);
  await page.locator(`[role="option"][data-player="${b.id}"]`).click();
  await expect(page).toHaveURL(new RegExp(`a=${a.id}&b=${b.id}$`));
  await page.getByRole("button", { name: "Swap players" }).click();
  await expect(page).toHaveURL(new RegExp(`a=${b.id}&b=${a.id}$`));
  await page.goBack();
  await expect(first).toHaveValue(a.name);
  await expect(second).toHaveValue(b.name);
  await page.getByRole("link", { name: "Career stats", exact: true }).click();
  await expect(page.locator("#compare-careers")).toBeInViewport();
  await page.locator('a[href="#compare-heroes"]').click();
  await expect(page.locator("#compare-heroes")).toBeInViewport();
  await expectNoHorizontalOverflow(page, "compare after swapping");
  clean();
});

test("a rankings link keeps the team and stat, and clearing keeps the stat", async ({ page }) => {
  const clean = trackPageErrors(page);
  await page.goto("/leaders?stat=killsPerGame");
  await page.getByRole("link", { name: "Jump to rankings" }).click();
  const rankings = page.locator("#rankings");
  const team = rankings.getByRole("combobox", { name: "Team" });
  await untilHydrated(page, team);
  const [name] = await team.selectOption({ index: 1 });
  await expect.poll(() => new URL(page.url()).searchParams.get("team")).toBe(name);
  await page.reload();
  await untilHydrated(page, team);
  await expect(team).toHaveValue(name);
  await rankings.getByRole("searchbox").fill("nobody-has-this-name");
  await expect(rankings.getByText(/No player matches/)).toBeVisible();
  await rankings.getByRole("button", { name: "Clear filters" }).click();
  await expect(team).toHaveValue("");
  await expect(rankings.getByRole("searchbox")).toHaveValue("");
  await expect(page).toHaveURL(/\/leaders\?stat=killsPerGame#rankings$/);
  clean();
});

test("hero rankings reverse and the game log narrows to a result or player", async ({ page }) => {
  const clean = trackPageErrors(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/meta");
  const table = page.getByRole("table");
  await untilHydrated(page, table);
  await table.getByRole("button", { name: "Picks" }).click();
  await expect(table.getByRole("columnheader", { name: "Picks" })).toHaveAttribute("aria-sort", "ascending");
  // The first twenty show until the rest are asked for; a search finds any.
  const more = page.getByRole("button", { name: /^Show all \d+ heroes$/ });
  await expect(table.locator("tbody tr")).toHaveCount(20);
  await more.click();
  await expect(page).toHaveURL(/[?&]all=1/);
  await expect.poll(() => table.locator("tbody tr").count()).toBeGreaterThan(20);
  const counts = await table.locator("tbody tr td:first-of-type").evaluateAll((cells) =>
    cells.map((cell) => Number(cell.textContent?.trim())),
  );
  expect(counts).toEqual([...counts].sort((a, b) => a - b));
  await table.getByRole("link", { name: "Bloodseeker", exact: true }).click();
  await page.locator('a[href="#hero-games"]').click();
  const games = page.locator("#hero-games");
  const results = games.getByRole("combobox", { name: "Game result" });
  await untilHydrated(page, results);
  const all = await games.getByRole("listitem").count();
  await results.selectOption("win");
  await expect(games.getByText("Loss", { exact: true })).toHaveCount(0);
  await expect(games.getByText("Win", { exact: true }).first()).toBeVisible();
  await games.getByRole("button", { name: "Clear filters" }).click();
  await expect(games.getByRole("listitem")).toHaveCount(all);
  const [player] = await games.getByRole("combobox", { name: "Games by player" }).selectOption({ index: 1 });
  await expect(games.locator('a[href^="/players/"]').first()).toHaveAttribute("href", `/players/${player}`);
  await expect(games.getByRole("link", { name: "Match", exact: true }).first()).toHaveAttribute("href", /^\/matches\/[^#]+#game-.+/);
  await expectNoHorizontalOverflow(page, "hero game filters");
  clean();
});

test("record holders and the following marks link to their hero and box score", async ({ page }) => {
  const clean = trackPageErrors(page);
  await page.goto("/records");
  const records = page.getByRole("region", { name: "Player records" });
  const toggle = records.getByRole("button", { name: "Show the next best: Most kills", exact: true });
  await untilHydrated(page, toggle);
  await toggle.click();
  const following = records.getByRole("list", { name: "Next best: Most kills", exact: true });
  for (const list of [records, following]) {
    await expect(list.locator('a[href^="/meta/"]').first()).toBeVisible();
    await expect(list.getByRole("link", { name: "Match →" }).first()).toHaveAttribute("href", /^\/matches\/[^#]+#game-.+/);
  }
  await records.locator('a[href^="/players/"]').first().click();
  const games = page.getByRole("group", { name: "Recent league games, newest first" });
  const latest = games.getByRole("link", { name: /^Latest game/ });
  await expect(latest).toHaveAttribute("href", /^\/matches\/[^#]+#game-.+/);
  const gameLink = await latest.getAttribute("href");
  await page.getByRole("navigation", { name: "Player pages" }).getByRole("link", { name: "Games" }).click();
  await expect(page.locator("#player-matches")).toContainText(/\d+ series · \d+W \d+L in games/);
  await expect(page.locator(`#player-matches a[href="${gameLink}"]`)).toBeVisible();
  await page.getByRole("navigation", { name: "Player pages" }).getByRole("link", { name: "Overview" }).click();
  await latest.click();
  await expect(page).toHaveURL((url) => url.pathname + url.hash === gameLink);
  clean();
});
