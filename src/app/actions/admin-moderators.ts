"use server";

// Adding and removing moderators, from /admin/people. Admins only: a
// moderator can't make another (staff-permissions.ts).

import type { ActionResult } from "@/lib/action-result";
import { logAdminAction } from "@/lib/admin-log";
import { str } from "@/lib/form";
import { addModerator, removeModerator } from "@/lib/moderator-service";
import { adminOrError, refresh } from "./admin-shared";

export async function addModeratorAction(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const admin = await adminOrError();
  if ("error" in admin) return admin;
  const added = await addModerator(str(formData, "userId"));
  if (!added.ok) return { error: added.error };
  await logAdminAction({
    action: "addModeratorAction",
    summary: `Made ${added.name} a moderator`,
  });
  refresh();
  return {
    message: `${added.name} is a moderator. They'll find Moderator in their account menu.`,
  };
}

export async function removeModeratorAction(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const admin = await adminOrError();
  if ("error" in admin) return admin;
  const removed = await removeModerator(str(formData, "userId"));
  if (!removed.ok) return { error: removed.error };
  await logAdminAction({
    action: "removeModeratorAction",
    summary: `Removed ${removed.name} as a moderator`,
  });
  refresh();
  return { message: `${removed.name} is no longer a moderator, from their next click.` };
}
