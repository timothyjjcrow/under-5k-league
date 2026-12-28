import { createHash, randomUUID } from "node:crypto";
import { prisma } from "./prisma";
import { isUniqueViolation } from "./prisma-errors";
import { getActiveSeason } from "./season";
import { followedIds, followItems } from "./follow-service";
import { followHref, type FollowKind } from "./follow-types";
import { leagueNotices } from "./notification-league";
import { matchNotices } from "./notification-matches";
import { awardNotices } from "./notification-awards";
import {
  defaultKinds, notificationKinds, type BellPreview, type NotificationContext, type NotificationItem, type NotificationKind,
  type Notice, type NotificationPreferences,
} from "./notification-types";

export async function readPreferences(userId: string): Promise<NotificationPreferences> {
  const row = await prisma.notificationPreference.findUnique({ where: { userId } });
  if (!row) return { enabled: defaultKinds, revision: "" };
  const chosen = new Set(row.enabled.split(","));
  return { enabled: notificationKinds.filter(kind => chosen.has(kind)), revision: row.revision };
}

export async function savePreferences(userId: string, input: NotificationPreferences) {
  if (!input || !Array.isArray(input.enabled) || input.enabled.length > notificationKinds.length ||
    typeof input.revision !== "string" || !/^(?:[0-9a-f-]{36})?$/.test(input.revision)) return null;
  const enabled = notificationKinds.filter(kind => input.enabled.includes(kind));
  if (enabled.length !== input.enabled.length) return null;
  const data = { enabled: enabled.join(","), revision: randomUUID() };
  if (input.revision) {
    const result = await prisma.notificationPreference.updateMany({
      where: { userId, revision: input.revision }, data,
    });
    if (!result.count) return null;
  } else {
    try {
      await prisma.notificationPreference.create({ data: { userId, ...data } });
    } catch (error) {
      if (isUniqueViolation(error)) return null;
      throw error;
    }
  }
  return { enabled, revision: data.revision };
}

/** Turn one alert on and leave every other choice alone. False if it didn't save. */
export async function enableNotification(userId: string, kind: NotificationKind) {
  // A settings tab saving between the read and the write wins the revision;
  // read its choices and add to those.
  for (let attempt = 0; attempt < 2; attempt++) {
    const { enabled, revision } = await readPreferences(userId);
    if (enabled.includes(kind)) return true;
    if (await savePreferences(userId, { enabled: [...enabled, kind], revision })) return true;
  }
  return false;
}

export const inboxLimit = 60;

// Store only an opaque per-event ID on read. The key stays stable across
// renders and never overlaps a follow delivery claim (start:, live:, ...).
function webNotice(item: Notice): Notice {
  const digest = createHash("sha256").update(JSON.stringify([item.kind, item.key])).digest("hex");
  return { ...item, key: "notice:" + digest };
}

export async function notificationFeed(userId: string, now = Date.now()) {
  const [{ enabled }, season, everyFollow] = await Promise.all([
    readPreferences(userId), getActiveSeason(),
    prisma.followRule.findMany({
      where: { userId }, orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
    }),
  ]);
  // A follow without alerts is a star in the lists, never news.
  const follows = everyFollow.filter(f => f.categories);
  const ctx: NotificationContext = { userId, season, now, follows, enabled: kind => enabled.includes(kind) };
  const [matches, league, awards, { items: feed }] = await Promise.all([
    matchNotices(ctx), leagueNotices(ctx), awardNotices(ctx),
    ctx.enabled("following") ? followItems(follows, now) : { items: [] },
  ]);
  // A clip featuring the viewer can also match a followed team. Keep the
  // existing follow key and the strictest spoiler choice in that case.
  const clips = new Set(feed.filter(f => f.category === "highlight").map(f => f.href));
  const notices = new Map<string, Notice>();
  for (const item of [...matches, ...league, ...awards]) {
    if (!ctx.enabled(item.kind) || (item.kind === "highlight" && clips.has(item.href))) continue;
    const notice = webNotice(item);
    // Keep the original alert intact. The browser can opt into a neutral
    // label without changing the viewer's follow or Discord settings.
    if (["weeklyHonors", "playoffs", "mvp", "personalBest", "achievement", "leaderboard", "fantasyWin"].includes(item.kind))
      notice.safeTitle = "Match update available";
    if (item.kind === "announcement") notice.safeTitle = "Pinned league announcement";
    notices.set(notice.key, notice);
  }
  for (const item of feed) {
    const { key, title, safeTitle, at, href, followedPlayers } = item;
    notices.set(key, { key, title, safeTitle, at, href, kind: "following", detail: followedPlayers.join(", ") });
  }
  const sorted = [...notices.values()].sort((a, b) =>
    Number(!!b.action) - Number(!!a.action) || b.at - a.at || a.key.localeCompare(b.key),
  ).slice(0, inboxLimit);
  const reads = sorted.length ? await prisma.followReceipt.findMany({
    where: { userId, eventKey: { in: sorted.map(n => n.key) }, readAt: { not: null } },
    select: { eventKey: true },
  }) : [];
  const seen = new Set(reads.map(r => r.eventKey));
  const items = sorted.map(n => ({ ...n, read: seen.has(n.key) }));
  const shortcuts = everyFollow.slice(0, 4).map(({ label, kind, subjectId }) => ({
    label, kind: kind as FollowKind, href: followHref({ kind: kind as FollowKind, subjectId }),
  }));
  return { items, follows: shortcuts, followingCount: everyFollow.length, followed: await followedIds(everyFollow) };
}

export function previewItems(items: NotificationItem[]) {
  // Reserve space for both groups when both have news. Only fill spare
  // slots with older, acknowledged items after every unread item fits.
  const selected: NotificationItem[] = [];
  for (const read of [false, true]) {
    const group = items.filter(n => n.read === read);
    const actions = group.filter(n => n.action);
    const updates = group.filter(n => !n.action);
    const remaining = 4 - selected.length;
    const slots = Math.max(Math.ceil(remaining / 2), remaining - updates.length);
    selected.push(...actions.slice(0, slots));
    selected.push(...updates.slice(0, 4 - selected.length));
    if (selected.length === 4) break;
  }
  return selected;
}

export function feedPreview(userId: string, feed: Awaited<ReturnType<typeof notificationFeed>>): BellPreview {
  const { items, ...links } = feed;
  return { ...links, userId, unread: items.filter(n => !n.read).length, items: previewItems(items) };
}

export async function bellPreview(userId: string): Promise<BellPreview> {
  return feedPreview(userId, await notificationFeed(userId));
}

// Recompute visibility under the session actor. Never acknowledge an item
// arriving since the page was loaded or accept a key from someone else's feed.
export async function markNotificationsRead(userId: string, keys: string[]) {
  if (!Array.isArray(keys) || !keys.length || keys.length > inboxLimit ||
    !keys.every(k => typeof k === "string" && k.length <= 160)) return false;
  const { items } = await notificationFeed(userId);
  const selected = items.filter(n => !n.read && keys.includes(n.key));
  const readAt = new Date();
  await prisma.$transaction(selected.map(({ key: eventKey }) => prisma.followReceipt.upsert({
    where: { userId_eventKey: { userId, eventKey } }, update: { readAt }, create: { userId, eventKey, readAt },
  })));
  return true;
}
