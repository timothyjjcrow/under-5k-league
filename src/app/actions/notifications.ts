"use server";

import { getSessionUser } from "@/lib/auth";
import { markNotificationsRead, savePreferences } from "@/lib/notification-service";
import type { NotificationPreferences } from "@/lib/notification-types";
import { rateLimit } from "@/lib/rate-limit";

async function actor(expectedId: string) {
  const user = await getSessionUser();
  if (!user || user.id !== expectedId ||
    !rateLimit("notifications:" + user.id, { limit: 45, windowMs: 60_000 }, Date.now()).allowed) return null;
  return user.id;
}

export async function changeNotifications(expectedId: string, input: NotificationPreferences) {
  const userId = await actor(expectedId);
  return userId ? savePreferences(userId, input) : null;
}

export async function readNotifications(expectedId: string, keys: string[]) {
  const userId = await actor(expectedId);
  return userId ? markNotificationsRead(userId, keys) : false;
}
