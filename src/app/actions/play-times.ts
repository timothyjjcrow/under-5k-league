"use server";

import { requireUser } from "@/lib/auth";
import { rateLimit } from "@/lib/rate-limit";
import { writeHours, type SavedHours } from "@/lib/play-time-service";

export async function savePlayTimes(base: string, raw: string | null): Promise<SavedHours> {
  let user;
  try { user = await requireUser(); } catch { return { ok: false, message: "Sign in to update your hours." }; }
  if (!rateLimit("play-times:" + user.id, { limit: 20, windowMs: 60_000 }, Date.now()).allowed) {
    return { ok: false, message: "Please wait a minute before saving again." };
  }
  try { return await writeHours(user.id, base, raw); }
  catch { return { ok: false, message: "Couldn’t update your hours. Please retry." }; }
}
