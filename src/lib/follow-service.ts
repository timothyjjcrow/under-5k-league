import { randomUUID } from "node:crypto";
import { cache } from "react";
import { prisma } from "./prisma";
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
const limit = 50;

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
  return (await loadTvCoverage()).creators.find(s => s.subjectId === subjectId)?.label;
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
    !Array.isArray(input.categories) || !input.categories.length || input.categories.length > allowed.length ||
    !input.categories.every(v => allowed.includes(v)) || new Set(input.categories).size !== input.categories.length) return bad;
  const categories = allowed.filter(v => input.categories.includes(v)).join(",");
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
      if (!revision) {
        if (await tx.followRule.count({ where: { userId } }) >= limit) {
          return { ok: false, message: "You have 50 follows. Remove one to add another." };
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

export async function followItems(rows: FollowRow[], now: number) {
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
