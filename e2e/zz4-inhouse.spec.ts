import { LEAGUE_CONFIG } from "../src/lib/league-config";
import {
  test,
  expect,
  request as pwRequest,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import { mkdir } from "node:fs/promises";
import path from "node:path";

// The inhouse's full browser lifecycle: queue → ready check (accept) →
// captain vote → live draft → ready → in progress — one real page (the
// "observer", who captains one team; a coin toss picks which) plus nine
// API-driven players. Runs
// zz-last: it forms and cancels a lobby, which must not race the earlier
// phase-sensitive league specs.
//
// The seeded demo queue entries are ALREADY AWAY (prisma/seed.ts backdates
// their heartbeat), so the ten fresh players here form a clean lobby.

const BASE = "http://localhost:3210";

/** Dev-login a fresh user and return an authed API context. */
async function apiPlayer(
  name: string,
  steamId: string,
): Promise<APIRequestContext> {
  const ctx = await pwRequest.newContext({ baseURL: BASE });
  const res = await ctx.get(
    `/api/auth/dev?name=${encodeURIComponent(name)}&steamId=${steamId}&redirect=/inhouse`,
  );
  expect(res.ok()).toBe(true);
  return ctx;
}

async function act(
  ctx: APIRequestContext,
  body: Record<string, unknown>,
): Promise<{ ok: boolean; json: Record<string, unknown> }> {
  const res = await ctx.post("/api/inhouse", {
    data: body,
    headers: { Origin: "http://localhost:3210" },
  });
  return { ok: res.ok(), json: await res.json() };
}

/** Uncaught client errors crash silently in raw-HTML checks — track them. */
function trackPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  return errors;
}

async function horizontalOverflow(page: Page): Promise<number> {
  return page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );
}

/**
 * The room's one header row in every stage, on a phone and a desktop: one
 * stage strip naming the stage the room is in, the Sound button on the
 * strip's line (the header and the strip share a row: Tim, 2026-10-10, the
 * whole queue on the first screen), and no sideways scroll. Quick, so the
 * timed stages' clocks aren't at risk.
 */
async function checkRoomHeader(page: Page, stage: string) {
  const viewport = page.viewportSize();
  for (const width of [375, 1280]) {
    await page.setViewportSize({ width, height: 812 });
    const strip = page.locator('ol[aria-label="Inhouse progress"]');
    await expect(strip).toHaveCount(1);
    await expect(strip.locator('li[aria-current="step"]')).toHaveText(
      new RegExp(`${stage}$`),
    );
    const sound = page.getByRole("button", {
      name: /^(Sound on|Muted|Turn on sound)$/,
    });
    await expect(sound).toBeVisible();
    // Both in one read: a new stage glides into view, and two reads of a
    // moving page put the button 13px off a line it sits on.
    const apart = await strip.evaluate((line, button) => {
      const middle = (el: Element) => {
        const box = el.getBoundingClientRect();
        return box.y + box.height / 2;
      };
      return Math.abs(middle(line) - middle(button!));
    }, await sound.elementHandle());
    expect(
      apart,
      `${stage} at ${width}px: Sound sits on the strip's line`,
    ).toBeLessThanOrEqual(6);
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
  }
  if (viewport) await page.setViewportSize(viewport);
}

/** Both rows stay actionable on a timer, even for a spectator well below
 * the next-game queue. Use the longer accept phase to check both layouts. */
async function checkPinnedClock(page: Page) {
  const clock = page.getByRole("button", { name: "Back to the match accept" });
  const tabs = page.getByRole("tablist", { name: "Inhouse" });
  const main = page.locator("[data-inhouse-countdown]");
  const viewport = page.viewportSize();
  await page.emulateMedia({ reducedMotion: "reduce" });
  // A game someone only watches is one line under the queue; folded, it pins
  // nothing.
  const fold = page.locator("summary", { hasText: "is live · Accept" });
  await expect(clock).toHaveCount(0);
  await fold.click();
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 500 });
    // Partially hide just the timer, while its taller row is still visible.
    await expect(async () => {
      await main.evaluate((badge) => {
        const title = document.querySelector(".inhouse-title");
        const inset = title && getComputedStyle(title).position === "sticky"
          ? title.getBoundingClientRect().height : 0;
        window.scrollBy({ top: badge.getBoundingClientRect().top - 54 - inset, behavior: "instant" });
      });
      await expect(clock).toBeInViewport({ timeout: 800 });
    }).toPass({ timeout: 5_000 });
    // The pinned clock and the tabs never cover each other.
    const queue = tabs.getByRole("tab", { name: "Queue" });
    if (await queue.evaluate((el) => el.getBoundingClientRect().bottom > 64)) {
      const button = (await clock.boundingBox())!;
      expect((await queue.boundingBox())!.y).toBeGreaterThanOrEqual(button.y + button.height);
    }
    await clock.press("Enter");
    await expect(page.getByRole("region", { name: "Ready check" })).toBeFocused();
    await expect(clock).toHaveCount(0);
    await expect(main).toBeInViewport({ ratio: 0.99 });
  }
  if (viewport) await page.setViewportSize(viewport);
  await page.emulateMedia({ reducedMotion: null });
}

/**
 * In a game, the other tabs carry a bar with its step and clock, and one
 * button back to it.
 */
async function checkGameBar(page: Page, stage: RegExp) {
  const tabs = page.getByRole("tablist", { name: "Inhouse" });
  await expect(tabs.getByRole("tab", { name: "Game" })).toHaveAttribute("aria-selected", "true");
  await tabs.getByRole("tab", { name: "Ladder" }).click();
  const bar = page.getByRole("region", { name: "Your game" });
  await expect(bar).toContainText(stage);
  await bar.getByRole("button", { name: "Back to game" }).click();
  await expect(bar).toHaveCount(0);
  await expect(tabs.getByRole("tab", { name: "Game" })).toHaveAttribute("aria-selected", "true");
}

/** Optional review artifacts; keep CI's timed ready checks free of capture work. */
async function captureRoom(page: Page, stage: string) {
  const directory = process.env.INHOUSE_UI_CAPTURE_DIR;
  if (!directory) return;
  await mkdir(directory, { recursive: true });
  const viewport = page.viewportSize();
  for (const width of [375, 1440]) {
    await page.setViewportSize({ width, height: 1000 });
    expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
    await page.getByRole("region", { name: "Live inhouse room" }).screenshot({
      path: path.join(directory, `${stage}-${width}.png`),
    });
  }
  if (viewport) await page.setViewportSize(viewport);
}

test("queue join/leave works and the page fits a phone", async ({ page }) => {
  const errors = trackPageErrors(page);
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto(
    "/api/auth/dev?name=IH+Observer&steamId=76561190000002000&redirect=/inhouse",
  );

  // An empty queue is one compact card (the seeded demo entries are away, so
  // they sit on the "waiting to come back" line, never in the ten slots).
  await expect(
    page.getByRole("heading", { name: "Inhouse queue", exact: true }),
  ).toBeVisible();
  const progress = page.getByRole("progressbar", {
    name: "Inhouse queue progress",
  });
  await expect(progress).toHaveAttribute("aria-valuenow", "0");

  await page.getByLabel("MMR").fill("4500");
  await page.getByRole("button", { name: /Join queue/ }).click();
  await expect(progress).toHaveAttribute("aria-valuenow", "1");
  await expect(page.getByRole("button", { name: /Leave queue/ })).toBeVisible();
  // Only an admin can take someone out of the queue.
  await expect(page.getByLabel("Remove from the queue")).toHaveCount(0);
  await checkRoomHeader(page, "Queue");
  await captureRoom(page, "queue");

  // The whole page must fit the phone — no horizontal page scroll.
  expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);

  await page.getByRole("button", { name: /Leave queue/ }).click();
  await expect(progress).toHaveAttribute("aria-valuenow", "0");

  expect(errors).toEqual([]);
});

test("an admin takes a queued player out of the queue", async ({ page }) => {
  const errors = trackPageErrors(page);
  // The admin's confirm.
  page.on("dialog", (d) => d.accept());

  const player = await apiPlayer("IH Removed", "76561190000002500");
  expect((await act(player, { action: "join", mmr: 3000 })).ok).toBe(true);
  // A player can't remove anyone, themselves included: admins only.
  expect((await act(player, { action: "remove", userId: "anyone" })).ok).toBe(false);

  await page.goto(
    "/api/auth/dev?name=IH+Queue+Admin&steamId=76561190000002501&admin=1&redirect=/inhouse",
  );
  const progress = page.getByRole("progressbar", {
    name: "Inhouse queue progress",
  });
  await expect(progress).toHaveAttribute("aria-valuenow", "1");
  // One picker for everyone queued (the seed's away demo players too), each
  // named with their medal and MMR.
  const picker = page.getByLabel("Remove from the queue");
  await picker.selectOption({ label: "IH Removed · 3,000 MMR" });
  await page.getByRole("button", { name: "Remove", exact: true }).click();
  await expect(page.getByText("IH Removed is out of the queue")).toBeVisible();
  await expect(progress).toHaveAttribute("aria-valuenow", "0");

  const after = await act(player, { action: "state" });
  expect((after.json.me as { inQueue: boolean }).inQueue).toBe(false);
  expect(errors).toEqual([]);
});

test("full lobby lifecycle: accept → vote → draft → ready → in progress", async ({
  page,
  browser,
}) => {
  test.setTimeout(180_000);
  const errors = trackPageErrors(page);
  // Nothing in the room opens a browser dialog any more (its confirms ask in
  // place); a stray one would hang the run, so accept it if one appears.
  page.on("dialog", (d) => d.accept());

  // Nine API players queue up (MMRs below the observer's, so the observer
  // captains when the vote lands on Highest MMR; everyone under the inhouse
  // MMR cap, 5,000).
  const players: APIRequestContext[] = [];
  for (let i = 0; i < 9; i++) {
    const ctx = await apiPlayer(`IH Player ${i}`, `7656119000000210${i}`);
    players.push(ctx);
    const joined = await act(ctx, { action: "join", mmr: 4900 - i * 100 });
    expect(joined.ok).toBe(true);
  }

  // The observer joins through the real UI as the tenth — the lobby forms.
  await page.goto(
    "/api/auth/dev?name=IH+Observer&steamId=76561190000002000&redirect=/inhouse",
  );
  await page.getByLabel("MMR").fill("5000");
  await page.getByRole("button", { name: /Join queue/ }).click();

  // Ready check opens — the observer accepts through the real UI…
  await expect(page.getByText("Match found. You in?")).toBeVisible();
  await expect(page.getByRole("timer")).toBeVisible();

  // A signed-out spectator sees the separate next-game path and is never told
  // they are "next in line" for a queue they have not joined.
  const spectatorBrowser = await browser.newContext({ baseURL: BASE });
  const spectatorPage = await spectatorBrowser.newPage();
  const spectatorErrors = trackPageErrors(spectatorPage);
  await spectatorPage.goto("/inhouse");
  await expect(
    spectatorPage.getByRole("heading", { name: "Queue for the next game" }),
  ).toBeVisible();
  await expect(spectatorPage.getByText(/you're next in line/i)).toHaveCount(0);
  // Opens the folded game.
  await checkPinnedClock(spectatorPage);
  await expect(
    spectatorPage.getByText("Spectating · join the next-game queue above."),
  ).toBeVisible();

  await page.getByRole("button", { name: "Accept match" }).click();
  await expect(page.getByText(/Accepted\. Waiting/)).toBeVisible();
  await checkRoomHeader(page, "Accept");
  await captureRoom(page, "ready-check");

  // …and the nine API accepts flip the lobby into the captain vote.
  for (const ctx of players) {
    const accepted = await act(ctx, { action: "accept" });
    expect(accepted.ok).toBe(true);
  }

  // Captain vote opens, clock ticking.
  await expect(page.getByText("Choose your captains")).toBeVisible();
  await expect(page.getByRole("timer")).toBeVisible();
  await checkRoomHeader(page, "Captains");
  await captureRoom(page, "captain-vote");

  // Observer votes through the UI; the nine API votes resolve it early.
  await page.getByRole("button", { name: /Highest MMR/ }).click();
  for (const ctx of players) {
    const voted = await act(ctx, { action: "vote", method: "MMR" });
    expect(voted.ok).toBe(true);
  }

  // Draft view: the observer and the 4900-MMR API player captain, and a coin
  // toss decided which of them is Radiant and which is Dire (Dire picks
  // first), so the run takes whichever seating it was given: "On the clock"
  // while the other captain picks, "You’re on the clock" on the observer's turn.
  await expect(page.getByText(/on the clock/i).first()).toBeVisible();
  await expect(page.getByText(/Draft pool/)).toBeVisible();

  const state = await act(players[0], { action: "state" });
  const rival = state.json.me as {
    isCaptain: boolean;
    isOnClock: boolean;
    myTeam: number | null;
  };
  const lobby = state.json.lobby as {
    pool: { userId: string; name: string }[];
    teams: { team: number; isRadiant: boolean }[];
  };
  expect(rival.isCaptain).toBe(true);
  const observerSide = lobby.teams.find((t) => t.team !== rival.myTeam)!
    .isRadiant
    ? "Radiant"
    : "Dire";

  // When the toss gave the API captain first pick, it makes that pick.
  if (rival.isOnClock) {
    const firstPick = await act(players[0], {
      action: "pick",
      userId: lobby.pool[0].userId,
    });
    expect(firstPick.ok).toBe(true);
  }

  // Now it's the observer's turn — pick through the real UI.
  await expect(page.getByText("Your pick").first()).toBeVisible();
  await checkRoomHeader(page, "Draft");
  await captureRoom(page, "draft");
  // Tapping a player puts the Draft button on that same row.
  await expect(page.getByRole("button", { name: /^Draft / })).toHaveCount(0);
  const firstRow = page
    .getByRole("button", { name: /^Select .* to draft$/ })
    .first();
  await firstRow.click();
  await expect(
    firstRow.locator("..").getByRole("button", { name: /^Draft / }),
  ).toBeVisible();
  await page.getByRole("button", { name: /^Draft / }).click();

  // Administrators have a browser recovery control for a captain whose tab is
  // disconnected or stuck. It is deliberately NOT `isOnClock`: the admin can
  // act, but must not receive the captain's chime/title/"Your pick" alert.
  const adminBrowser = await browser.newContext({ baseURL: BASE });
  const adminPage = await adminBrowser.newPage();
  const adminErrors = trackPageErrors(adminPage);
  await adminPage.goto(
    "/api/auth/dev?name=IH+Admin&steamId=76561190000002999&admin=1&redirect=/inhouse",
  );
  await expect(adminPage.getByText(/Admin recovery:/)).toBeVisible();
  expect(await adminPage.title()).not.toContain("(!) Your pick");
  await adminPage
    .getByRole("button", { name: /^Select .* to draft$/ })
    .first()
    .click();
  const adminDraft = adminPage.getByRole("button", {
    name: /^Admin: draft .* for /,
  });
  await adminDraft.click();
  // Wait for the mutation response before issuing another pick through the API
  // context, otherwise the two recovery actions can race for the same turn.
  await expect(adminDraft).toHaveCount(0);

  // Drive the remaining picks through the same signed-in admin context; the
  // final pool player auto-assigns, so READY arrives without dead-air clock.
  const admin = adminBrowser.request;
  for (let guard = 0; guard < 10; guard++) {
    const s = await act(admin, { action: "state" });
    // The admin isn't playing: the game is one they watch, not `lobby`.
    type Game = { status: string; pool: { userId: string }[] };
    const l = (s.json.otherLobbies as Game[])[0];
    if (!l || l.status !== "DRAFTING") break;
    const picked = await act(admin, {
      action: "pick",
      userId: l.pool[0].userId,
    });
    expect(picked.ok).toBe(true);
  }

  // Teams locked — the setup card tells players how to make the Dota lobby
  // and which voice channel to join (their team's is highlighted).
  await expect(page.getByText("Teams are set!")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Get into the Dota lobby" }),
  ).toBeVisible();
  // The player's own side, straight under the card's heading. No bot here,
  // so no seat report: just the side to sit on (the one the coin toss gave
  // the observer). An admin watching the game plays on neither side and gets
  // none.
  await expect(page.getByRole("status", { name: "Your side" })).toContainText(
    `You're ${observerSide} — take any ${observerSide} slot.`,
  );
  // ...and on a phone's first screen: on a fresh load at 390x664 (an iPhone
  // with Safari's toolbars showing) the whole line sits above the fixed tab
  // bar, so nothing added above the card can push it off unnoticed (boxes
  // are measured where the load leaves them, in the viewport). Its own tab,
  // signed in as the same player, so the room page above keeps its size.
  const phone = await page.context().newPage();
  const phoneErrors = trackPageErrors(phone);
  await phone.setViewportSize({ width: 390, height: 664 });
  await phone.goto("/inhouse");
  const phoneSide = phone.getByRole("status", { name: "Your side" });
  await expect(phoneSide).toContainText(`You're ${observerSide}`);
  const dock = phone.getByRole("navigation", { name: "Quick navigation" });
  await expect(dock).toBeVisible();
  await expect
    .poll(async () => {
      const line = await phoneSide.boundingBox();
      const bar = await dock.boundingBox();
      return line && bar ? line.y + line.height - bar.y : Infinity;
    })
    .toBeLessThanOrEqual(0);
  expect(phoneErrors).toEqual([]);
  await phone.close();
  await expect(
    adminPage.getByRole("heading", { name: "Get into the Dota lobby" }),
  ).toBeVisible();
  await expect(
    adminPage.getByRole("status", { name: "Your side" }),
  ).toHaveCount(0);
  // No lobby bot in this environment: players get the by-hand steps only,
  // never a bot panel that can't help them, and are told who can host.
  await expect(
    page.getByRole("region", { name: "Steam lobby bot" }),
  ).toHaveCount(0);
  await expect(
    page
      .getByLabel("Game setup", { exact: true })
      .getByText(/host must be one of the league's ticket admins/),
  ).toBeVisible();
  await expect(page.getByTitle("Copy lobby name")).toContainText(
    `${LEAGUE_CONFIG.name} Inhouse`,
  );
  await expect(page.getByTitle("Copy password")).toContainText("ggd2l");
  if (LEAGUE_CONFIG.inhouseLeagueConfigured) {
    await expect(page.getByTitle("Copy league ticket")).toContainText(LEAGUE_CONFIG.inhouseLeagueName);
    await expect(page.getByText(/without this ticket, the game will not appear on OpenDota/i)).toBeVisible();
  } else {
    await expect(page.getByTitle("Copy league ticket")).toHaveCount(0);
    await expect(page.getByLabel("Game setup", { exact: true }).getByText(LEAGUE_CONFIG.inhouseLeagueName, { exact: true })).toBeVisible();
    await expect(page.getByText("The league administrators will provide the European ticket before tracked inhouse games begin.")).toBeVisible();
  }
  await expect(page.getByText(/inhouse team [12]/).first()).toBeVisible();

  await checkRoomHeader(page, "Set up");
  await captureRoom(page, "setup");
  await checkGameBar(page, /Teams are set/);

  // The setup phase carries the widest cards in the room (the copy chips and
  // both rosters); the room's other overflow tripwire covers only the QUEUE.
  // Check this phase at the narrowest real phone too.
  await page.setViewportSize({ width: 375, height: 812 });
  await expect(page.getByText("Teams are set!")).toBeVisible();
  expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
  await page.setViewportSize({ width: 1280, height: 720 });

  // Results record from Set up too, so Start is optional: the screen says the
  // result records itself and offers the manual paths behind one disclosure.
  await page.getByRole("button", { name: "Record result" }).click();
  await expect(
    page.getByText(/Played already and no result yet\?/),
  ).toBeVisible();
  await page.getByRole("button", { name: "Record result" }).click();
  await expect(page.getByText(/Played already and no result yet\?/)).toBeHidden();

  // The observer (a captain) starts the game clock from the UI.
  await page.getByRole("button", { name: "Start the game clock" }).click();

  // Live view: pulsing banner, elapsed clock, result note, rosters. A game
  // that just started can't be over, so the manual "Check now" scan stays
  // hidden until the automatic scan's window opens; the match-ID path is
  // there from the start.
  await expect(page.getByText("Game in progress")).toBeVisible();
  // Under way with no bot reporting seats: nothing left to sit in.
  await expect(page.getByRole("status", { name: "Your side" })).toHaveCount(0);
  await expect(
    page.getByText("The result records automatically after the game."),
  ).toBeVisible();
  await expect(page.getByText(/Auto-scan starts in \d+ min\./)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Check OpenDota now" }),
  ).toHaveCount(0);
  // "Game over" shares that window: a game that just started can't be over.
  await expect(
    page.getByRole("button", { name: "Game over — queue again" }),
  ).toHaveCount(0);
  await expect(page.getByText("Record by match ID")).toBeVisible();
  await expect(page.getByText("Radiant").first()).toBeVisible();
  await expect(page.getByText("Dire").first()).toBeVisible();
  await checkRoomHeader(page, "Play");
  await captureRoom(page, "in-progress");

  // A normal bystander can still line up while this game is live. Signed-out
  // visitors get a sign-in path; after signing in they can join, see an honest
  // NEXT-game queue, and leave again without touching the active lobby.
  await expect(
    spectatorPage.getByRole("heading", { name: "Queue for the next game" }),
  ).toBeVisible();
  const signInForNext = spectatorPage.getByRole("link", {
    name: "Sign in for next game",
  });
  // Signing in comes back to the queue's invite link, which joins them.
  await expect(signInForNext).toHaveAttribute(
    "href",
    "/login?next=%2Finhouse%3Fjoin%3D1",
  );

  await spectatorPage.goto(
    "/api/auth/dev?name=IH+Next+Player&steamId=76561190000002997&redirect=/inhouse",
  );
  // One game is live and a second slot is free: ten more start another game.
  await expect(
    spectatorPage.getByText(
      "This game is underway. Ten in the queue start another game alongside it.",
    ),
  ).toBeVisible();
  await spectatorPage.getByLabel("MMR").fill("4200");
  await spectatorPage
    .getByRole("button", { name: /Join next-game queue/ })
    .click();
  await expect(
    spectatorPage.getByRole("heading", { name: "Next-game queue" }),
  ).toBeVisible();
  await expect(
    spectatorPage.getByText("First 10 in → ready check"),
  ).toBeVisible();
  await expect(
    spectatorPage.getByRole("progressbar", {
      name: "Next-game queue progress",
    }),
  ).toBeVisible();
  await spectatorPage.getByRole("button", { name: "Leave queue" }).click();
  await expect(
    spectatorPage.getByRole("heading", { name: "Queue for the next game" }),
  ).toBeVisible();
  expect(spectatorErrors).toEqual([]);
  await spectatorBrowser.close();

  // Clean up through the BROWSER: an admin scraps the live lobby so a re-run
  // starts from a clean queue. A live game needs no override any more (that
  // existed only for Cred staked on it), so the plain cancel is the one
  // control. It asks in place: a tap shows the question, "Scrap it" sends it,
  // and "Keep it" puts the control back without sending anything.
  await page.goto(
    "/api/auth/dev?name=IH+Admin+UI&steamId=76561190000002998&admin=1&redirect=/inhouse",
  );
  await expect(
    page.getByRole("button", { name: /force-cancel/i }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Admin: cancel this lobby" }).click();
  await page.getByRole("button", { name: "Keep it" }).click();
  await expect(
    page.getByRole("button", { name: "Admin: cancel this lobby" }),
  ).toBeFocused();
  await page.getByRole("button", { name: "Admin: cancel this lobby" }).click();
  await page.getByRole("button", { name: "Scrap it" }).click();
  // The slot is free again: the room falls back to the queue view.
  await expect(
    page.getByRole("heading", { name: "Inhouse queue", exact: true }),
  ).toBeVisible();
  // The ten re-queued players are away until their own tabs check in. They
  // are listed on one line under the queue, not in its slots, so the count
  // and what is shown agree.
  await expect(
    page.getByRole("progressbar", { name: "Inhouse queue progress" }),
  ).toHaveAttribute("aria-valuenow", "0");
  await expect(
    page.getByText(/Waiting for \d+ players to come back/),
  ).toBeVisible();
  // …and the server agrees there is no live game holding it.
  const after = await act(admin, { action: "state" });
  expect(after.json.lobby).toBeNull();
  expect(after.json.liveGames).toBe(0);

  expect(errors).toEqual([]);
  expect(adminErrors).toEqual([]);

  for (const ctx of players) await ctx.dispose();
  await adminBrowser.close();
});
