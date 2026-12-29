import { test, expect } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { mkdir } from "node:fs/promises";
import path from "node:path";
import { expectNoHorizontalOverflow, untilHydrated } from "../e2e-mid/helpers";
import { gradeGame } from "../src/lib/player-grades";

// Explicitly pinned to Playwright's disposable database, never an .env URL.
const db = new PrismaClient({
  datasources: { db: { url: `file:${path.resolve("prisma/e2e.db")}` } },
});
const prefix = "e2e-inhouse-history-";
const lobbyId = (index: number) => `${prefix}game-${index}`;

async function invalidateResults() {
  await db.setting.upsert({
    where: { key: "resultChangedAt" },
    create: { key: "resultChangedAt", value: String(Date.now()) },
    update: { value: String(Date.now()) },
  });
}

/** Grade a fixture box score the way applyResult does (no MMR baseline). */
function graded<
  T extends {
    userId: string;
    isRadiant: boolean;
    heroId: number;
    kills: number;
    deaths: number;
    assists: number;
  },
>(box: T[], winner: number) {
  const grades = gradeGame(box, {
    // Team 1 is always Radiant here.
    radiantWin: winner === 1,
    durationSecs: 2500,
    mmrByUser: new Map(),
    baseline: [],
  });
  return box.map((line, i) => ({ ...line, grade: grades[i] }));
}

async function cleanFixture() {
  await db.inhouseLobby.deleteMany({ where: { id: { startsWith: prefix } } });
  await db.user.deleteMany({ where: { id: { startsWith: prefix } } });
  await invalidateResults();
}

test("history retains pagination, shareable box scores, legacy rosters and admin void", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const seasonsBefore = await db.season.findMany({ orderBy: { id: "asc" } });
  await cleanFixture();
  try {
    const names = [
      "Ember",
      "Moonlight",
      "Storm",
      "Phoenix",
      "Oracle",
      "Wisp",
      "Winter",
      "Nova",
      "Echo",
      "Ancient Apparition With A Long Name",
    ];
    const users = [];
    for (const [index, name] of names.entries()) {
      users.push(
        await db.user.create({
          data: {
            id: `${prefix}player-${index}`,
            steamId: `7656119000000880${index}`,
            name,
          },
        }),
      );
    }
    for (let index = 0; index < 102; index++) {
      const createdAt = new Date(
        Date.now() - 7 * 86_400_000 + index * 3_600_000,
      );
      const team = (player: number) =>
        (player + (index % 3)) % 10 < 5 ? 1 : 2;
      const winner = index % 3 === 0 ? 2 : 1;
      const box = users.map((user, player) => ({
        userId: user.id,
        name: user.name,
        team: team(player),
        isRadiant: team(player) === 1,
        heroId: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10][player],
        kills: 12 - player,
        deaths: 3 + (player % 4),
        assists: 14 + player,
        netWorth: 24_000 - player * 1300,
        gpm: 680 - player * 25,
        lastHits: 340 - player * 20,
      }));
      await db.inhouseLobby.create({
        data: {
          id: lobbyId(index),
          status: "COMPLETED",
          winnerTeam: winner,
          radiantTeam: 1,
          dotaMatchId: String(8_990_000_000 + index),
          createdAt,
          startedAt: createdAt,
          completedAt:
            index === 101
              ? new Date()
              : new Date(createdAt.getTime() + 2500_000),
          matchStartTime: createdAt,
          durationSecs: 2500,
          radiantScore: 42,
          direScore: 31,
          // The newest game is graded the way applyResult grades one; the
          // rest are from before grades.
          boxScore:
            index === 100
              ? "[]"
              : JSON.stringify(index === 101 ? graded(box, winner) : box),
          eloDeltas: JSON.stringify(
            Object.fromEntries(
              users.map((user, player) => [
                user.id,
                team(player) === winner ? 25 : -25,
              ]),
            ),
          ),
          players: {
            create: users.map((user, player) => ({
              userId: user.id,
              team: team(player),
              // Ember (0) is always on team 1 and Wisp (5) always on team 2.
              isCaptain: player === 0 || player === 5,
              mmr: 4500 - player * 100,
            })),
          },
        },
      });
    }
    await invalidateResults();
    await page.request.post("/api/test/cache");

    await page.goto("/inhouse/history");
    await expect(page.getByText("Page 1 of 5")).toBeVisible();
    const history = page.getByRole("list", { name: "Completed inhouse games" });
    await expect(history.locator(":scope > li")).toHaveCount(25);
    // Rows name the sides after their captains; a signed-out visitor played
    // none of them, so no row says "You won" or "You lost".
    await expect(
      page
        .locator(`#result-${lobbyId(98)}`)
        .getByText("Ember's team beat Wisp's team"),
    ).toBeVisible();
    await expect(
      page
        .locator(`#result-${lobbyId(99)}`)
        .getByText("Wisp's team beat Ember's team"),
    ).toBeVisible();
    await expect(history.getByText(/^You (won|lost)$/)).toHaveCount(0);
    await expect(
      page.getByRole("button", { name: "void", exact: true }),
    ).toHaveCount(0);
    const dates = page.getByRole("combobox", { name: "Jump to a date on this page" });
    const [anchor] = await dates.selectOption({ index: 2 });
    await page.getByRole("button", { name: "Jump", exact: true }).click();
    await expect(page.locator(`#${anchor}`)).toBeFocused();
    await expect(page.locator(`#${anchor}`)).toBeInViewport();
    await expect(page).toHaveURL(new RegExp(`#${anchor}$`));
    await dates.selectOption({ label: "Games 11–20" });
    const browse = page.getByRole("navigation", { name: "Browse results" });
    await browse.getByRole("button", { name: "Jump", exact: true }).click();
    await expect(history.locator(":scope > li").nth(10)).toBeFocused();
    await expect(browse).toBeInViewport();
    await browse.getByRole("link", { name: /Filters/ }).click();
    await expect(page.locator("#history-search")).toBeInViewport();
    // A player can jump to an old result by match ID without knowing its page.
    const search = page.getByRole("search", { name: "Search inhouse games" });
    await search.getByRole("searchbox").fill("8990000000");
    await search.getByRole("button", { name: "Search" }).click();
    await expect(history.locator(":scope > li")).toHaveCount(1);
    await expect(history.locator(`#result-${lobbyId(0)}`)).toBeVisible();
    await expect(page.getByRole("link", { name: "1v1 duels" })).toHaveAttribute(
      "href", "/inhouse/history/duels?q=8990000000",
    );
    await page.getByRole("link", { name: "Clear filters" }).click();
    await expect(history.locator(":scope > li")).toHaveCount(25);
    // Games sit under the night they were played.
    await expect(history.getByRole("heading", { name: /^Night of / }).first()).toBeVisible();
    await page.goto("/inhouse/history?page=5");
    await expect(history.locator(":scope > li")).toHaveCount(2);
    await page
      .locator(`#result-${lobbyId(0)}`)
      .getByRole("link", { name: /^Open box score/ })
      .click();
    await expect(page).toHaveURL(new RegExp(`page=5&game=${lobbyId(0)}`));
    await expect(
      page.getByText("Elo changes shown as recorded when this result landed."),
    ).toBeVisible();

    // The same result must stay reachable after new games move it off page 1.
    await page.goto(`/inhouse/history?game=${lobbyId(0)}#result-${lobbyId(0)}`);
    await expect(page.getByText("Linked game", { exact: true })).toBeVisible();
    const expanded = page.locator(`#result-${lobbyId(0)}`);
    await expect(
      expanded.getByRole("link", { name: "Full match on OpenDota" }),
    ).toHaveAttribute("href", "https://www.opendota.com/matches/8990000000");
    await expect(
      expanded.getByRole("link", { name: names[9], exact: true }),
    ).toBeVisible();

    for (const width of [375, 1440]) {
      await page.setViewportSize({ width, height: 1000 });
      expect(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
        ),
      ).toBeLessThanOrEqual(0);
      const directory = process.env.INHOUSE_UI_CAPTURE_DIR;
      if (directory) {
        await mkdir(directory, { recursive: true });
        await expanded.screenshot({
          path: path.join(directory, `history-${width}.png`),
        });
      }
    }
    await page.goto(`/inhouse/history?game=${lobbyId(100)}`);
    await expect(
      page.getByText(/The full box score is unavailable/),
    ).toBeVisible();
    await expect(
      page
        .locator(`#result-${lobbyId(100)}`)
        .getByRole("link", { name: names[9], exact: true }),
    ).toBeVisible();

    // A graded game: every player's grade, the awards, and how a grade was made.
    await page.goto(`/inhouse/history?game=${lobbyId(101)}`);
    const gradedGame = page.locator(`#result-${lobbyId(101)}`);
    // Graded before the replay was parsed: every chip says it is early.
    await expect(
      gradedGame.getByRole("img", { name: /^Early grade .+ out of 100$/ }),
    ).toHaveCount(11); // ten lines, plus the MVP's chip in the row summary
    await expect(gradedGame.getByText("Early grades", { exact: true })).toBeVisible();
    await expect(gradedGame.getByText("MVP", { exact: true }).first()).toBeVisible();
    const firstBreakdown = gradedGame.getByText("How this grade was made").first();
    await firstBreakdown.click();
    await expect(gradedGame.getByText("This game", { exact: true }).first()).toBeVisible();
    await expect(
      gradedGame.getByText(/OpenDota hadn’t parsed the replay/).first(),
    ).toBeVisible();
    await page.getByText("How post-game grades and the MVP work").click();
    await expect(page.getByText(/Every player gets a grade out of 100/)).toBeVisible();
    // A game from before grades shows none.
    await page.goto(`/inhouse/history?game=${lobbyId(0)}`);
    await expect(
      page
        .locator(`#result-${lobbyId(0)}`)
        .getByRole("img", { name: /grade .+ out of 100/i }),
    ).toHaveCount(0);

    await page.goto("/inhouse#inhouse-ladder");
    const ladder = page.getByRole("region", { name: "Inhouse ladder" });
    await expect(ladder.getByText("102 games played")).toBeVisible();
    const findPlayer = ladder.getByRole("searchbox");
    await untilHydrated(page, findPlayer);
    const ember = ladder.locator("tbody tr").filter({ hasText: "Ember" });
    const originalRank = await ember.locator("td").first().textContent();
    await ladder.getByRole("combobox", { name: /Sort/ }).selectOption("name");
    const first = ladder.locator("tbody tr").first();
    await expect(first).toContainText("Ancient Apparition");
    // A table can fit the viewport while sharing the player's space with
    // invisible columns. Check the actual room for a multi-word name.
    for (const width of [320, 390, 430, 768]) {
      await page.setViewportSize({ width, height: 844 });
      const cell = first.getByRole("rowheader");
      await expect(cell).toBeVisible();
      expect((await cell.boundingBox())!.width).toBeGreaterThanOrEqual(100);
      const name = cell.getByText(names.at(-1)!, { exact: true });
      await expect(name).toBeVisible();
      expect(await name.evaluate((el) => el.getClientRects().length)).toBeLessThanOrEqual(
        width === 320 ? 4 : 2,
      );
      await expectNoHorizontalOverflow(page, `inhouse ladder at ${width}px`);
    }
    await expect(ember.locator("td").first()).toHaveText(originalRank!);
    await findPlayer.fill("ember");
    await expect(ladder.locator("tbody tr")).toHaveCount(1);
    await expect(ladder.locator("tbody tr")).toContainText("Ember");
    await ladder.getByRole("button", { name: "Clear", exact: true }).click();
    await expect(ladder.locator("tbody tr")).toHaveCount(10);
    await ladder.getByRole("combobox", { name: /Sort/ }).selectOption("rank");
    await page.setViewportSize({ width: 390, height: 844 });
    // The room, the results and the setup help are a tab each, and Back or a
    // reload returns to the one that was open.
    const tabs = page.getByRole("tablist", { name: "Inhouse" });
    await tabs.getByRole("tab", { name: "Queue" }).click();
    await expect(page.locator("#live-room")).toBeInViewport();
    await expect(ladder).toBeHidden();
    await tabs.getByRole("tab", { name: "Results" }).click();
    await expect(page.locator("#recent-inhouse")).toBeInViewport();
    await tabs.getByRole("tab", { name: "Help" }).click();
    await expect(page.locator("#opendota-setup")).toBeInViewport();
    await tabs.getByRole("tab", { name: "Ladder" }).click();
    await expect(ladder).toBeInViewport();
    await page.setViewportSize({ width: 1440, height: 900 });
    const directory = process.env.INHOUSE_UI_CAPTURE_DIR;
    if (directory)
      await ladder.screenshot({
        path: path.join(directory, "ladder-1440.png"),
      });

    // Saving is a browser preference. A saved-only list keeps the official
    // rank and can jump straight back to that player's place in the field.
    const save = ember.getByRole("button", { name: "Follow Ember", exact: true });
    const saved = ladder.getByRole("button", { name: /^Show players you follow on / });
    const detailsButton = ember.getByRole("button", { name: "Ladder details for Ember" });
    await save.click();
    await expect(save).toHaveAttribute("aria-pressed", "true");
    await page.reload();
    await page.setViewportSize({ width: 768, height: 1024 });
    await saved.click();
    await expect(ladder.locator("tbody tr")).toHaveCount(1);
    await expect(ember.locator("td").first()).toHaveText(originalRank!);
    await expectNoHorizontalOverflow(page, "saved ladder at tablet width");
    await detailsButton.click();
    const details = page.getByRole("dialog", { name: "Ladder details for Ember" });
    await expect(details).toContainText(/Elo (ahead of|behind) #|Same Elo as #/);
    await details.getByRole("button", { name: /After game 3,/ }).click();
    await expect(details.getByText(/Game 3 · .* Elo/)).toBeVisible();
    await page.keyboard.press("ArrowLeft");
    await expect(details.getByRole("button", { name: /After game 2,/ })).toBeFocused();
    await details.getByRole("button", { name: "Show on ladder" }).click();
    await expect(saved).toHaveAttribute("aria-pressed", "false");
    await expect(detailsButton).toBeFocused();
    await expect(detailsButton).toBeInViewport();
    await save.click();
    await expect(saved).toHaveCount(0);
    await page.setViewportSize({ width: 1440, height: 900 });
    await detailsButton.click();
    await details.getByRole("link", { name: /All 5v5 games/ }).click();
    await expect(page.getByText("Games with Ember")).toBeVisible();
    await expect(page.getByText("Ember won").first()).toBeVisible();
    await expect(page.getByText("Ember lost").first()).toBeVisible();
    // Let the queue above the ladder load *after* the initial return. Its
    // final height must not push the selected player below the viewport.
    let showRoom!: () => void;
    const ready = new Promise<void>((resolve) => { showRoom = resolve; });
    await page.route("**/api/inhouse", async (route) => {
      await ready;
      await route.continue();
    }, { times: 1 });
    try {
      await page.getByRole("link", { name: "Back to ladder" }).click();
      await expect(detailsButton).toBeFocused();
    } finally {
      showRoom();
    }
    await expect(page.locator('#live-room [aria-label="Inhouse progress"]')).toBeAttached();
    await expect(ladder).toBeInViewport();
    await expect(detailsButton).toBeInViewport();
    await expect(ember).toHaveAttribute("id", "inhouse-ladder-row");

    await page.goto(
      `/api/auth/dev?name=History+Admin&steamId=76561190000008899&admin=1&redirect=${encodeURIComponent(`/inhouse/history?game=${lobbyId(0)}`)}`,
    );
    page.on("dialog", (dialog) => dialog.accept());
    await page
      .locator(`#result-${lobbyId(0)}`)
      .getByRole("button", { name: "void", exact: true })
      .click();
    await expect(
      page.getByText(/Result voided — the ladder recalculates/),
    ).toBeVisible();
    await expect(page.locator(`#result-${lobbyId(0)}`)).toHaveCount(0);
    // Admins see the voided lobby in the failed list, with the match id the
    // void cleared from the lobby itself.
    await expect(
      page
        .getByRole("list", { name: "Recent failed inhouse lobbies" })
        .getByText("Result voided by admin History Admin (match 8990000000)"),
    ).toBeVisible();
    expect(
      (await db.inhouseLobby.findUniqueOrThrow({ where: { id: lobbyId(0) } }))
        .status,
    ).toBe("CANCELLED");
    await page.goto("/inhouse#inhouse-ladder");
    await expect(ladder.getByText("101 games played")).toBeVisible();

    // The room's separate API void must refresh server-rendered standings,
    // even though its active lobby stays null before and after the action.
    await page.goto(
      "/api/auth/dev?name=Ember&steamId=76561190000008800&admin=1&redirect=/inhouse",
    );
    await tabs.getByRole("tab", { name: "Ladder" }).click();
    await expect(ladder.getByText("101 games played")).toBeVisible();
    await tabs.getByRole("tab", { name: /^(Queue|Game)/ }).click();
    await page
      .getByRole("button", { name: "Void the last result", exact: true })
      .click();
    await expect(
      page.getByText("Result voided. Elo recalculated", { exact: true }),
    ).toBeVisible();
    await tabs.getByRole("tab", { name: "Ladder" }).click();
    await expect(ladder.getByText("100 games played")).toBeVisible();
    expect(
      (await db.inhouseLobby.findUniqueOrThrow({ where: { id: lobbyId(101) } }))
        .status,
    ).toBe("CANCELLED");

    // Signed in as Ember, who played every game on team 1, each row says how
    // it went for them. Filter to shared games with another player.
    await page.goto("/inhouse/history?q=moonlight&mine=1");
    await expect(search.getByRole("checkbox", { name: "My games only" })).toBeChecked();
    await expect(
      page.locator(`#result-${lobbyId(98)}`).getByText("You won", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      page.locator(`#result-${lobbyId(99)}`).getByText("You lost", {
        exact: true,
      }),
    ).toBeVisible();
    expect(await db.season.findMany({ orderBy: { id: "asc" } })).toEqual(
      seasonsBefore,
    );
    expect(errors).toEqual([]);
  } finally {
    await cleanFixture();
    // Fence the inhouse room's snapshot too (the route publishes a new room
    // version): the rows written and deleted here bypassed the services.
    await page.request.post("/api/test/cache");
    await db.$disconnect();
  }
});
