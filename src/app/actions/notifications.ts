"use server";

import { revalidatePath } from "next/cache";
import type { ActionResult } from "@/lib/action-result";
import { getSessionUser } from "@/lib/auth";
import { enableNotification, markNotificationsRead, savePreferences } from "@/lib/notification-service";
import type { NotificationPreferences } from "@/lib/notification-types";
import { rateLimit } from "@/lib/rate-limit";
import { SIGN_IN_REQUIRED } from "@/lib/sign-in";
import { actionErrorMessage } from "@/lib/user-facing-error";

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

/** "Tell me when signups open", for a player who had muted that alert. */
export async function turnOnSignupAlert(): Promise<ActionResult> {
  const user = await getSessionUser();
  if (!user) return { error: SIGN_IN_REQUIRED };
  const failed = "Couldn't turn that alert on. Try again in a minute.";
  if (!await actor(user.id)) return { error: failed };
  try {
    if (!await enableNotification(user.id, "registration")) return { error: failed };
  } catch (error) {
    return { error: actionErrorMessage(error, failed, "notifications.signupAlert") };
  }
  revalidatePath("/", "layout");
  return { message: "Done. The bell will tell you when signups open." };
}

export async function readNotifications(expectedId: string, keys: string[]) {
  const userId = await actor(expectedId);
  return userId ? markNotificationsRead(userId, keys) : false;
}
