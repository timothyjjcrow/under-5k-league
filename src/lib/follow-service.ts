import { randomUUID } from "node:crypto";
import { cache } from "react";
import type { Prisma } from "@prisma/client";
import { prisma } from "./prisma";
import { followedKinds, type FollowedIds, type FollowedKind } from "./followed-ids";
import { retrySerializable } from "./serializable-retry";
import { isUniqueViolation } from "./prisma-errors";
import { castRemindersEnabled } from "./cast-reminders";
import { hasJoinedLeague } from "./profile-footprint";
import { loadTvCoverage } from "./match-stream-service";
import { inboxEvents } from "./follow-events";
import {
  followKinds, categoryKeys, allowedCategories, matchingFollowRules,
  type FollowCategory, type FollowKind, type FollowRow, type FollowTarget, type FollowView, type LiveFollow,
} from "./follow-types";

export type FollowChange = FollowTarget & {
  viewerId: string;
  categories: FollowCategory[]; hideScores: boolean; discord: boolean; revision: string; remove?: boolean;
};
export type FollowUpdate = { ok: true; rule: FollowView | null } | { ok: false; message: string };
const bad = { ok: false, message: "Check the follow settings and try again." } as const;
const stale = { ok: false, message: "These settings changed. Refresh before saving again." } as const;
const unavailable = { ok: false, message: "This profile, team or stream is no longer available." } as const;
const link = { ok: false, message: "Check your Discord link and notification settings." } as const;
// Rules that can alert cost work in every feed and delivery; a quiet follow
// is only a remembered id.
const limit = 50;
const quietLimit = 200;
const QUIET = "";

function view(row: FollowRow & { revision: string }, linked: string | null): FollowView {
  return {
    id: row.id, kind: row.kind as FollowKind, subjectId: row.subjectId,
    label: row.label, categories: categoryKeys.filter(k => row.categories.split(",").includes(k)),
    discord: !!linked && linked === row.discordId, hideScores: row.hideScores, revision: row.revision,
  };
}

export const followSettings = cache(async (userId: string) => {
  const [user, rows] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { discordId: true } }),
    prisma.followRule.findMany({ where: { userId }, orderBy: [{ updatedAt: "desc" }, { id: "asc" }] }),
  ]);
  const discord = user?.discordId ?? null;
  return {
    rows, rules: rows.map(row => view(row, discord)),
    allowDiscord: !!discord && /^\d{5,25}$/.test(discord) && castRemindersEnabled(),
  };
});

async function targetLabel({ kind, subjectId }: FollowTarget) {
  if (kind === "team") {
    return (await prisma.team.findFirst({
      where: { id: subjectId, withdrawn: false, season: { isActive: true } }, select: { name: true },
    }))?.name;
  }
  if (kind === "player") {
    if (!await hasJoinedLeague(subjectId)) return;
    return (await prisma.user.findUnique({ where: { id: subjectId }, select: { name: true } }))?.name;
  }
  const live = (await loadTvCoverage()).creators.find(s => s.subjectId === subjectId)?.label;
  // A channel that has broadcast a league series keeps a public caster page.
  return live ?? (await prisma.streamChannel.findFirst({
    where: { twitchUserId: subjectId, broadcasts: { some: {} } }, select: { login: true },
  }))?.login;
}

async function overLimit(db: Prisma.TransactionClient, key: FollowTarget & { userId: string }, quiet: boolean) {
  const { userId, ...own } = key;
  const others = await db.followRule.count({
    where: { userId, NOT: own, categories: quiet ? QUIET : { not: QUIET } },
  });
  if (others < (quiet ? quietLimit : limit)) return null;
  return quiet ? "You follow 200 already. Unfollow some to add another."
    : "You have alerts on for 50 follows. Turn some off to add another.";
}

/** The ids behind these follows, for the lists that show a star beside them. */
export async function followedIds(rows: readonly Pick<FollowRow, "kind" | "subjectId" | "categories">[]): Promise<FollowedIds> {
  const channels = rows.some(r => r.kind === "streamer") ? await prisma.streamChannel.findMany({
    where: { twitchUserId: { in: rows.filter(r => r.kind === "streamer").map(r => r.subjectId) } },
    select: { twitchUserId: true, userId: true },
  }) : [];
  const owner = new Map(channels.map(c => [c.twitchUserId, c.userId]));
  const ids: FollowedIds = { teams: [], players: [], channels: [], alerts: [] };
  for (const { kind, subjectId, categories } of rows) {
    const id = kind === "streamer" ? owner.get(subjectId) : subjectId;
    if (!id) continue;
    ids[kind === "streamer" ? "channels" : kind === "team" ? "teams" : "players"].push(id);
    if (categories !== QUIET) ids.alerts.push(id);
  }
  return ids;
}

async function quickTarget(kind: FollowedKind, id: string): Promise<FollowTarget | null> {
  if (kind !== "channels") return { kind: kind === "teams" ? "team" : "player", subjectId: id };
  const channel = await prisma.streamChannel.findUnique({ where: { userId: id }, select: { twitchUserId: true } });
  return channel && { kind: "streamer", subjectId: channel.twitchUserId };
}

const validId = (id: unknown): id is string => typeof id === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(id);

/** One tap in a list: follow without alerts, or stop following. */
export async function quickFollowChange(userId: string, input: { kind: FollowedKind; id: string; on: boolean }):
  Promise<{ ok: true; discord: boolean } | { ok: false; message: string }> {
  if (!followedKinds.includes(input.kind) || !validId(input.id) || typeof input.on !== "boolean") return bad;
  const target = await quickTarget(input.kind, input.id);
  if (!target) return unavailable;
  const key = { userId, ...target };
  if (!input.on) {
    const removed = await prisma.followRule.findFirst({ where: key, select: { discordId: true } });
    await prisma.followRule.deleteMany({ where: key });
    return { ok: true, discord: !!removed?.discordId };
  }
  const label = await targetLabel(target);
  if (!label) return unavailable;
  const full = await overLimit(prisma, key, true);
  if (full) return { ok: false, message: full };
  try {
    await prisma.followRule.create({ data: { ...key, label: label.slice(0, 150), categories: QUIET, hideScores: true,
      revision: randomUUID(), updatedAt: new Date() } });
  } catch (error) {
    // Already followed, perhaps with alerts on another device: leave it alone.
    if (!isUniqueViolation(error)) throw error;
  }
  return { ok: true, discord: false };
}

/** Follows kept on a device before signing in join the account, without alerts. */
export async function importDeviceFollows(userId: string, device: FollowedIds): Promise<FollowedIds> {
  for (const kind of followedKinds) {
    if (!Array.isArray(device?.[kind])) continue;
    for (const id of device[kind].slice(0, quietLimit)) {
      if (validId(id)) await quickFollowChange(userId, { kind, id, on: true });
    }
  }
  return followedIds(await prisma.followRule.findMany({ where: { userId } }));
}

export async function changeFollow(userId: string, input: FollowChange): Promise<FollowUpdate> {
  if (!userId || !input || !followKinds.includes(input.kind) ||
    typeof input.subjectId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(input.subjectId) ||
    typeof input.revision !== "string" || !/^(?:[0-9a-f-]{36})?$/.test(input.revision) ||
    (input.remove !== undefined && typeof input.remove !== "boolean")) return bad;
  if (input.viewerId !== userId) return { ok: false, message: "Account changed. Refresh before editing follows." };
  const { kind, subjectId, revision } = input;
  const key = { userId, kind, subjectId };
  if (input.remove) {
    if (!revision) return bad;
    const deleted = await prisma.followRule.deleteMany({ where: { ...key, revision } });
    return deleted.count ? { ok: true, rule: null } : stale;
  }
  const allowed = allowedCategories(kind);
  if (typeof input.hideScores !== "boolean" || typeof input.discord !== "boolean" ||
    !Array.isArray(input.categories) || input.categories.length > allowed.length ||
    !input.categories.every(v => allowed.includes(v)) || new Set(input.categories).size !== input.categories.length) return bad;
  const categories = allowed.filter(v => input.categories.includes(v)).join(",");
  // No categories is a follow without alerts, so there is nothing to DM.
  if (!categories && input.discord) return bad;
  const account = input.discord ? (await prisma.user.findUnique({ where: { id: userId }, select: { discordId: true } }))?.discordId : null;
  if (input.discord && (!account || !/^\d{5,25}$/.test(account) || !castRemindersEnabled())) return link;
  // Existing rules can be changed or removed after the broadcast ends.
  const label = revision ? null : await targetLabel(key);
  if (!revision && !label) return unavailable;
  try {
    return await retrySerializable(() => prisma.$transaction<FollowUpdate>(async tx => {
      if (account) {
        // Take the same parent row lock as Discord replacement and unlink.
        // If a retry observes a new identity it cannot inherit consent.
        const current = await tx.user.updateMany({
          where: { id: userId, discordId: account }, data: { discordId: account },
        });
        if (current.count !== 1) return link;
      }
      const data = { updatedAt: new Date(), categories, hideScores: input.hideScores, discordId: account ?? null, revision: randomUUID() };
      const full = await overLimit(tx, key, !categories);
      if (full) return { ok: false, message: full };
      if (!revision) {
        // A star tapped in a list may have made a follow without alerts
        // since this page loaded: give that one the alerts chosen here.
        const quiet = await tx.followRule.updateMany({ where: { ...key, categories: QUIET }, data });
        if (quiet.count) {
          return { ok: true, rule: view(await tx.followRule.findUniqueOrThrow({ where: { userId_kind_subjectId: key } }), account ?? null) };
        }
        const row = await tx.followRule.create({ data: { ...key, ...data, label: label!.slice(0, 150) } });
        return { ok: true, rule: view(row, account ?? null) };
      }
      const result = await tx.followRule.updateMany({ where: { ...key, revision }, data });
      if (!result.count) return stale;
      const row = await tx.followRule.findUniqueOrThrow({ where: { userId_kind_subjectId: key } });
      return { ok: true, rule: view(row, account ?? null) };
    }, { isolationLevel: "Serializable" }));
  } catch (e) {
    if (isUniqueViolation(e)) return stale;
    throw e;
  }
}

export type InboxItem = {
  key: string; title: string; safeTitle: string; href: string; at: number; category: FollowCategory;
  followedPlayers: string[]; read: boolean; outcome: string | null;
};

export async function followInbox(userId: string, now = Date.now()): Promise<InboxItem[]> {
  return (await followingFeed(userId, now)).items;
}

export async function followingFeed(userId: string, now = Date.now()): Promise<{
  items: InboxItem[]; liveChannels: Map<string, LiveFollow>;
}> {
  const { rows } = await followSettings(userId);
  const { items, liveChannels } = await followItems(rows, now);
  if (!items.length) return { items: [], liveChannels };
  const receipts = await prisma.followReceipt.findMany({ where: { userId, eventKey: { in: items.map(i => i.key) } },
    select: { eventKey: true, readAt: true, outcome: true } });
  const byKey = new Map(receipts.map(r => [r.eventKey, r]));
  return {
    items: items.map(i => ({ ...i, read: !!byKey.get(i.key)?.readAt, outcome: byKey.get(i.key)?.outcome ?? null })),
    liveChannels,
  };
}

export async function followItems(follows: FollowRow[], now: number) {
  const rows = follows.filter(r => r.categories);
  if (!rows.length) return { items: [], liveChannels: new Map() };
  const since = Math.max(now - 7 * 86_400_000, Math.min(...rows.map(r => r.updatedAt.getTime())));
  const categories = categoryKeys.filter(k => rows.some(r => r.categories.split(",").includes(k)));
  const { events, liveChannels } = await inboxEvents(now, since, categories, rows);
  const items = events.flatMap(event => {
    const matches = matchingFollowRules(rows, event);
    if (!matches.length) return [];
    // Name the followed players in a series, but keep record holders and
    // highlight subjects out of the metadata of spoiler-safe alerts.
    const followedPlayers = event.category === "start" || event.category === "live" || event.category === "result"
      ? matches.filter(rule => rule.kind === "player").map(rule => rule.label)
      : [];
    return [{
      key: event.key, category: event.category, at: event.at, href: event.href, followedPlayers,
      safeTitle: event.safeTitle,
      title: matches.some(rule => rule.hideScores) ? event.safeTitle : event.title,
    }];
  }).sort((a, b) => b.at - a.at || a.key.localeCompare(b.key)).slice(0, 60);
  return { items, liveChannels };
}
