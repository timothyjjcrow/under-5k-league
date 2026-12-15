"use server";

import { revalidatePath } from "next/cache";
import type { ActionResult } from "@/lib/action-result";
import { requireUser } from "@/lib/auth";
import { chooseMatchStream } from "@/lib/match-stream-service";
import { rateLimit } from "@/lib/rate-limit";
import { twitchConfigured } from "@/lib/twitch";
import { OVERLAY_MATCH_ID } from "@/lib/stream-overlay-page";

export async function setMatchStream(
  _prev: ActionResult, formData: FormData,
): Promise<ActionResult> {
  let user;
  try {
    user = await requireUser();
  } catch {
    return { error: "Sign in required" };
  }
  const next = formData.get("matchId");
  const previous = formData.get("previousMatchId");
  const valid = (value: FormDataEntryValue | null): value is string =>
    typeof value === "string" && (value === "" || OVERLAY_MATCH_ID.test(value));
  if (!valid(next) || !valid(previous) || (!next && !previous)) {
    return { error: "Choose a series to stream." };
  }
  if (next && !twitchConfigured()) return { error: "Twitch is unavailable." };
  if (next && !rateLimit(`match-stream:${user.id}`, { limit: 8, windowMs: 60_000 }, Date.now()).allowed) {
    return { error: "Too many switches. Please wait a minute." };
  }
  const result = await chooseMatchStream(user.id, next || null, previous || null);
  revalidatePath("/");
  revalidatePath("/schedule");
  revalidatePath("/me");
  if (next) revalidatePath(`/matches/${next}`);
  if (previous) revalidatePath(`/matches/${previous}`);
  return result;
}
