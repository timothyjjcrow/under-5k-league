import { beforeEach, expect, it, vi } from "vitest";
import { changeNotifications, readNotifications, turnOnSignupAlert } from "@/app/actions/notifications";
import { GET } from "@/app/api/notifications/route";
import { getSessionUser } from "@/lib/auth";
import { readPreferences, notificationFeed, previewItems } from "@/lib/notification-service";
import { defaultKinds, notificationKinds, type NotificationItem } from "@/lib/notification-types";
import { prisma } from "@/lib/prisma";
import { __resetRateLimits } from "@/lib/rate-limit";
import { makeSeason, makeUser, sessionFor } from "./factories";

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/auth", () => ({ getSessionUser: vi.fn() }));
const session = vi.mocked(getSessionUser);
beforeEach(() => {
  session.mockReset();
  __resetRateLimits();
});

it("keeps private preferences account-bound, including mute-all and stale tabs", async () => {
  const a = await makeUser("A");
  const b = await makeUser("B");
  const off = { enabled: [], revision: "" };
  expect((await GET()).status).toBe(401);
  expect(await changeNotifications(a.id, off)).toBeNull();
  session.mockResolvedValue(sessionFor(a));
  expect(await changeNotifications(b.id, off)).toBeNull();
  expect(await readNotifications(b.id, ["event"])).toBe(false);
  expect(await readPreferences(a.id)).toEqual({ enabled: defaultKinds, revision: "" });
  expect(defaultKinds).toContain("kickoff");
  expect(defaultKinds).toContain("following");
  expect(defaultKinds).not.toContain("queue");
  expect(defaultKinds).not.toContain("leaderboard");
  expect(defaultKinds).not.toContain("picksLock");
  expect(new Set(notificationKinds).size).toBe(notificationKinds.length);
  expect(await changeNotifications(a.id, { ...off, enabled: ["checkin", "checkin"] })).toBeNull();
  expect(await changeNotifications(a.id, { ...off, enabled: ["bad" as never] })).toBeNull();
  const saved = await changeNotifications(a.id, off);
  expect(saved).toMatchObject({ enabled: [] });
  expect(await changeNotifications(a.id, off)).toBeNull();
  expect(await readPreferences(a.id)).toEqual(saved);
  expect(await readPreferences(b.id)).toEqual({ enabled: defaultKinds, revision: "" });
  const update = { revision: saved!.revision, enabled: notificationKinds };
  expect(await changeNotifications(a.id, update)).toMatchObject({ enabled: notificationKinds });
  expect(await changeNotifications(a.id, update)).toBeNull();
  await prisma.user.delete({ where: { id: a.id } });
  expect(await prisma.notificationPreference.count({ where: { userId: a.id } })).toBe(0);
});

it("turns the signup alert back on without touching the player's other choices", async () => {
  const a = await makeUser("A");
  session.mockResolvedValue(null);
  expect(await turnOnSignupAlert()).toMatchObject({ error: expect.any(String) });
  session.mockResolvedValue(sessionFor(a));
  await changeNotifications(a.id, { enabled: ["checkin"], revision: "" });
  expect(await turnOnSignupAlert()).toMatchObject({ message: expect.any(String) });
  const saved = await readPreferences(a.id);
  expect([...saved.enabled].sort()).toEqual(["checkin", "registration"]);
  // Pressing it again saves nothing, so an open settings tab stays current.
  expect(await turnOnSignupAlert()).toMatchObject({ message: expect.any(String) });
  expect(await readPreferences(a.id)).toEqual(saved);
});

it("acknowledges only the displayed events and leaves fresh alerts and Discord settings alone", async () => {
  const a = await makeUser("A");
  const b = await makeUser("B");
  session.mockResolvedValue(sessionFor(a));
  const where = { userId: a.id };
  await prisma.followRule.create({ data: { ...where, kind: "player", subjectId: b.id, label: b.name,
    categories: "result", updatedAt: new Date(), discordId: "123456789", revision: "initial" } });
  await prisma.newsPost.create({ data: { pinned: true, title: "Notice one", body: "Private fixture" } });
  const response = await GET();
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toContain("no-store");
  const preview = await response.json();
  expect(preview).toMatchObject({ userId: a.id, unread: 1, followingCount: 1 });
  expect(JSON.stringify(preview)).not.toContain("123456789");
  const keys = [preview.items[0].key, "not-displayed"];
  await prisma.newsPost.create({ data: { pinned: true, title: "Notice two", body: "Fixture" } });
  expect(await readNotifications(a.id, keys)).toBe(true);
  expect(await readNotifications(a.id, new Array(61).fill(keys[0]))).toBe(false);
  expect((await notificationFeed(a.id)).items.filter(n => !n.read).map(n => n.title)).toEqual(["Notice two"]);
  expect(await prisma.followReceipt.findMany({ where })).toMatchObject([
    { eventKey: keys[0], attemptedAt: null, outcome: null },
  ]);
  await changeNotifications(a.id, { revision: "", enabled: [] });
  expect((await notificationFeed(a.id)).items).toEqual([]);
  expect((await prisma.followRule.findFirstOrThrow({ where })).discordId).toBe("123456789");
  session.mockResolvedValue(sessionFor(b));
  expect(await (await GET()).json()).toMatchObject({ userId: b.id, unread: 2, followingCount: 0 });
});

it("resolves an action when it is completed, independently of whether it was read", async () => {
  const { id: seasonId } = await makeSeason();
  await prisma.season.update({ where: { id: seasonId }, data: { rollCallOpenedAt: new Date(), matchSchedule: "Saturday 2pm" } });
  const { id: userId } = await makeUser("Participant");
  await prisma.registration.create({ data: { seasonId, userId, type: "PLAYER" } });
  expect((await notificationFeed(userId)).items).toMatchObject([{ kind: "rollCall", action: true }]);
  await prisma.rollCallAnswer.create({ data: { seasonId, userId, matchNight: "Sat 2:00 PM" } });
  expect((await notificationFeed(userId)).items).toEqual([]);
});

it("keeps the preview small and makes room for both attention and recent updates", () => {
  const items: NotificationItem[] = Array.from({ length: 9 }, (_, i) => ({
    key: String(i), kind: "announcement", at: 10 - i, action: i < 4, title: "News", href: "/news", read: i === 0 || i === 4,
  }));
  expect(previewItems(items).map(i => i.key)).toEqual(["1", "2", "5", "6"]);
  const tasks = items.map(item => ({ ...item, read: !item.action }));
  expect(previewItems(tasks).map(i => i.key)).toEqual(["0", "1", "2", "3"]);
  const news = items.map(item => ({ ...item, read: !!item.action }));
  expect(previewItems(news).map(i => i.key)).toEqual(["4", "5", "6", "7"]);
});
