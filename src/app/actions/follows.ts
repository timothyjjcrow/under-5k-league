"use server";

import { randomUUID } from "node:crypto";
import { requireUser } from "@/lib/auth";
import { invalidateAutomationGateBestEffort } from "@/lib/automation-gate-invalidation";
import { changeFollow, followInbox, importDeviceFollows, quickFollowChange, type FollowChange, type FollowUpdate } from "@/lib/follow-service";
import type { FollowedIds, FollowedKind } from "@/lib/followed-ids";
import { prisma } from "@/lib/prisma";
import { rateLimit } from "@/lib/rate-limit";

async function subscriber() {
  const user = await requireUser();
  if (!rateLimit("following:" + user.id, { limit: 45, windowMs: 60_000 }, Date.now()).allowed) return null;
  return user.id;
}
const busy = { ok: false, message: "Please wait a minute before changing more alerts." } as const;
const failed = { ok: false, message: "Unable to update alerts. Sign in and try again." } as const;

export async function setFollow(input: FollowChange): Promise<FollowUpdate> {
  try {
    const userId = await subscriber();
    if (!userId) return busy;
    const update = await changeFollow(userId, input);
    if (update.ok) invalidateAutomationGateBestEffort();
    return update;
  } catch { return failed; }
}

/** The star in a list: follow without alerts, or unfollow. */
export async function quickFollow(input: { viewerId: string; kind: FollowedKind; id: string; on: boolean }):
  Promise<{ ok: true } | { ok: false; message: string }> {
  try {
    const user = await requireUser();
    // A captain building a draft shortlist taps far more often than anyone
    // edits alerts, so the star has its own allowance.
    if (!rateLimit("follow-star:" + user.id, { limit: 120, windowMs: 60_000 }, Date.now()).allowed) return busy;
    if (input?.viewerId !== user.id) return switched;
    const result = await quickFollowChange(user.id, input);
    if (!result.ok) return result;
    if (result.discord) invalidateAutomationGateBestEffort();
    return { ok: true };
  } catch { return failed; }
}

/** Null when nothing was saved: the browser keeps its list and tries again. */
export async function importFollows(viewerId: string, device: FollowedIds): Promise<FollowedIds | null> {
  try {
    const userId = await subscriber();
    return userId && userId === viewerId ? await importDeviceFollows(userId, device) : null;
  } catch { return null; }
}

const switched = { ok: false, message: "Account changed. Refresh before updating alerts." } as const;

export async function muteFollowMessages(viewerId: string) {
  try {
    const userId = await subscriber();
    if (!userId) return busy;
    if (viewerId !== userId) return switched;
    await prisma.followRule.updateMany({
      where: { userId, discordId: { not: null } }, data: { discordId: null, revision: randomUUID() },
    });
    invalidateAutomationGateBestEffort();
    return { ok: true, message: "Discord messages for follows are off." };
  } catch { return failed; }
}

export async function markFollowRead(viewerId: string, keys: string[]) {
  try {
    const userId = await subscriber();
    if (!userId) return busy;
    if (viewerId !== userId) return switched;
    if (!Array.isArray(keys) || keys.length > 60 || !keys.every(k => typeof k === "string" && k.length <= 160)) return failed;
    // Only displayed events may be marked. A newly arrived alert stays unread.
    const visible = (await followInbox(userId)).filter(item => !item.read && keys.includes(item.key));
    const readAt = new Date();
    await prisma.$transaction(visible.map(({ key: eventKey }) => prisma.followReceipt.upsert({
      where: { userId_eventKey: { userId, eventKey } }, update: { readAt }, create: { userId, eventKey, readAt },
    })));
    return { ok: true, message: "Marked as read." };
  } catch { return failed; }
}
