import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";
import { POSTSEASON_DB_URL } from "../playwright.postseason.config";
import {
  expectNoHorizontalOverflow,
  trackPageErrors,
  untilHydrated, openScheduleView
} from "../e2e-mid/helpers";

async function expectFinalTracker(
  page: import("@playwright/test").Page,
  qualified: string[],
  eliminated: string[],
) {
  await page.goto("/schedule");
  await openScheduleView(page, "Table");
  // The playoff race is a tab of the standings card; a click before
  // hydration is lost.
  const race = page.getByRole("tab", { name: "Playoff race", exact: true });
  await untilHydrated(page, race);
  await race.click();
  for (const [names, status] of [
    [qualified, "Qualified for playoffs"],
    [eliminated, "Eliminated"],
  ] as const) {
    for (const name of names) {
      const href = await page.getByRole("link", { name, exact: true }).first().getAttribute("href");
      expect(href).toMatch(/^\/teams\//);
      const teamId = href!.split("/").pop()!;
      const outlook = page.locator(`[data-testid="playoff-outlook"][data-team-id="${teamId}"]`).first();
      await expect(outlook.getByTestId("playoff-status")).toContainText(status);
      await expect(outlook).not.toContainText("Waiting on other results");
    }
  }
}

test("a tied playoff place requires a BO1 weekend before the bracket starts", async ({
  page,
}, testInfo) => {
  test.setTimeout(90_000);
  execFileSync(
    process.platform === "win32" ? "npx.cmd" : "npx",
    ["tsx", "test/fixtures/stage-tiebreaker.ts"],
    {
      cwd: process.cwd(),
      env: { ...process.env, DATABASE_URL: POSTSEASON_DB_URL },
      stdio: "pipe",
    },
  );
  expect((await page.request.post("/api/test/cache")).ok()).toBe(true);
  const assertNoErrors = trackPageErrors(page);
  page.on("dialog", (dialog) => dialog.accept());
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto("/api/auth/dev?name=Tiebreaker%20Admin&admin=1");
  await page.goto("/admin/matches#playoffs");
  const start = page.getByRole("button", {
    name: "Start playoffs",
    exact: true,
  });
  await expect(start).toBeDisabled();
  await page
    .getByRole("button", { name: "Schedule tiebreaker week", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Reset tiebreaker week", exact: true }),
  ).toBeVisible();
  await expect(start).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Schedule tiebreaker week", exact: true }),
  ).toHaveCount(0);
  const adminTiebreakers = page.locator("#adm-tiebreakers");
  await page.locator('a[href="#adm-tiebreakers"]').first().click();
  await expect(page).toHaveURL(/#adm-tiebreakers$/);
  const adminBracket = adminTiebreakers.getByTestId("tiebreaker-bracket");
  await expect(adminBracket).toHaveAttribute("data-format", "BO1_SINGLE_ELIMINATION");
  await expect(adminBracket.getByTestId("tiebreaker-game")).toHaveCount(1);
  await expect(adminTiebreakers.getByTestId("admin-tiebreaker-match")).toHaveCount(1);
  const manageSeries = adminBracket.getByRole("link", { name: "Manage game →", exact: true });
  const seriesTarget = await manageSeries.getAttribute("href");
  expect(seriesTarget).toMatch(/^#admin-tiebreaker-match-/);
  await manageSeries.click();
  await expect(page.locator(seriesTarget!).locator('input[name="homeScore"]')).toBeVisible();
  await expect(page.locator(seriesTarget!).getByLabel("Kickoff time", { exact: true })).toBeVisible();
  await expect(page.locator("#adm-schedule")).not.toContainText("Tiebreaker week · Week 6");
  await page
    .locator("#playoffs")
    .screenshot({ path: testInfo.outputPath("admin-tiebreaker-pending.png") });

  await page.goto("/schedule#tiebreakers");
  const extraWeek = page.locator("#tiebreakers");
  const bracket = extraWeek.getByTestId("tiebreaker-bracket");
  await expect(bracket).toHaveAttribute("data-format", "BO1_SINGLE_ELIMINATION");
  await expect(bracket.getByTestId("tiebreaker-game")).toHaveCount(1);
  const matchDetails = extraWeek.getByTestId("tiebreaker-match-details");
  await matchDetails.locator("summary").first().click();
  await expect(
    matchDetails.getByText("Tiebreaker week · Week 6 · Best of 1", {
      exact: true,
    }),
  ).toBeVisible();
  const match = bracket.locator('a[href^="/matches/"]');
  await expect(match).toHaveCount(1);
  const matchHref = await match.getAttribute("href");
  expect(matchHref).toBeTruthy();
  await extraWeek.screenshot({
    path: testInfo.outputPath("schedule-tiebreaker-pending.png"),
  });
  await page.setViewportSize({ width: 375, height: 812 });
  await expectNoHorizontalOverflow(page, "tiebreaker schedule");
  await page.goto("/");
  await expect(
    page.getByRole("heading", {
      name: "Tiebreaker week · Week 6",
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.getByText("Tiebreaker pending", { exact: true })).toHaveCount(2);
  await expectNoHorizontalOverflow(page, "tiebreaker dashboard");
  await page.screenshot({ path: testInfo.outputPath("home-tiebreaker-pending-mobile.png"), fullPage: true });
  await page.goto(matchHref!);
  await expect(
    page.getByText("Playoff tiebreaker · Best of 1.", { exact: true }),
  ).toBeVisible();

  await page.goto("/admin/matches#adm-tiebreakers");
  const result = adminTiebreakers
    .locator("details")
    .filter({
      has: page
        .locator("summary")
        .filter({ hasText: "Tiebreaker week · Week 6 · Best of 1" }),
    });
  await expect(result).toBeVisible();
  // The bracket's own link opens the game's row.
  await untilHydrated(page, page.locator("#adm-schedule summary").first());
  await adminBracket.getByRole("link", { name: "Manage game →", exact: true }).click();
  const form = result.locator('form:has(input[name="homeScore"])');
  const winnerName = (await form
    .locator('input[name="awayScore"]')
    .getAttribute("aria-label"))!.replace(/ series score$/, "");
  const loserName = (await form
    .locator('input[name="homeScore"]')
    .getAttribute("aria-label"))!.replace(/ series score$/, "");
  await form.locator('input[name="homeScore"]').fill("0");
  await form.locator('input[name="awayScore"]').fill("1");
  await form
    .getByRole("button", { name: "Save as final", exact: true })
    .click();
  await expect(start).toBeEnabled();
  await expect(
    page.getByText("The tiebreaker results have settled the playoff order.", {
      exact: false,
    }),
  ).toBeVisible();
  await expectNoHorizontalOverflow(page, "tiebreaker admin");
  await page.setViewportSize({ width: 1366, height: 900 });
  await page
    .locator("#playoffs")
    .screenshot({ path: testInfo.outputPath("admin-tiebreaker-resolved.png") });
  await expectFinalTracker(page, [winnerName], [loserName]);
  await page.goto("/admin/matches#playoffs");
  await start.click();
  // Once seeded, the card's repairs (Reset playoffs among them) fold into
  // "Fix the bracket" under the series.
  await expect(
    page.locator("#playoffs summary", { hasText: "Fix the bracket" }),
  ).toBeVisible();
  await page.goto("/schedule#playoff-bracket");
  await expect(
    page
      .locator("#playoff-bracket")
      .getByRole("heading", { name: "Playoff bracket", exact: true }),
  ).toBeVisible();
  await expect(page.locator("#playoff-bracket")).toContainText(winnerName);
  await expect(page.getByRole("region", { name: "Playoff bracket", exact: true })).not.toContainText(loserName);
  await expect(page.getByTestId("tiebreaker-match-details")).toContainText(
    "1 of 1 series complete",
  );
  // A finished tiebreaker folds to one line of results once the playoffs start.
  const settledSummary = extraWeek.locator(":scope > summary");
  await expect(settledSummary).toContainText(`${winnerName} took seed`);
  await expect(settledSummary).toContainText(`${loserName} missed the playoffs`);
  await untilHydrated(page, settledSummary);
  await expect(bracket).toBeHidden();
  await settledSummary.click();
  await expect(bracket).toBeVisible();
  assertNoErrors();
});

for (const resetFinal of [false, true]) {
  test(`three tied teams resolve qualification and seeding in ${resetFinal ? 5 : 4} BO1 games in one week`, async ({ page }, testInfo) => {
    test.setTimeout(180_000);
    const fixtureOutput = execFileSync(
      process.platform === "win32" ? "npx.cmd" : "npx",
      ["tsx", "test/fixtures/stage-tiebreaker.ts", "--three", "--legacy"],
      { cwd: process.cwd(), env: { ...process.env, DATABASE_URL: POSTSEASON_DB_URL }, encoding: "utf8" },
    );
    const tiedTeamNames = fixtureOutput.trim().split("\n").at(-1)!
      .replace(/^Tiebreaker fixture ready: /, "")
      .replace(/ tied for third through fifth\.$/, "")
      .split(", ");
    expect(tiedTeamNames).toHaveLength(3);
    expect((await page.request.post("/api/test/cache")).ok()).toBe(true);
    const assertNoErrors = trackPageErrors(page);
    page.on("dialog", (dialog) => dialog.accept());
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto("/api/auth/dev?name=Tiebreaker%20Admin&admin=1");
    await page.goto("/admin/matches#playoffs");
    const start = page.getByRole("button", { name: "Start playoffs", exact: true });
    await expect(start).toBeDisabled();
    await expect(page.locator("#playoffs")).toContainText("Opening bye drawn:");

    await page.goto("/schedule#tiebreakers");
    const extraWeek = page.locator("#tiebreakers");
    const bracket = extraWeek.getByTestId("tiebreaker-bracket");
    const matchDetails = extraWeek.getByTestId("tiebreaker-match-details");
    const game = (number: number) => bracket.locator(`[data-testid="tiebreaker-game"][data-game="${number}"]`);
    await expect(bracket).toHaveAttribute("data-format", "BO1_DOUBLE_ELIMINATION");
    await expect(bracket.getByRole("heading", { name: "Three-team tiebreaker", exact: true })).toBeVisible();
    await expect(bracket).toContainText("4–5 games · Every game best of 1");
    await expect(bracket.getByTestId("tiebreaker-game")).toHaveCount(5);
    for (const number of [1, 2, 3, 4, 5]) {
      await expect(game(number)).toBeVisible();
    }
    for (const name of tiedTeamNames) {
      await expect(bracket.getByTestId("tiebreaker-teams").getByText(name, { exact: true })).toBeVisible();
    }
    const byeRosterEntry = bracket.getByTestId("tiebreaker-teams")
      .locator("[data-team-id]")
      .filter({ hasText: "Opening bye → Game 2" });
    await expect(byeRosterEntry).toHaveCount(1);
    await expect(byeRosterEntry).toBeVisible();
    // Read the actual random opening draw, rather than assuming a seeded bye.
    const byeRosterText = await byeRosterEntry.innerText();
    const openingBye = tiedTeamNames.find((name) => byeRosterText.includes(name));
    expect(openingBye).toBeTruthy();
    await expect(game(2).getByText(openingBye!, { exact: true })).toBeVisible();
    await expect(game(1)).toHaveAttribute("data-status", "scheduled");
    for (const number of [2, 3, 4]) {
      await expect(game(number)).toHaveAttribute("data-status", "waiting");
    }
    await expect(game(5)).toHaveAttribute("data-status", "conditional");
    await expect(game(5).getByText("Only if the Game 3 winner wins Game 4.", { exact: true })).toBeVisible();
    for (const [number, sources] of [
      [2, ["Winner of Game 1"]],
      [3, ["Loser of Game 1", "Loser of Game 2"]],
      [4, ["Winner of Game 2", "Winner of Game 3"]],
    ] as const) {
      for (const source of sources) {
        await expect(game(number).getByText(source, { exact: true })).toBeVisible();
      }
    }
    await expect(matchDetails.getByText("Tiebreaker week · Week 6 · Best of 1", { exact: true })).not.toBeVisible();
    const opening = bracket.locator('a[href^="/matches/"]');
    await expect(opening).toHaveCount(1);
    await bracket.screenshot({ path: testInfo.outputPath("three-team-bracket-opening-desktop.png") });
    await page.setViewportSize({ width: 375, height: 812 });
    await expectNoHorizontalOverflow(page, "three-team opening bracket");
    for (const number of [1, 2, 3, 4, 5]) {
      await expect(game(number)).toBeVisible();
    }
    await expect(byeRosterEntry).toBeVisible();
    await bracket.screenshot({ path: testInfo.outputPath("three-team-bracket-opening-mobile.png") });
    await opening.click();
    await expect(page.getByText("Playoff tiebreaker · Best of 1.", { exact: true })).toBeVisible();
    const fullBracketLink = page.getByRole("link", { name: "View full tiebreaker bracket", exact: true });
    await expect(fullBracketLink).toHaveAttribute("href", "/schedule#tiebreakers");
    await expect(fullBracketLink).toBeVisible();
    await expectNoHorizontalOverflow(page, "three-team opening match context");
    await page.screenshot({ path: testInfo.outputPath("three-team-opening-match-mobile.png"), fullPage: true });
    await page.setViewportSize({ width: 1366, height: 900 });
    // Overview's next step opens Tiebreakers on Matches.
    await page.goto("/admin");
    await page.locator('a[href="/admin/matches#adm-tiebreakers"]').first().click();
    await expect(page).toHaveURL(/\/admin\/matches#adm-tiebreakers$/);
    const adminTiebreakers = page.locator("#adm-tiebreakers");
    const adminBracket = adminTiebreakers.getByTestId("tiebreaker-bracket");
    const adminGame = (number: number) => adminBracket.locator(`[data-testid="tiebreaker-game"][data-game="${number}"]`);
    const adminMatches = adminTiebreakers.getByTestId("admin-tiebreaker-match");
    const results = adminTiebreakers.locator("details").filter({
      has: page.locator("summary").filter({ hasText: "Tiebreaker week · Week 6 · Best of 1" }),
    });
    await expect(adminTiebreakers).toBeVisible();
    await expect(adminBracket).toHaveAttribute("data-format", "BO1_DOUBLE_ELIMINATION");
    await expect(adminBracket.getByTestId("tiebreaker-game")).toHaveCount(5);
    await expect(adminMatches).toHaveCount(1);
    await expect(adminBracket.getByRole("link", { name: "Manage game →", exact: true })).toHaveCount(1);
    for (const name of tiedTeamNames) {
      await expect(adminBracket.getByTestId("tiebreaker-teams").getByText(name, { exact: true })).toBeVisible();
    }
    await expect(adminGame(2).getByText(openingBye!, { exact: true })).toBeVisible();
    await expect(adminTiebreakers).toContainText(/next game.*automatically/i);
    await expect(page.locator("#adm-schedule")).not.toContainText("Tiebreaker week · Week 6");
    expect(await adminTiebreakers.evaluate((section) => Boolean(
      section.compareDocumentPosition(document.getElementById("adm-schedule")!) & Node.DOCUMENT_POSITION_FOLLOWING,
    ))).toBe(true);
    for (const number of [2, 3, 4, 5]) {
      await expect(adminGame(number).getByRole("link", { name: "Manage game →", exact: true })).toHaveCount(0);
    }
    await adminTiebreakers.screenshot({ path: testInfo.outputPath("three-team-admin-opening-desktop.png") });
    await page.setViewportSize({ width: 375, height: 812 });
    await expectNoHorizontalOverflow(page, "three-team admin bracket");
    for (const number of [1, 2, 3, 4, 5]) {
      await expect(adminGame(number)).toBeVisible();
    }
    const openingManage = adminGame(1).getByRole("link", { name: "Manage game →", exact: true });
    const openingTarget = await openingManage.getAttribute("href");
    expect(openingTarget).toMatch(/^#admin-tiebreaker-match-/);
    await openingManage.click();
    await expect(page.locator(openingTarget!).locator('input[name="homeScore"]')).toBeVisible();
    await expect(page.locator(openingTarget!).getByLabel("Kickoff time", { exact: true })).toBeVisible();
    await adminTiebreakers.screenshot({ path: testInfo.outputPath("three-team-admin-opening-mobile.png") });
    await page.setViewportSize({ width: 1366, height: 900 });
    const totalGames = resetFinal ? 5 : 4;
    let thirdPlace = "";
    let firstPlace = "";
    let secondPlace = "";
    const outcomes = new Map<number, { winner: string; loser: string }>();
    for (let stage = 1; stage <= totalGames; stage++) {
      await expect(start).toBeDisabled();
      await expect(adminMatches).toHaveCount(stage);
      await expect(adminBracket.getByTestId("tiebreaker-game")).toHaveCount(5);
      await expect(adminGame(stage)).toHaveAttribute("data-status", "scheduled");
      const manage = adminGame(stage).getByRole("link", { name: "Manage game →", exact: true });
      const target = await manage.getAttribute("href");
      expect(target).toMatch(/^#admin-tiebreaker-match-/);
      await manage.click();
      const currentMatch = page.locator(target!);
      const form = currentMatch.locator('form:has(input[name="homeScore"])');
      await expect(form).toHaveCount(1);
      await expect(results.locator('form:has(input[name="homeScore"])')).toHaveCount(1);
      await expect(currentMatch.getByLabel("Kickoff time", { exact: true })).toBeVisible();
      await expect(currentMatch.getByRole("button", { name: /^(Set|Update) time$/ })).toBeVisible();
      const homeName = (await form.locator('input[name="homeScore"]').getAttribute("aria-label"))!.replace(/ series score$/, "");
      const awayName = (await form.locator('input[name="awayScore"]').getAttribute("aria-label"))!.replace(/ series score$/, "");
      if (stage > 1) {
        const expectedTeams = stage === 2 ? [outcomes.get(1)!.winner, openingBye!]
          : stage === 3 ? [outcomes.get(1)!.loser, outcomes.get(2)!.loser]
          : [outcomes.get(2)!.winner, outcomes.get(3)!.winner];
        expect([homeName, awayName].sort()).toEqual(expectedTeams.sort());
      }
      const awayWins = resetFinal && stage === 4;
      outcomes.set(stage, {
        winner: awayWins ? awayName : homeName,
        loser: awayWins ? homeName : awayName,
      });
      if (stage === 1) {
        expect([homeName, awayName]).not.toContain(openingBye);
      }
      if (stage === 3) thirdPlace = awayName;
      if (stage === totalGames) {
        firstPlace = awayWins ? awayName : homeName;
        secondPlace = awayWins ? homeName : awayName;
      }
      await form.locator('input[name="homeScore"]').fill(awayWins ? "0" : "1");
      await form.locator('input[name="awayScore"]').fill(awayWins ? "1" : "0");
      await form.getByRole("button", { name: "Save as final", exact: true }).click();
      // A committed result can add another game and rebuild the bracket.
      // Wait for this submission before counting links on the refreshed page.
      await expect(form.getByRole("button", { name: "Working…" })).toHaveCount(0, { timeout: 30_000 });
      // A new fixture is created automatically after each decisive result.
      await expect(results.locator('a[href^="/matches/"]')).toHaveCount(Math.min(stage + 1, totalGames));
      await expect(adminMatches).toHaveCount(Math.min(stage + 1, totalGames));
      await expect(adminBracket.getByRole("link", { name: "Manage game →", exact: true })).toHaveCount(Math.min(stage + 1, totalGames));
      if (stage < totalGames) {
        await expect(adminGame(stage + 1)).toHaveAttribute("data-status", "scheduled");
        await expect(currentMatch.locator('input[name="homeScore"]')).toHaveCount(0);
        await expect(currentMatch.getByRole("button", { name: "Reopen for import", exact: true })).toHaveCount(0);
        await expect(currentMatch).toContainText("Tiebreaker fixtures depend on this result.");
      } else if (!resetFinal) {
        await expect(adminGame(5)).toHaveAttribute("data-status", "not-needed");
        await expect(adminGame(5).getByRole("link", { name: "Manage game →", exact: true })).toHaveCount(0);
      }
      await page.goto("/schedule#tiebreakers");
      await expect(bracket.getByTestId("tiebreaker-game")).toHaveCount(5);
      for (let completed = 1; completed <= stage; completed++) {
        await expect(game(completed)).toHaveAttribute("data-status", "complete");
        const outcome = outcomes.get(completed)!;
        await expect(game(completed).getByText(outcome.winner, { exact: true })).toBeVisible();
        await expect(game(completed).getByText(outcome.loser, { exact: true })).toBeVisible();
      }
      if (stage < totalGames) {
        await expect(game(stage + 1)).toHaveAttribute("data-status", "scheduled");
        const nextTeams = stage === 1 ? [outcomes.get(1)!.winner, openingBye!]
          : stage === 2 ? [outcomes.get(1)!.loser, outcomes.get(2)!.loser]
          : [outcomes.get(2)!.winner, outcomes.get(3)!.winner];
        for (const name of nextTeams) {
          await expect(game(stage + 1).getByText(name, { exact: true })).toBeVisible();
        }
      }
      if (stage < 4) {
        await expect(game(5)).toHaveAttribute("data-status", "conditional");
      } else if (!resetFinal) {
        await expect(game(5)).toHaveAttribute("data-status", "not-needed");
        await expect(game(5).getByText("Not needed", { exact: true })).toBeVisible();
        await expect(game(5).locator('a[href^="/matches/"]')).toHaveCount(0);
      }
      await expect(bracket.locator('a[href^="/matches/"]')).toHaveCount(Math.min(stage + 1, totalGames));
      if (stage === 3) {
        const third = bracket.getByTestId("tiebreaker-placements").locator('[data-place="3"]');
        await expect(third).toContainText(thirdPlace);
        await expect(third).toContainText("Out of playoffs");
        await expectFinalTracker(page, [], [thirdPlace]);
      }
      await page.goto("/admin/matches#adm-tiebreakers");
    }
    await expect(start).toBeEnabled();
    await expect(page.locator("#playoffs")).toContainText("The tiebreaker results have settled the playoff order.");
    await page.locator("#playoffs").screenshot({ path: testInfo.outputPath("three-team-resolved.png") });
    await expectFinalTracker(page, [firstPlace, secondPlace], [thirdPlace]);
    await page.goto("/admin/matches#playoffs");
    await start.click();
    await expect(page.locator("#playoffs summary", { hasText: "Fix the bracket" })).toBeVisible();
    await page.goto("/schedule#playoff-bracket");
    await expect(matchDetails).toContainText(`${totalGames} of ${totalGames} series complete`);
    await expect(matchDetails).not.toContainText("Week 7");
    const placements = bracket.getByTestId("tiebreaker-placements");
    for (const [place, name, outcome] of [
      [1, firstPlace, "Playoff seed 3"],
      [2, secondPlace, "Playoff seed 4"],
      [3, thirdPlace, "Out of playoffs"],
    ] as const) {
      const row = placements.locator(`[data-place="${place}"]`);
      await expect(row).toContainText(name);
      await expect(row).toContainText(outcome);
    }
    await expect(page.locator("#playoff-bracket")).toContainText(firstPlace);
    await expect(page.locator("#playoff-bracket")).toContainText(secondPlace);
    await expect(page.getByRole("region", { name: "Playoff bracket", exact: true })).not.toContainText(thirdPlace);
    // Settled, the bracket folds to its one-line result; open it for the screenshot.
    const settledSummary = extraWeek.locator(":scope > summary");
    await expect(settledSummary).toContainText(
      `${firstPlace} took seed 3, ${secondPlace} took seed 4; ${thirdPlace} missed the playoffs.`,
    );
    await expect(bracket).toBeHidden();
    await settledSummary.click();
    await expect(bracket).toBeVisible();
    await page.setViewportSize({ width: 375, height: 812 });
    await expectNoHorizontalOverflow(page, "three-team tiebreaker schedule");
    await extraWeek.screenshot({ path: testInfo.outputPath("three-team-schedule-mobile.png") });
    assertNoErrors();
  });
}

test("live best-of-two tracker only offers results still possible at 1–0", async ({ page }) => {
  test.setTimeout(90_000);
  const output = execFileSync(
    process.platform === "win32" ? "npx.cmd" : "npx",
    ["tsx", "test/fixtures/stage-tiebreaker.ts", "--live"],
    { cwd: process.cwd(), env: { ...process.env, DATABASE_URL: POSTSEASON_DB_URL }, encoding: "utf8" },
  );
  const fixture = JSON.parse(output.trim().split("\n").at(-1)!) as {
    liveMatchId: string; homeTeamId: string; awayTeamId: string;
  };
  expect((await page.request.post("/api/test/cache")).ok()).toBe(true);
  const assertNoErrors = trackPageErrors(page);
  await page.goto(`/matches/${fixture.liveMatchId}`);
  const home = page.locator(`[data-testid="playoff-outlook"][data-team-id="${fixture.homeTeamId}"]`);
  const away = page.locator(`[data-testid="playoff-outlook"][data-team-id="${fixture.awayTeamId}"]`);
  await expect(home.getByTestId("playoff-paths").getByText("Win", { exact: true })).toBeVisible();
  await expect(home.getByTestId("playoff-paths").getByText("Draw", { exact: true })).toBeVisible();
  await expect(home.getByTestId("playoff-paths").getByText("Loss", { exact: true })).toHaveCount(0);
  await expect(away.getByTestId("playoff-paths").getByText("Draw", { exact: true })).toBeVisible();
  await expect(away.getByTestId("playoff-paths").getByText("Loss", { exact: true })).toBeVisible();
  await expect(away.getByTestId("playoff-paths").getByText("Win", { exact: true })).toHaveCount(0);
  await page.setViewportSize({ width: 375, height: 812 });
  await expectNoHorizontalOverflow(page, "live playoff tracker");
  assertNoErrors();
});
