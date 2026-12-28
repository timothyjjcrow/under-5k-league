import { PrismaClient } from "@prisma/client";
import { devices, expect, test, type Page } from "@playwright/test";
import { MID_DB_URL } from "../playwright.midseason.config";
import { expectNoHorizontalOverflow, trackPageErrors, untilHydrated } from "./helpers";

// The "Phone alerts" box on Alerts. A test browser has no push service, so
// its half is faked here; what is really sent is phone-alerts.itest.ts.
const db = new PrismaClient({ datasources: { db: { url: MID_DB_URL } } });
test.afterAll(() => db.$disconnect());

async function fakePush(page: Page, answer: "granted" | "denied") {
  await page.addInitScript((reply) => {
    // A real point on the curve: the server refuses anything else.
    const keys = {
      p256dh: "BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4",
      auth: "BTBZMqHH6r4Tts7J_aSIgg",
    };
    const store = window.localStorage;
    const permission = () => store.getItem("fakePermission") ?? "default";
    Object.defineProperty(Notification, "permission", { get: permission });
    Notification.requestPermission = async () => {
      store.setItem("fakePermission", reply);
      return reply;
    };
    const subscription = {
      toJSON: () => ({ endpoint: "https://fcm.googleapis.com/fcm/send/e2e-phone", keys }),
      unsubscribe: async () => { store.removeItem("fakePush"); return true; },
    };
    PushManager.prototype.getSubscription = async () =>
      (store.getItem("fakePush") ? subscription : null) as unknown as PushSubscription;
    PushManager.prototype.subscribe = async () => {
      store.setItem("fakePush", "1");
      return subscription as unknown as PushSubscription;
    };
  }, answer);
}

async function openAlerts(page: Page) {
  const member = await db.teamMember.findFirstOrThrow({
    where: { season: { isActive: true }, isCaptain: false }, orderBy: { id: "asc" }, include: { user: true },
  });
  await db.phoneAlert.deleteMany({ where: { userId: member.userId } });
  await page.goto(`/api/auth/dev?${new URLSearchParams({
    steamId: member.user.steamId, name: member.user.name, redirect: "/me/notifications",
  })}`);
  const box = page.locator("[data-phone-alerts]");
  await expect(box.getByRole("heading", { name: "Phone alerts" })).toBeVisible();
  return { box, userId: member.userId };
}

test.describe("on an Android phone", () => {
  test.use({ userAgent: devices["Pixel 7"].userAgent, viewport: { width: 390, height: 844 } });

  test("alerts turn on for this phone, keep their choices and stop at sign-out", async ({ page }) => {
    const noErrors = trackPageErrors(page);
    await fakePush(page, "granted");
    const { box, userId } = await openAlerts(page);
    const phones = () => db.phoneAlert.findMany({ where: { userId } });
    const on = box.getByRole("button", { name: "Turn on for this phone" });
    await untilHydrated(page, on);
    await on.click();
    await expect(box).toContainText("On for this phone");
    const follows = box.getByRole("checkbox", { name: "Someone you follow plays or goes live" });
    await expect(box.getByRole("checkbox", { name: "Inhouse match found" })).toBeChecked();
    await expect(box.getByRole("checkbox", { name: "Check-in and kickoff" })).toBeChecked();
    await expect(follows).not.toBeChecked();
    expect(await phones()).toHaveLength(1);
    await expectNoHorizontalOverflow(page, "phone alerts turned on");

    await follows.click();
    await expect.poll(async () => (await phones())[0]?.following).toBe(true);
    await page.reload();
    await expect(follows).toBeChecked();

    // A phone passed on must not keep ringing for its last owner.
    const signedOut = await page.request.post("/api/auth/logout", {
      headers: { origin: new URL(page.url()).origin }, maxRedirects: 0,
    });
    expect(signedOut.status()).toBe(303);
    expect(await phones()).toHaveLength(0);
    noErrors();
  });

  test("a phone that says no is told so, and nothing is kept", async ({ page }) => {
    const noErrors = trackPageErrors(page);
    await fakePush(page, "denied");
    const { box, userId } = await openAlerts(page);
    const on = box.getByRole("button", { name: "Turn on for this phone" });
    await untilHydrated(page, on);
    await on.click();
    await expect(box.getByRole("alert")).toContainText("didn't allow notifications");
    await expect(box).toContainText("Allow them in your phone’s settings");
    expect(await db.phoneAlert.count({ where: { userId } })).toBe(0);
    noErrors();
  });
});

test.describe("on an iPhone", () => {
  test.use({ userAgent: devices["iPhone 13"].userAgent, viewport: { width: 390, height: 664 } });

  test("the box gives the Home Screen steps instead of a button that can't work", async ({ page }) => {
    const noErrors = trackPageErrors(page);
    const { box } = await openAlerts(page);
    await expect(box).toContainText("Tap Share, then Add to Home Screen.");
    await expect(box.getByRole("button")).toHaveCount(0);
    await expectNoHorizontalOverflow(page, "iPhone steps");
    noErrors();
  });
});

test("a computer is sent to its phone, and can remove one it has lost", async ({ page }) => {
  const noErrors = trackPageErrors(page);
  const { box, userId } = await openAlerts(page);
  await expect(box).toContainText("Open this page on your phone to turn them on.");
  await db.phoneAlert.create({ data: {
    userId, endpoint: "https://fcm.googleapis.com/fcm/send/e2e-lost", p256dh: "x", auth: "x", label: "iPhone",
  } });
  await page.reload();
  const remove = box.getByRole("button", { name: /^Remove iPhone/ });
  await untilHydrated(page, remove);
  await remove.click();
  await expect(remove).toHaveCount(0);
  expect(await db.phoneAlert.count({ where: { userId } })).toBe(0);
  noErrors();
});
