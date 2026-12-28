import { test, expect } from "@playwright/test";
import { expectNoHorizontalOverflow, trackPageErrors } from "./helpers";

// Match pages in both mid-season states: a completed series' box score (MVP
// chip, report-card grades) and an unplayed match's preview (scouting report).

test("a completed match page renders the box score with an MVP chip", async ({
  page,
}) => {
  const assertNoErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/schedule");

  // Past completed weeks start collapsed — expand the first (#fixtures scope:
  // the header hamburger and "Add to calendar" also have aria-expanded) and
  // open its first match.
  const fixtures = page.locator("#fixtures");
  const collapsed = fixtures.getByRole("button", { name: /^Week \d+$/, expanded: false }).first();
  await expect(collapsed).toBeEnabled();
  const weekName = (await collapsed.getAttribute("aria-label"))!;
  await collapsed.click();
  await expect(fixtures.getByRole("button", { name: weekName, exact: true })).toHaveAttribute("aria-expanded", "true");
  // Chrome's accessible name puts a space before the card link's sr-only
  // ": Home vs Away" suffix, so the name reads "Match page : …".
  await page
    .getByRole("article", { name: / · Final score$/ })
    .first()
    .getByRole("link", { name: /^Match page ?: / })
    .click();

  await expect(page).toHaveURL(/\/matches\//);
  await expect(page.getByText("series").first()).toBeVisible();
  // Box scores are div grids (no <table>): the MVP chip on the crowned line
  // and at least one hero portrait prove the score rendered.
  await expect(page.getByText("MVP").first()).toBeVisible();
  // A game in the scoreboard is a real jump to its box score, so a long
  // series remains browsable without scrolling past every earlier lobby.
  const firstGame = page.getByRole("link", { name: /^Game 1 / }).first();
  const gameTarget = await firstGame.getAttribute("href");
  expect(gameTarget).toMatch(/^#game-/);
  await firstGame.click();
  await expect(page.locator(gameTarget!)).toBeInViewport();
  await expect(
    page
      .locator(gameTarget!)
      .getByRole("heading", { name: "Game 1", exact: true }),
  ).toBeInViewport();
  // Every fixture series has two games. The second folds to its result line
  // (a full box score is a phone-height and a half), and its chip opens it.
  const secondGame = page.getByRole("link", { name: /^Game 2 / }).first();
  const secondTarget = await secondGame.getAttribute("href");
  expect(secondTarget).toMatch(/^#game-/);
  const secondBox = page.locator(secondTarget!);
  await expect(secondBox).toHaveJSProperty("open", false);
  await secondGame.click();
  await expect(secondBox).toHaveJSProperty("open", true);
  await expect(
    secondBox.getByRole("heading", { name: "Game 2", exact: true }),
  ).toBeInViewport();
  await expect(secondBox.getByText("Recorded net worth")).toBeVisible();
  const sort = secondBox.getByRole("combobox", { name: "Game 2 sort players" });
  await sort.selectOption("kills");
  await expect(sort).toHaveValue("kills");
  await secondBox.getByRole("navigation", { name: "Game 2 team stats" })
    .getByRole("link", { name: /^Dire/ }).click();
  await expect(secondBox.locator('[id^="dire-"]')).toBeInViewport();
  // On a shared link the side must be in view after the box streams in.
  const sideUrl = page.url();
  await page.goto("about:blank");
  await page.goto(sideUrl);
  await expect(secondBox.locator('[id^="dire-"]')).toBeInViewport();
  await secondBox.getByRole("link", { name: /All games/ }).click();
  await expect(page.getByRole("navigation", { name: "Game box scores" })).toBeInViewport();
  await page.locator('summary[aria-label="More for this match"]').click();
  await expect(page.getByRole("link", { name: "Standings", exact: true }).first()).toHaveAttribute("href", "/schedule#standings");
  await expectNoHorizontalOverflow(page, "mobile match center box score");

  assertNoErrors();
});

test("an unplayed match page renders the preview with the scouting report", async ({
  page,
}) => {
  const assertNoErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 360, height: 812 });
  await page.goto("/schedule");

  // The staged LIVE row already has a recorded game and correctly renders its
  // box score. Select an Upcoming card by its visible state so this check keeps
  // exercising the pre-game scouting state regardless of within-week order.
  const scheduledDetails = page
    .getByRole("article", { name: / · Upcoming$/ })
    .getByRole("link", { name: /^Match page ?: / });
  await expect(scheduledDetails.first()).toBeVisible();
  await scheduledDetails.first().click();
  await expect(page).toHaveURL(/\/matches\//);
  // Everyone sees who makes the Dota lobby, under the kickoff time: the home
  // captain hosts and the away captain is the backup.
  await expect(page.locator("[data-lobby-host]")).toHaveText(
    /^Lobby host: .+ \(.+ captain\) · Backup: .+ \(.+ captain\)$/,
  );
  await expect(page.getByText("Scouting report")).toBeVisible();
  // On a phone the scouting card starts folded to its heading; a tap opens it.
  const scouting = page.locator("#match-scouting");
  await expect(scouting).toHaveJSProperty("open", false);
  await scouting.locator(":scope > summary").click();
  await expect(scouting).toHaveJSProperty("open", true);
  await expect(
    page.getByRole("heading", { name: "Matchup", exact: true }),
  ).toBeVisible();
  // Anyone can get back to the kickoff after scouting both teams.
  const sections = page.getByRole("navigation", { name: "Match sections" });
  await expect(sections.getByRole("link")).toHaveText(["Overview", "Matchup", "Scouting"]);
  await sections.getByRole("link", { name: "Overview" }).click();
  await expect(page.locator("#series-score")).toBeInViewport();
  await expect(
    page.getByRole("heading", { name: "Captain tools", exact: true }),
  ).toHaveCount(0);
  await expectNoHorizontalOverflow(page, "mobile match center preview");

  assertNoErrors();
});

test("captains can report an open series and get a clear correction handoff once it is final", async ({
  page,
}) => {
  const assertNoErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 360, height: 812 });
  await page.goto(
    "/api/auth/dev?name=Result%20Captain&steamId=76561190000991001&redirect=/schedule",
  );

  // stage.ts assigns this identity to one scheduled fixture's home captain.
  // Resolve that fixture through the captain's own check-in banner rather than
  // relying on within-week insertion order (or hard-coding a generated id).
  const checkIn = page.getByRole("button", { name: "✓ I'm in" });
  await expect(checkIn).toBeVisible();
  const checkInBanner = checkIn.locator(
    'xpath=ancestor::div[.//a[normalize-space()="details →"]][1]',
  );
  const openHref = await checkInBanner
    .getByRole("link", { name: "details →" })
    .getAttribute("href");
  expect(openHref).toMatch(/^\/matches\//);
  // The banner also says how the captain's own side stands.
  await expect(
    checkInBanner.getByText("Your side:", { exact: true }),
  ).toBeVisible();

  await page.goto(openHref!);
  // The home captain reads that the lobby is theirs to make.
  await expect(page.locator("[data-lobby-host]")).toHaveText(
    /^Lobby host: you \(.+ captain\) · Backup: .+ \(.+ captain\)$/,
  );
  // The scoreboard says what the page can do for a captain. This fixture
  // kicks off within three hours, so it is match night: lobby setup and
  // reporting lead, then finding cover and moving the time. Cover is found
  // on the Standins page, so that one leaves the page (→).
  const shortcuts = page.getByRole("navigation", { name: "Captain shortcuts" });
  await expect(shortcuts.getByRole("link")).toHaveText([
    "Set up & report ↓",
    "Find a standin →",
    "Change the time ↓",
  ]);
  await expect(
    shortcuts.getByRole("link", { name: /Find a standin/ }),
  ).toHaveAttribute("href", `/standins?match=${openHref!.split("/").pop()}`);
  const captainJump = shortcuts.getByRole("link", { name: "Set up & report" });
  await expect(captainJump).toBeInViewport();
  // "Change the time" lands on the Reschedule card and opens its picker.
  await shortcuts.getByRole("link", { name: "Change the time" }).click();
  await expect(page).toHaveURL(/#match-reschedule$/);
  await expect(page.getByRole("group", { name: /Quick picks/ })).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  await expect(
    page.locator("#match-checkin").getByRole("button", { name: "✓ I'm in" }),
  ).toBeVisible();
  // The check-in, then the captain's tools, then the matchup and its numbers.
  const top = async (id: string) => (await page.locator(id).boundingBox())!.y;
  expect(await top("#match-checkin")).toBeLessThan(await top("#match-tools"));
  expect(await top("#match-tools")).toBeLessThan(await top("#match-matchup"));
  // Captains also get a shortcut to their tools.
  const matchSections = page.getByRole("navigation", {
    name: "Match sections",
  });
  await expect(matchSections.getByRole("link")).toHaveText([
    "Overview",
    "Captain tools",
    "Matchup",
    "Scouting",
  ]);
  await matchSections
    .getByRole("link", { name: "Scouting", exact: true })
    .click();
  await expect(page).toHaveURL(/#match-scouting$/);
  // The card is a disclosure (folded on a phone): the jump opens it and
  // focuses its summary, which carries the "Scouting report" heading.
  await expect(page.locator("#match-scouting")).toHaveJSProperty("open", true);
  await expect(
    page.locator("#match-scouting > summary"),
  ).toBeFocused();
  await matchSections
    .getByRole("link", { name: "Matchup", exact: true })
    .click();
  await expect(page).toHaveURL(/#match-matchup$/);
  await expect(
    page.getByRole("heading", { name: "Matchup", exact: true }),
  ).toBeFocused();
  // The section bar's chip opens Captain tools at its heading, where the
  // reschedule and standin cards come first; the scoreboard's jump goes
  // past them to lobby setup and reporting.
  await matchSections
    .getByRole("link", { name: "Captain tools", exact: true })
    .click();
  await expect(page).toHaveURL(/#match-tools$/);
  await expect(
    page.getByRole("heading", { name: "Captain tools", exact: true }),
  ).toBeInViewport();
  await expect(
    page.getByRole("heading", { name: "Reschedule", exact: true }),
  ).toBeVisible();
  // The other captain, one tap from their profile (and their Discord handle
  // when they have one on file).
  await expect(
    page.getByText("Opposing captain:", { exact: true }),
  ).toBeVisible();
  await captainJump.click();
  await expect(page).toHaveURL(/#match-report$/);
  await expect(page.locator("#match-report")).toBeInViewport();
  await expect(
    page.getByRole("heading", { name: "Official lobby checklist" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Result recording" }),
  ).toBeVisible();
  await expect(
    page.getByText(
      /from 25 minutes after kickoff the league feed is checked about every 3 minutes/,
    ),
  ).toBeVisible();
  await expect(
    page.getByText("Current league id", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("17119", { exact: true })).toBeVisible();
  // One "How to host" line, inside the checklist: the host and the Bo2
  // lobby rule are said once, not in a second box above it.
  await expect(page.getByText("How to host:", { exact: true })).toHaveCount(1);
  await expect(
    page.getByText(
      /Result Captain \(.+'s captain\) hosts · .+ · Captains Mode · Bo2 = two separate lobbies/,
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Copy league id" }),
  ).toBeVisible();
  // The step-by-step list is folded for captains who have hosted before.
  const lobbySteps = page.getByText("Lobby setup, step by step", {
    exact: true,
  });
  await expect(lobbySteps).toBeVisible();
  await expect(page.getByText(/creates the private lobby/)).toBeHidden();
  await lobbySteps.click();
  await expect(page.getByText(/creates the private lobby/)).toBeVisible();
  // Nobody has played before kickoff, so the import form is folded too, one
  // tap away, with the wrong-ticket advice said once inside it.
  const matchRef = page.getByRole("textbox", {
    name: "Dota match ID or URL",
  });
  await expect(matchRef).toBeHidden();
  await page.getByText("Result didn't show up?", { exact: true }).click();
  await expect(page.getByText(/used the wrong ticket/)).toHaveCount(1);
  await expect(matchRef).toBeVisible();
  await expect(
    page.getByText(
      "Paste a numeric Dota match ID or an OpenDota/Dotabuff match URL.",
    ),
  ).toBeVisible();
  const autoFetch = page.getByRole("button", { name: "Auto-fetch games" });
  const addGame = page.getByRole("button", { name: "Add game" });
  await expect(autoFetch).toBeVisible();
  await expect(addGame).toBeVisible();

  // A malformed reference is rejected before any OpenDota request. This also
  // proves the shared ActionForm keeps a captain's pasted value on an error
  // and returns both controls to an actionable state.
  await matchRef.fill("https://www.opendota.com/matches/8754220001");
  await expect(page.getByText("Add game will import match 8754220001.")).toBeVisible();
  await matchRef.fill("not-a-match");
  await expect(page.getByText(/No match ID found/)).toBeVisible();
  await matchRef.press("Enter");
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "Enter a valid match id or URL" }),
  ).toBeVisible();
  // The error remains beside the form after the global toast disappears.
  await expect(
    page
      .getByRole("alert")
      .filter({ hasText: "Enter a valid match id or URL" }),
  ).toHaveCount(0, { timeout: 8000 });
  await expect(page.locator("form").filter({ has: matchRef })).toContainText(
    "Enter a valid match id or URL",
  );
  await expect(matchRef).toHaveValue("not-a-match");
  await expect(autoFetch).toBeEnabled();
  await expect(addGame).toBeEnabled();
  await expectNoHorizontalOverflow(page, "/matches/[id] captain result form");

  // Capture the dynamically staged captain's team from the match itself, then
  // use the team filter to reach a completed fixture for the same captain.
  // The private room shortcut also starts with /teams/. Only the
  // scoreboard's team profile links identify the two competing sides.
  const captainTeam = page.locator('#main a[href^="/teams/"]:not([data-room-link])').first();
  const profileHref = await captainTeam.getAttribute("href");
  expect(profileHref).toMatch(/^\/teams\/[a-zA-Z0-9_-]+$/);
  const captainTeamId = profileHref!.split("/").pop();
  await page.goto("/schedule");
  const teamFilter = page.getByRole("combobox", { name: "Show matches for" });
  await expect(teamFilter.getByRole("option", { name: /^My team · / })).toHaveAttribute("value", captainTeamId!);
  await teamFilter.selectOption(captainTeamId!);
  // Filtered weeks keep the collapse rules: the team's finished earlier weeks
  // are one-line results, newest first, and each line opens its match. Scope
  // to #fixtures, clear of the separate "Your next match" check-in banner.
  const latestResult = page
    .locator("#fixtures")
    .getByRole("list", { name: /^Week \d+ results$/ })
    .first()
    .getByRole("link");
  await expect(latestResult).toHaveCount(1);
  await latestResult.click();

  await expect(
    page.getByText("Series complete", { exact: true }),
  ).toBeVisible();
  // A final series has no captain tools left: one quiet line under the
  // games says how to get a wrong result fixed, with no jump button.
  await expect(
    page.getByText(
      "Result wrong? Send an admin this page and the Dota match ID.",
      { exact: true },
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Result correction ↓" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Captain tools", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Report your result" }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("textbox", { name: "Dota match ID or URL" }),
  ).toHaveCount(0);
  await expectNoHorizontalOverflow(
    page,
    "/matches/[id] captain correction state",
  );

  assertNoErrors();
});
