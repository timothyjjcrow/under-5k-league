"use server";

import { revalidatePath } from "next/cache";
import type { ActionResult } from "@/lib/action-result";
import { requireUser } from "@/lib/auth";
import { chooseMatchStream } from "@/lib/match-stream-service";
import { readStreamKind } from "@/lib/match-stream";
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
  const kind = readStreamKind(formData.get("kind"));
  const previousKind = readStreamKind(formData.get("previousKind"));
  if (next && (
    (formData.has("kind") && (!kind || formData.getAll("kind").length !== 1)) ||
    (formData.has("previousKind") && !previousKind)
  )) {
    return { error: "Choose a stream type." };
  }
  if (next && !twitchConfigured()) return { error: "Twitch is unavailable." };
  if (next && !rateLimit(`match-stream:${user.id}`, { limit: 8, windowMs: 60_000 }, Date.now()).allowed) {
    return { error: "Too many switches. Please wait a minute." };
  }
  const result = await chooseMatchStream(user.id, next || null, previous || null, Date.now(), kind, previousKind);
  revalidatePath("/");
  revalidatePath("/schedule");
  revalidatePath("/watch");
  revalidatePath("/me");
  revalidatePath("/watch/studio");
  if (next) revalidatePath(`/matches/${next}`);
  if (previous) revalidatePath(`/matches/${previous}`);
  return result;
}
