"use server";

import { revalidatePath, updateTag } from "next/cache";
import type { ActionResult } from "@/lib/action-result";
import { logAdminAction } from "@/lib/admin-log";
import { AUTOMATION_GATE_TAG } from "@/lib/automation-gate-constants";
import { validDoubleSettings } from "@/lib/double-elimination";
import { str } from "@/lib/form";
import { applyGroupChange, type GroupChange } from "@/lib/group-conversion-service";
import { isSerializationConflict } from "@/lib/prisma-errors";
import { actionErrorMessage } from "@/lib/user-facing-error";
import { adminOrError } from "./admin-shared";

async function save(form: FormData, change: GroupChange): Promise<ActionResult> {
  let settings: unknown;
  try {
    settings = JSON.parse(str(form, "doubleElimination"));
  } catch {
    return { error: "Select the playoff settings before saving." };
  }
  if (!validDoubleSettings(settings)) return { error: "Invalid double-elimination settings." };
  const seasonId = str(form, "expectedActiveSeasonId");
  let message: string;
  try {
    message = await applyGroupChange({
      seasonId,
      expectedSeasonUpdatedAt: str(form, "expectedSeasonUpdatedAt"),
      expectedFormat: str(form, "expectedFormat"),
      settings, change,
    });
  } catch (error) {
    if (isSerializationConflict(error)) {
      return { error: "The schedule changed while saving. Reload and check the fixtures." };
    }
    return { error: actionErrorMessage(error, "Could not update the season. Reload and check the schedule.", "group-conversion") };
  }
  await logAdminAction({
    seasonId,
    action: change.kind === "CONVERT" ? "convertToGroups" : "saveDoubleEliminationSettings",
    summary: `${message} ${JSON.stringify(settings)}`,
  });
  // No direct announcements or role changes for a format change.
  updateTag(AUTOMATION_GATE_TAG);
  revalidatePath("/", "layout");
  return { message };
}

export async function convertToGroups(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  const admin = await adminOrError();
  if ("error" in admin) return admin;
  return save(form, {
    kind: "CONVERT", clearActivity: str(form, "clearActivity") === "yes",
    claim: str(form, "conversionClaim"), confirmationName: str(form, "confirmationName"),
  });
}

export async function saveDoubleEliminationSettings(_prev: ActionResult, form: FormData): Promise<ActionResult> {
  const admin = await adminOrError();
  if ("error" in admin) return admin;
  return save(form, { kind: "EDIT" });
}
