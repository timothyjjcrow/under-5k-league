"use server";

import { invalidateAutomationGateBestEffort } from "@/lib/automation-gate-invalidation";
import { revalidatePath } from "next/cache";
import type { ActionResult } from "@/lib/action-result";
import { logAdminAction } from "@/lib/admin-log";
import { requireUser, type SessionUser } from "@/lib/auth";
import {
  addHighlight, changeHighlightStatus, highlightField, highlightId, setHighlightVote,
  type HighlightTarget,
} from "@/lib/highlight-service";
import { SIGN_IN_REQUIRED } from "@/lib/sign-in";
import { rateLimit } from "@/lib/rate-limit";
import { actionErrorMessage, UserFacingError } from "@/lib/user-facing-error";

async function run(
  kind: "submit" | "vote" | "withdraw" | "review",
  write: (user: SessionUser) => Promise<{ clip: HighlightTarget; message: string }>,
): Promise<ActionResult> {
  let user;
  try {
    user = await requireUser();
  } catch {
    return { error: SIGN_IN_REQUIRED };
  }
  if (kind === "review" && user.role !== "ADMIN") return { error: "Not authorized" };
  const limit = kind === "submit" ? 8 : 30;
  if (!rateLimit(`highlight:${kind}:${user.id}`, { limit, windowMs: 60_000 }, Date.now()).allowed) {
    return { error: "Too many requests. Please wait a minute." };
  }
  try {
    const { clip, message } = await write(user);
    if (kind === "review") invalidateAutomationGateBestEffort();
    revalidatePath(`/matches/${clip.matchId}`);
    if (kind !== "vote") revalidatePath("/admin", "layout");
    if (kind !== "submit") {
      revalidatePath("/");
      revalidatePath("/watch");
      revalidatePath("/watch/archive");
      revalidatePath("/highlights");
      revalidatePath("/news");
      const season = `/seasons/${clip.match.seasonId}`;
      revalidatePath(season);
      revalidatePath(`${season}/weeks/${clip.match.week}`);
      if (clip.playerId) revalidatePath(`/players/${clip.playerId}`);
    }
    return { ok: true, message };
  } catch (error) {
    return { error: actionErrorMessage(error, "Couldn’t update this clip. Refresh and try again.", `highlight-${kind}`) };
  }
}

export async function submitHighlight(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  return run("submit", async (user) => ({
    clip: await addHighlight(user.id, form), message: "Clip submitted for review.",
  }));
}

export async function voteHighlight(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  return run("vote", async (user) => {
    const on = highlightField(form, "on");
    if (on !== "0" && on !== "1") throw new UserFacingError("Choose whether to vote for this clip.");
    const clip = await setHighlightVote(user.id, highlightId(form), on === "1");
    return { clip, message: on === "1" ? "Voted." : "Vote removed." };
  });
}

export async function reviewHighlight(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  return run("review", async (admin) => {
    const status = highlightField(form, "status");
    if (status !== "APPROVED" && status !== "REJECTED") throw new UserFacingError("Choose a review decision.");
    const expectedStatus = highlightField(form, "expectedStatus");
    if (expectedStatus !== "PENDING" && !(expectedStatus === "APPROVED" && status === "REJECTED")) {
      throw new UserFacingError("Reload to review this clip.");
    }
    const clip = await changeHighlightStatus(highlightId(form), { status, expectedStatus });
    const decision = status === "APPROVED" ? "Approved" : clip.status === "APPROVED" ? "Removed" : "Rejected";
    await logAdminAction({
      action: "reviewHighlight", actor: admin, seasonId: clip.match.seasonId,
      summary: `${decision} Twitch clip ${clip.clipId} for match ${clip.matchId}, game ${clip.gameNumber}.`,
    });
    return { clip, message: `${decision} clip.` };
  });
}

export async function withdrawHighlight(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  return run("withdraw", async (user) => ({
    clip: await changeHighlightStatus(highlightId(form), { status: "WITHDRAWN", ownerId: user.id }),
    message: "Clip withdrawn.",
  }));
}
