import { test, expect } from "@playwright/test";
import { openAdminPerson, untilHydrated } from "../e2e-mid/helpers";

test("home shows the signups phase for the seeded season", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Season 1" })).toBeVisible();
  // The phase badge appears in the hero and the footer — scope to main.
  await expect(
    page.locator("#main").getByText("Signups open", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText(/more to reach the \d+-team goal/)).toBeVisible();
  // Signed out, the hero says what the league is and who can join.
  const main = page.locator("#main");
  await expect(main.getByText(/is an amateur Dota 2 league/)).toBeVisible();
  await expect(
    main.getByText(/^Open to players up to 5,000 MMR · Match night/),
  ).toBeVisible();
});

test("a new player can sign in and join the season", async ({ page }) => {
  const name = `E2E Player ${Date.now()}`;
  const steamId = "7656119" + String(Date.now()).slice(-10);

  // Dev login (mock Steam) and land on the profile page.
  await page.goto(
    `/api/auth/dev?name=${encodeURIComponent(name)}&steamId=${steamId}&redirect=/me`,
  );
  await expect(page.getByRole("heading", { name: /^Join /, level: 1 })).toBeVisible();

  await page.getByLabel("Dota 2 MMR").fill("3500");
  await page.getByRole("button", { name: /Join the season|Update signup/ }).click();

  // Confirmed signed up.
  await expect(page.getByText("Playing").first()).toBeVisible();

  // A player with an active signup but no imported league games gets one
  // plain status heading instead of a blank stat area.
  await page.getByRole("link", { name: "View my public profile →" }).click();
  await expect(page.getByRole("heading", { name })).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "No league games yet" }),
  ).toBeVisible();

  // And visible on the home dashboard's signup list (scoped to main content,
  // since the name also appears in the header nav).
  await page.goto("/");
  await expect(page.getByRole("main").getByText(name)).toBeVisible();
  // Signed up: the header's "Join Season 1" gives its place back to Merch.
  const header = page.getByRole("banner");
  await expect(header.getByRole("link", { name: /^Join / })).toHaveCount(0);
  await expect(
    header.getByRole("button", { name: "Merch", exact: true }),
  ).toBeVisible();
});

test("a player's profile uses their Steam-verified Dota account", async ({
  page,
}) => {
  const steamId = "765611980" + String(Date.now()).slice(-8);
  const accountId = (
    BigInt(steamId) - BigInt("76561197960265728")
  ).toString();
  await page.goto(
    `/api/auth/dev?name=Linker&steamId=${steamId}&redirect=/me`,
  );
  // Someone still joining has the rest of their settings in one fold.
  const settings = page.locator("summary").filter({ hasText: "Discord, Steam and Dota, alerts" });
  await untilHydrated(page, settings);
  await settings.click();
  await expect(
    page.getByRole("heading", { name: "Steam & Dota" }),
  ).toBeVisible();
  // The card no longer prints the raw ids: its Dotabuff and OpenDota links
  // carry the Steam-verified account.
  const card = page.locator("#profile-dota");
  await expect(
    card.getByRole("link", { name: "Dotabuff", exact: true }),
  ).toHaveAttribute("href", `https://www.dotabuff.com/players/${accountId}`);
  await expect(
    card.getByRole("link", { name: "OpenDota", exact: true }),
  ).toHaveAttribute("href", `https://www.opendota.com/players/${accountId}`);
  await expect(
    page.getByRole("button", { name: "Refresh my Steam & Dota info" }),
  ).toBeVisible();
  await expect(
    page.getByPlaceholder("Dotabuff/OpenDota URL or account id"),
  ).toHaveCount(0);
});

test("admin sees the league control panel", async ({ page }) => {
  await page.goto(
    "/api/auth/dev?name=Admin&steamId=76561190000000001&admin=1&redirect=/admin",
  );
  // exact: the panel also has a "Recent admin activity" heading, and a loose
  // match resolves to both under strict mode.
  await expect(
    page.getByRole("heading", { name: "Admin", exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("heading", { name: /phase control/i })).toBeVisible();
  // Seven tabs on every admin page; the handoff is on Season.
  const tabs = page.getByRole("navigation", { name: "Admin sections" });
  await expect(tabs.getByRole("link")).toHaveCount(7);
  await expect(tabs.getByRole("link", { name: "Overview" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await tabs.getByRole("link", { name: /^Season\b/ }).click();
  await expect(page).toHaveURL("/admin/season");
  await expect(
    page.getByRole("heading", { name: "Season handoff", exact: true }),
  ).toBeVisible();
});

test("a player confirms the draft schedule and admin sees the readiness change", async ({
  page,
  browser,
}) => {
  const name = `Draft Ready ${Date.now()}`;
  const steamId = "7656118" + String(Date.now()).slice(-10);
  const joinerName = `Draft Joiner ${Date.now()}`;
  const joinerSteamId = "7656117" + String(Date.now()).slice(-10);

  // Signed up BEFORE a draft time exists: they confirm it later on /me.
  const playerContext = await browser.newContext();
  const playerPage = await playerContext.newPage();
  await playerPage.goto(
    `/api/auth/dev?name=${encodeURIComponent(name)}&steamId=${steamId}&redirect=/me`,
  );
  await playerPage.getByLabel("Dota 2 MMR").fill("3100");
  await playerPage
    .getByRole("button", { name: /Join the season|Update signup/ })
    .click();
  await expect(playerPage.getByText("Playing").first()).toBeVisible();

  // Schedule draft night from the real admin form. The datetime-local helper
  // converts this league-time value to the epoch the confirmation action
  // later binds to its revision.
  await page.goto(
    "/api/auth/dev?name=Admin&steamId=76561190000000001&admin=1&redirect=/admin/season",
  );
  await page.getByLabel(/Draft night/).fill("2026-08-15T18:00");
  await page.getByRole("button", { name: "Set draft night" }).click();
  await expect(page.getByText(/^0\/\d+ ready$/)).toBeVisible();

  await playerPage.reload();
  await expect(
    playerPage.getByRole("button", { name: "Confirm I’m ready for draft" }),
  ).toBeVisible();
  await playerPage
    .getByRole("button", { name: "Confirm I’m ready for draft" })
    .click();
  await expect(
    playerPage.getByText("Ready for draft ✓", { exact: true }),
  ).toBeVisible();

  // Joining AFTER the time is posted counts as confirming it: the form showed
  // the time, so there is no second step.
  const joinerContext = await browser.newContext();
  const joinerPage = await joinerContext.newPage();
  await joinerPage.goto(
    `/api/auth/dev?name=${encodeURIComponent(joinerName)}&steamId=${joinerSteamId}&redirect=/me`,
  );
  await expect(
    joinerPage.getByText(/Joining as a full player confirms/),
  ).toBeVisible();
  await joinerPage.getByLabel("Dota 2 MMR").fill("3000");
  await joinerPage.getByRole("button", { name: "Join the season" }).click();
  await expect(
    joinerPage.getByText("Ready for draft ✓", { exact: true }),
  ).toBeVisible();
  await expect(
    joinerPage.getByRole("button", { name: "Confirm I’m ready for draft" }),
  ).toHaveCount(0);
  await joinerContext.close();

  // Who has confirmed lives behind the preflight's "Show who" toggle (one
  // count, not a chip on every row). Open it only once React has hydrated
  // it: flipping `open` on the server HTML first is a hydration mismatch.
  const showWho = async () => {
    const who = page.locator("#adm-draft-confirmations");
    await expect
      .poll(() =>
        who.evaluate((el) =>
          Object.keys(el).some((key) => key.startsWith("__reactFiber")),
        ),
      )
      .toBe(true);
    // Hydration is time-sliced and can restart; an idle main thread means
    // it has finished.
    await page.evaluate(
      () => new Promise((resolve) => requestIdleCallback(() => resolve(null))),
    );
    await who.evaluate((el) => ((el as HTMLDetailsElement).open = true));
  };
  await page.reload();
  await showWho();
  for (const who of [name, joinerName]) {
    await expect(
      page
        .getByRole("list", { name: "Ready", exact: true })
        .getByText(who, { exact: false }),
    ).toBeVisible();
  }

  // Moving the date must invalidate the old acknowledgement rather than
  // leaving a misleading permanent ready flag.
  await page.getByLabel(/Draft night/).fill("2026-08-15T19:00");
  await page.getByRole("button", { name: "Update draft night" }).click();
  await expect(page.getByText("Must reconfirm (", { exact: false })).toBeAttached();
  await showWho();
  await expect(
    page
      .getByRole("list", { name: "Must reconfirm", exact: true })
      .getByText(name, { exact: false }),
  ).toBeVisible();

  await playerPage.reload();
  await expect(playerPage.getByText("Reconfirmation required")).toBeVisible();
  await expect(
    playerPage.getByRole("button", { name: "Confirm updated draft time" }),
  ).toBeVisible();
  await playerContext.close();
});

test("removing a captain before any fixtures exist takes one plain confirm", async ({
  page,
}) => {
  // With no schedule only the team goes, so a plain confirm guards it; the
  // typed-name barrier is for once fixtures exist, when removing a captain
  // clears every fixture in the season (danger-submit.test.ts pins that).
  const confirms: string[] = [];
  page.on("dialog", (dialog) => {
    confirms.push(dialog.message());
    void dialog.accept();
  });
  // Captains are made in Signups and kept in Teams, both on People.
  await page.goto(
    "/api/auth/dev?name=Admin&steamId=76561190000000001&admin=1&redirect=/admin/people",
  );

  const dendiRow = await openAdminPerson(page, "Dendi");
  await dendiRow.getByRole("button", { name: "make captain" }).click();
  await expect(
    page.getByRole("heading", { name: "Captains (1)" }),
  ).toBeVisible();

  const captainSection = page
    .getByRole("heading", { name: "Captains (1)" })
    .locator("..");
  await captainSection
    .getByRole("button", { name: "remove", exact: true })
    .click();

  await expect(
    page.getByRole("heading", { name: "Captains (0)" }),
  ).toBeVisible();
  await expect(page.getByText("Dendi's Team", { exact: true })).toHaveCount(0);
  // The confirm names the team that goes and the gentler alternative; no
  // typed-name dialog appears.
  const removal = confirms.filter((message) => message.startsWith("Remove "));
  expect(removal).toHaveLength(1);
  expect(removal[0]).toContain("delete Dendi's Team?");
  expect(removal[0]).toContain("use Change captain instead");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("non-admin sees a clear restricted-access state", async ({ page }) => {
  const steamId = "7656119" + String(Date.now() + 1).slice(-10);
  await page.goto(
    `/api/auth/dev?name=Regular&steamId=${steamId}&redirect=/admin`,
  );
  await expect(page).toHaveURL("/admin");
  await expect(
    page.getByRole("heading", { name: "Admin access required" }),
  ).toBeVisible();
  await expect(
    page.getByText("You do not have administrator access"),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Return to league home" })).toBeVisible();
  // Every tab checks on its own, not just Overview.
  for (const tab of ["/admin/season", "/admin/matches", "/admin/system"]) {
    await page.goto(tab);
    await expect(
      page.getByRole("heading", { name: "Admin access required" }),
      tab,
    ).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Admin sections" })).toHaveCount(0);
  }
});
