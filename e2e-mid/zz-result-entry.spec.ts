import { test, expect, type Page } from "@playwright/test";
import { expectNoHorizontalOverflow, openUpcomingMatches, trackPageErrors, untilHydrated } from "./helpers";

async function acceptNextDialog(page: Page) {
  page.once("dialog", (dialog) => dialog.accept());
}

function resultRowForHref(page: Page, matchHref: string) {
  // The active game is also linked from the auto-sync panel.
  return page.locator(`#adm-match-${matchHref.split("/").pop()}`);
}

async function reopenRecordedFixture(
  page: Page,
  matchHref: string,
  message = "Match reopened — its games can be imported now",
) {
  if (!page.url().endsWith("/admin/matches")) await page.goto("/admin/matches");
  const row = resultRowForHref(page, matchHref);
  const reopen = row.getByRole("button", { name: "Reopen for import" });
  if (!(await reopen.isVisible().catch(() => false))) return false;
  await acceptNextDialog(page);
  await reopen.click();
  await expect(
    page.getByRole("status").filter({ hasText: message }),
  ).toBeVisible();
  return true;
}

test("admin result entry rejects partial play and supports a reversible no-game ruling", async ({
  page,
}) => {
  test.slow();
  const assertNoErrors = trackPageErrors(page);
  await page.goto("/api/auth/dev?name=Result%20Admin&admin=1");
  await page.goto("/admin/matches");
  await expect(
    page.getByRole("heading", { name: "Admin", exact: true }),
  ).toBeVisible();
  await openUpcomingMatches(page);

  // stage.ts makes the first open fixture a LIVE 1–0 Bo2 with one imported
  // game. By default a ruling still requires an explicit opt-in.
  const liveSave = page.getByRole("button", { name: "Save ruling" }).first();
  const liveForm = liveSave.locator("xpath=ancestor::form[1]");
  const liveScores = liveForm.getByRole("spinbutton");
  await expect(liveScores.nth(0)).toHaveValue("1");
  await expect(liveScores.nth(1)).toHaveValue("0");
  await expect(
    liveForm.getByRole("checkbox", { name: "forfeit / ruling" }),
  ).toHaveAttribute("required", "");
  await expect(liveForm).toContainText(
    "The imported games currently account for 1–0",
  );

  // A no-game SCHEDULED row still accepts a manual score, but the server must
  // reject a partial played series unless the admin explicitly marks a ruling.
  const rulingSave = page
    .getByRole("button", { name: "Save as final" })
    .first();
  const rulingForm = rulingSave.locator("xpath=ancestor::form[1]");
  const rulingScores = rulingForm.getByRole("spinbutton");
  const matchHref = await rulingForm
    .getByRole("link", { name: "Wk 5" })
    .getAttribute("href");
  expect(matchHref).toMatch(/^\/matches\//);
  await rulingScores.nth(0).fill("1");
  await rulingScores.nth(1).fill("0");
  await acceptNextDialog(page);
  await rulingSave.click();
  const playedFinalError = page
    .getByRole("alert")
    .filter({ hasText: "A played best-of-2 is final after 2 games" });
  await expect(playedFinalError).toContainText(
    "mark this as a forfeit/ruling if the series ended early",
  );
  await expect(rulingScores.nth(0)).toHaveValue("1");
  await expect(rulingScores.nth(1)).toHaveValue("0");
  await expect(rulingSave).toBeEnabled();
  await playedFinalError.getByRole("button", { name: "Dismiss" }).click();

  // Explicitly rule that same scheduled row, then restore it through the
  // product's correction control so this shared fixture remains replay-safe.
  let restored = false;
  try {
    await rulingScores.nth(0).fill("1");
    await rulingScores.nth(1).fill("0");
    await rulingForm
      .getByRole("checkbox", { name: "forfeit / ruling" })
      .check();
    await acceptNextDialog(page);
    await rulingSave.click();
    await expect(
      page
        .getByRole("status")
        .filter({ hasText: "Result saved · 1–0 (forfeit" }),
    ).toBeVisible();

    const completedRow = resultRowForHref(page, matchHref!);
    await expect(
      completedRow.getByText("final · forfeit", { exact: true }),
    ).toBeVisible();
    await expect(
      completedRow.getByText("Recorded by hand — no games imported."),
    ).toBeVisible();
    await expect(
      completedRow.getByRole("button", { name: "Reopen for import" }),
    ).toBeVisible();

    // Verify the public result representation while the ruling is committed,
    // without navigating the admin tab away from its correction control.
    const detail = await page.context().newPage();
    const assertNoDetailErrors = trackPageErrors(detail);
    try {
      await detail.goto(matchHref!);
      await expect(
        detail.getByText("Series complete", { exact: true }),
      ).toBeVisible();
      await expect(detail.getByText("forfeit", { exact: true })).toBeVisible();
      await expect(
        detail.getByText("Series awarded by forfeit", { exact: true }),
      ).toBeVisible();
      await expect(
        detail.getByText(
          "This is an administrative ruling; no Dota game was recorded for this series.",
        ),
      ).toBeVisible();
      assertNoDetailErrors();
    } finally {
      await detail.close();
    }

    restored = await reopenRecordedFixture(page, matchHref!);
    expect(restored).toBe(true);
    // Its kickoff is still ahead, so the row is one line again.
    await expect(page.locator(`details[data-upcoming-match="${matchHref!.split("/").pop()}"]`)).toHaveCount(1);
    await openUpcomingMatches(page);
    const reopenedRow = resultRowForHref(page, matchHref!);
    const reopenedScores = reopenedRow.getByRole("spinbutton");
    await expect(reopenedScores.nth(0)).toHaveValue("0");
    await expect(reopenedScores.nth(1)).toHaveValue("0");
    await expect(
      reopenedRow.getByRole("textbox", { name: "Dota match ID or URL" }),
    ).toBeVisible();
    await expect(
      reopenedRow.getByRole("button", { name: "Reopen for import" }),
    ).toHaveCount(0);
  } finally {
    // A failed display assertion must not poison the shared midseason fixture
    // for a developer's next focused run. Reopen through the same guarded UI;
    // if the feature itself is broken, the original assertion remains the
    // actionable failure and this best-effort cleanup does not mask it.
    if (!restored && matchHref) {
      await reopenRecordedFixture(page, matchHref).catch(() => false);
    }
  }

  assertNoErrors();
});

test("a played Bo2 missing one box score keeps its imported game through finalization and reopening", async ({
  page,
}) => {
  test.slow();
  const assertNoErrors = trackPageErrors(page);
  await page.goto("/api/auth/dev?name=Result%20Admin&admin=1&redirect=/admin/matches");
  const missing = page.getByRole("checkbox", { name: "Played game without stats" });
  await expect(missing).toBeVisible();
  await untilHydrated(page, missing);
  const form = missing.locator("xpath=ancestor::form[1]");
  const href = (await form.getByRole("link", { name: "Wk 5" }).getAttribute("href"))!;
  expect(href).toMatch(/^\/matches\//);
  const row = resultRowForHref(page, href);
  const game = row.getByRole("link", { name: /Game e2e-mid-partial-live/ });
  await expect(game).toBeVisible();
  const ruling = form.getByRole("checkbox", { name: "forfeit / ruling" });
  await ruling.check();
  await missing.check();
  await expect(ruling).not.toBeChecked();
  await expect(ruling).not.toHaveAttribute("required", "");
  await expect(form.getByRole("button", { name: /^Fill .+ 0–2 / })).toHaveCount(0);
  await form.getByRole("button", { name: /^Fill .+ 2–0 / }).click();
  const save = form.getByRole("button", { name: "Save played result" });
  await expect(save).toBeEnabled();
  await expectNoHorizontalOverflow(page, "desktop played result controls");
  await page.setViewportSize({ width: 390, height: 844 });
  await expectNoHorizontalOverflow(page, "mobile played result controls");

  const reopened = "Match reopened · imported game kept";
  let restored = false;
  try {
    await acceptNextDialog(page);
    await save.click();
    await expect(page.getByRole("status").filter({ hasText: "Result saved · 2–0" })).toBeVisible();
    await expect(row.getByRole("button", { name: "Reopen for import" })).toBeVisible();
    await expect(game).toBeVisible();

    const detail = await page.context().newPage();
    const assertNoDetailErrors = trackPageErrors(detail);
    try {
      await detail.setViewportSize({ width: 390, height: 844 });
      await detail.goto(href);
      const score = detail.locator("#series-score");
      await expect(score.getByText("Series complete", { exact: true })).toBeVisible();
      await expect(score.getByRole("img", { name: / 2, .+ 0$/ })).toBeVisible();
      await expect(score).not.toContainText(/forfeit/i);
      const games = detail.locator("#match-games");
      await expect(games).toContainText("Stats are available for one of the two games.");
      await expect(games.getByRole("link", { name: /OpenDota/ })).toHaveAttribute(
        "href", "https://www.opendota.com/matches/e2e-mid-partial-live",
      );
      await expect(games).toContainText("34m 0s · 34-19 kills");
      await expect(games.locator('a[href^="/players/"]')).toHaveCount(10);
      await expectNoHorizontalOverflow(detail, "mobile result with one box score");
      assertNoDetailErrors();
    } finally {
      await detail.close();
    }
    restored = await reopenRecordedFixture(page, href, reopened);
    expect(restored).toBe(true);
    await expect(form.getByRole("spinbutton").nth(0)).toHaveValue("1");
    await expect(form.getByRole("spinbutton").nth(1)).toHaveValue("0");
    await expect(missing).not.toBeChecked();
    await expect(game).toBeVisible();
  } finally {
    if (!restored) await reopenRecordedFixture(page, href, reopened).catch(() => false);
  }
  assertNoErrors();
});

// /admin's Needs attention items link to the match page's Admin tools, which
// render /admin's own per-match row there. Read-only: nothing is submitted.
test("admin tools on the match page carry the admin row's controls and link back to it", async ({
  page,
}) => {
  test.slow();
  const assertNoErrors = trackPageErrors(page);
  await page.goto("/api/auth/dev?name=Result%20Admin&admin=1");
  await page.goto("/admin/matches");
  await openUpcomingMatches(page);
  const adminForm = page
    .getByRole("button", { name: "Save as final" })
    .first()
    .locator("xpath=ancestor::form[1]");
  const matchHref = (await adminForm
    .getByRole("link")
    .first()
    .getAttribute("href"))!;
  expect(matchHref).toMatch(/^\/matches\//);
  const matchId = matchHref.split("/").pop()!;
  // Every result row is a jump target.
  await expect(page.locator(`#adm-match-${matchId}`)).toHaveCount(1);

  await page.setViewportSize({ width: 390, height: 900 });
  await page.goto(`${matchHref}#match-admin`);
  const tools = page.locator("#match-admin");
  // The jump opens the folded card.
  await expect(tools).toHaveAttribute("open", "");
  await expect(
    tools.getByRole("heading", { name: "Admin tools", exact: true }),
  ).toBeVisible();
  await expect(
    tools.getByRole("button", { name: "Save as final", exact: true }),
  ).toBeVisible();
  await expect(
    tools.getByRole("checkbox", { name: "forfeit / ruling" }),
  ).toBeVisible();
  await expect(
    tools.getByRole("button", { name: "Auto-fetch games", exact: true }),
  ).toBeVisible();
  await expect(tools.getByLabel("Kickoff time", { exact: true })).toBeVisible();
  await expectNoHorizontalOverflow(page, "match page admin tools at 390px");

  await tools
    .getByRole("link", { name: /^Open this match in the admin panel/ })
    .click();
  await expect(page).toHaveURL(new RegExp(`/admin/matches#adm-match-${matchId}$`));
  await expect(page.locator(`#adm-match-${matchId}`)).toBeInViewport();
  assertNoErrors();
});
