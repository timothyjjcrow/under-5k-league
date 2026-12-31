import { revalidatePath } from "next/cache";
import { NextRequest, NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";
import { invalidateAutomationGateBestEffort } from "@/lib/automation-gate-invalidation";
import { parseAvailabilityStatus } from "@/lib/availability";
import { answerCheckin } from "@/lib/checkin-service";
import { guardJsonMutation, readBoundedJsonObject } from "@/lib/json-mutation";
import { rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

const refuse = (error: string, status: number) => NextResponse.json({ error }, { status });

/**
 * A check-in answered from an Android phone alert's buttons (public/sw.js).
 * A service worker can't call a server action, so this is the same answer the
 * check-in card saves, under the same rules (checkin-service.ts).
 */
export async function POST(req: NextRequest) {
  const blocked = guardJsonMutation(req);
  if (blocked) return blocked;
  const user = await getSessionUser();
  if (!user) return refuse("Sign in to answer.", 401);
  if (!rateLimit("checkin:" + user.id, { limit: 20, windowMs: 60_000 }, Date.now()).allowed)
    return refuse("Too many tries. Wait a minute.", 429);
  const body = await readBoundedJsonObject(req);
  if (!body.ok) return body.response;
  const { matchId, revision, status, userId } = body.value;
  const answer = parseAvailabilityStatus(typeof status === "string" ? status : "");
  if (typeof matchId !== "string" || !matchId || matchId.length > 64 || !answer ||
      typeof revision !== "number" || !Number.isSafeInteger(revision) || revision < 0)
    return refuse("That answer couldn't be read.", 400);
  // The alert was for whoever was signed in when it was sent.
  if (userId !== user.id) return refuse("That alert was for another account.", 403);

  const saved = await answerCheckin(user, { matchId, status: answer, expectedScheduleRevision: revision });
  if (saved?.error) return refuse(saved.error, 409);
  invalidateAutomationGateBestEffort();
  revalidatePath("/", "layout");
  return NextResponse.json({ message: saved?.message ?? "Saved." });
}
