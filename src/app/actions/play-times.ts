"use server";

import { requireUser } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import { personalHours, writeHours, type SavedHours } from "@/lib/play-time-service";

export async function savePlayTimes(viewerId: string, base: string, raw: string | null): Promise<SavedHours> {
  let user;
  try { user = await requireUser(); } catch { return { ok: false, message: "Sign in to update your hours." }; }
  if (viewerId !== user.id) return { ok: false, switched: true, message: "Your account changed. Reload to see your own schedule." };
  if (!rateLimit("play-times:" + user.id, { limit: 20, windowMs: 60_000 }, Date.now()).allowed) {
    return { ok: false, message: "Please wait a minute before saving again." };
  }
  try {
    const result = await writeHours(user.id, base, raw);
    if (!result.ok && result.stale) return { ...result, latest: await personalHours(user.id) };
    return result;
  } catch { return { ok: false, message: "Couldn’t update your hours. Please retry." }; }
}
