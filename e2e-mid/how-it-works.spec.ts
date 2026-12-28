import { test, expect } from "@playwright/test";
import { expectNoHorizontalOverflow, trackPageErrors, untilHydrated } from "./helpers";

test("during the season How it works asks newcomers to stand in", async ({
  page,
}) => {
  const assertNoErrors = trackPageErrors(page);
  await page.goto("/how-it-works");
  const main = page.locator("#main");
  await expect(main.getByText("Standin signups open", { exact: true })).toBeVisible();
  await expect(main.locator('[aria-current="step"]')).toContainText("Weekly matches and playoffs");
  // Player signups are closed mid-season; standins can still sign up. The
  // rule is Home's "Register as a standin" rule.
  // Dev login is on in e2e, so sign-in goes through /login (with only Steam
  // it goes straight to Steam); the note beside it says what is shared.
  await expect(
    main.getByRole("link", { name: "Register as a standin" }),
  ).toHaveAttribute("href", "/login?next=/me");
  await expect(
    main.getByText(/so we never see your password or email\.$/),
  ).toBeVisible();
  await expect(main.getByRole("link", { name: /^Join / })).toHaveCount(0);
  await expect(
    main.getByRole("link", { name: "Join our Discord" }),
  ).toHaveCount(0);
  await main.getByRole("link", { name: "inhouses", exact: true }).click();
  await expect(page).toHaveURL(/\/inhouse$/);
  await page.goto("/login?next=/me");
  await expect(main).toContainText("Standin signups are open for");
  assertNoErrors();
});

test("a shared match offers guest access while preserving the Steam return path", async ({ page }) => {
  const next = encodeURIComponent("/matches/fixture-1?via=invite#check-in");
  await page.goto(`/login?next=${next}`);
  const main = page.locator("#main");
  await expect(main.getByRole("link", { name: "Sign in through Steam" }))
    .toHaveAttribute("href", `/api/auth/steam?next=${next}`);
  await expect(main.getByRole("link", { name: /View the match as a guest/ }))
    .toHaveAttribute("href", "/matches/fixture-1");
});

test("My account previews a match day without saving an absence", async ({ page }) => {
  // stage.ts assigns this captain a timed, scheduled fixture.
  const assertNoErrors = trackPageErrors(page);
  await page.setViewportSize({ width: 320, height: 840 });
  await page.goto("/api/auth/dev?name=Flow+Captain&steamId=76561190000991001&redirect=/me");
  // One availability link, beside the title; the away card stays on the page
  // and /me/availability links to it.
  await expect(page.getByRole("navigation", { name: "Account pages" }).getByRole("link", { name: "Availability" }))
    .toHaveAttribute("href", "/me/availability");
  // Arrive fresh, as a shared link does. Adding the hash to the open page
  // before its router starts lets the router put the bare /me back.
  await page.goto("about:blank");
  await page.goto("/me#profile-away");
  // While streaming, React briefly holds a hidden copy outside main.
  const card = page.locator("#main").locator("#profile-away");
  await expect(card).toBeInViewport();
  const shortcut = card.getByRole("button", { name: /^Use this day/ }).first();
  await untilHydrated(page, shortcut);
  await shortcut.click();
  await expect(card.getByRole("button", { name: /Mark me out for/ })).toBeEnabled();
  await expect(card.getByText("Will be out", { exact: true }).first()).toBeVisible();
  await expectNoHorizontalOverflow(page, "Away preview at 320px");
  await card.getByRole("button", { name: "Clear dates" }).click();
  await expect(card.getByLabel("Away from")).toHaveValue("");
  await expect(card.getByLabel("Back on")).toHaveValue("");
  await expect(card.getByRole("button", { name: "Mark me out" })).toBeDisabled();
  assertNoErrors();
});

test("a link to a section waits while that section is still arriving", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 840 });
  await page.goto("/api/auth/dev?name=Flow+Captain&steamId=76561190000991001&redirect=/me");
  const card = page.locator("#main #profile-away");
  await untilHydrated(page, card);
  // React streams content into a hidden container, then moves the same
  // elements into the page. Put the card back in that state for the jump.
  await page.evaluate(async () => {
    const away = document.getElementById("profile-away")!;
    const place = document.createComment("away");
    away.replaceWith(place);
    const holder = document.createElement("div");
    holder.hidden = true;
    holder.id = "S:9";
    holder.append(away);
    document.body.append(holder);
    const settled = () => new Promise((resolve) => setTimeout(resolve, 200));
    location.hash = "profile-away";
    await settled();
    place.replaceWith(away);
    holder.remove();
    await settled();
  });
  await expect(card).toBeInViewport();
});
