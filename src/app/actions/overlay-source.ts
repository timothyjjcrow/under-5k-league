"use server";

import { revalidatePath } from "next/cache";
import type { ActionResult } from "@/lib/action-result";
import { requireUser } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { rateLimit } from "@/lib/rate-limit";
import { SIGN_IN_REQUIRED } from "@/lib/sign-in";

// Both actions derive the one writable channel from the authenticated
// viewer. A submitted user id, channel id or source key confers no access.
export async function saveOverlayDelay(
  _prev: ActionResult, formData: FormData,
): Promise<ActionResult> {
  let user;
  try {
    user = await requireUser();
  } catch {
    return { error: SIGN_IN_REQUIRED };
  }
  const values = formData.getAll("delaySeconds");
  const value = values[0];
  if (values.length !== 1 || typeof value !== "string" || !/^\d{1,3}$/.test(value) || Number(value) > 600) {
    return { error: "Choose a whole number of seconds from 0 to 600." };
  }
  if (!rateLimit(`obs-delay:${user.id}`, { limit: 12, windowMs: 60_000 }, Date.now()).allowed) {
    return { error: "Too many changes. Please wait a minute." };
  }
  const updated = await prisma.streamChannel.updateMany({
    where: { userId: user.id }, data: { overlayDelaySeconds: Number(value) },
  });
  if (!updated.count) return { error: "Connect Twitch first." };
  revalidatePath("/me");
  revalidatePath("/watch/studio");
  return { ok: true, message: "OBS overlay delay saved." };
}

export async function rotateOverlaySource(
  _prev: ActionResult, _formData: FormData,
): Promise<ActionResult> {
  let user;
  try {
    user = await requireUser();
  } catch {
    return { error: SIGN_IN_REQUIRED };
  }
  if (!rateLimit(`obs-rotate:${user.id}`, { limit: 4, windowMs: 60_000 }, Date.now()).allowed) {
    return { error: "Too many new links. Please wait a minute." };
  }
  const updated = await prisma.streamChannel.updateMany({
    where: { userId: user.id }, data: { overlayRevision: { increment: 1 } },
  });
  if (!updated.count) return { error: "Connect Twitch first." };
  revalidatePath("/me");
  revalidatePath("/watch/studio");
  return { ok: true, message: "Old link revoked. Copy the new link into OBS." };
}
