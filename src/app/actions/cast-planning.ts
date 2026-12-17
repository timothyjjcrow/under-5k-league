"use server";

import { revalidatePath } from "next/cache";
import type { ActionResult } from "@/lib/action-result";
import { requireUser } from "@/lib/auth";
import { invalidateAutomationGateBestEffort } from "@/lib/automation-gate-invalidation";
import {
  changeCastInterest, changeCastPlan, readInterestChange, readPlanChange,
} from "@/lib/cast-planning-service";
import { rateLimit } from "@/lib/rate-limit";
import { SIGN_IN_REQUIRED } from "@/lib/sign-in";
import { actionErrorMessage, UserFacingError } from "@/lib/user-facing-error";

async function run(mode: "plan" | "interest", form: FormData): Promise<ActionResult> {
  let user;
  try {
    user = await requireUser();
  } catch {
    return { error: SIGN_IN_REQUIRED };
  }
  try {
    if (form.getAll("viewerId").length !== 1 || form.get("viewerId") !== user.id) {
      throw new UserFacingError("Account changed. Refresh before updating broadcast plans.");
    }
    const change = mode === "plan" ? readPlanChange(form) : readInterestChange(form);
    const cancelling = "kind" in change ? change.kind === "cancel" :
      change.intent === "remove" || change.intent.startsWith("mute");
    if (!cancelling && !rateLimit(`cast-${mode}:${user.id}`, { limit: 20, windowMs: 60_000 }, Date.now()).allowed) {
      throw new UserFacingError("Too many changes. Please wait a minute.");
    }
    const message = "kind" in change
      ? await changeCastPlan(user.id, change)
      : await changeCastInterest(user.id, change);
    if ("kind" in change || change.intent !== "interested") invalidateAutomationGateBestEffort();
    revalidatePath("/");
    revalidatePath("/watch");
    revalidatePath("/watch/studio");
    revalidatePath("/schedule");
    revalidatePath(`/matches/${change.matchId}`);
    return { ok: true, message };
  } catch (error) {
    return { error: actionErrorMessage(error, "Couldn’t save this change. Refresh and try again.", "cast-" + mode) };
  }
}

export async function setCastPlan(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  return run("plan", form);
}

export async function setCastInterest(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  return run("interest", form);
}
